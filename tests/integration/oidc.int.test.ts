import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { account, user } from "@/db/schema";
import { OIDC_PROVIDER_ID } from "@/lib/auth/oidc";
import type { OidcProvider } from "@/lib/env";
import { type IdpPerson, type IdTokenFault, startFakeOidcProvider } from "./fakes/oidc-provider";
import { authRequest, resetDatabase, testAuth, testDatabase } from "./helpers";

const { db, close } = testDatabase();
const client = { clientId: "opencalendar-test", clientSecret: "test-client-secret" };
let idp: Awaited<ReturnType<typeof startFakeOidcProvider>>;
let oidc: OidcProvider;

beforeAll(async () => {
  idp = await startFakeOidcProvider(client);
  oidc = { ...client, issuer: idp.issuer, name: "Test ID", scopes: ["openid", "email", "profile"] };
});
afterAll(async () => {
  await idp.close();
  await close();
});
beforeEach(() => resetDatabase(db));

type Auth = ReturnType<typeof testAuth>["auth"];

const PASSWORD = "correct horse battery";
const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const setsSession = (res: Response) => res.headers.getSetCookie().some((c) => /session_token=[^;]+/.test(c));
/** Where a failed callback sends the browser: the sign-in page, and its `error` code. */
const failure = (location: string | null) => {
  const url = new URL(location ?? "", "http://localhost:3000");
  return { path: url.pathname, error: url.searchParams.get("error") };
};

/** The browser side of an OIDC sign-in: the button (as the sign-in page sends it), the provider's login, the callback. */
async function signInWithOidc(auth: Auth, person: IdpPerson, options: { emailInIdToken?: boolean; fault?: IdTokenFault; ip?: string } = {}) {
  const start = await auth.handler(authRequest("/sign-in/social", { provider: OIDC_PROVIDER_ID, callbackURL: "/dashboard" }, options.ip));
  expect(start.status).toBe(200);
  const { url } = (await start.json()) as { url: string };
  const res = await auth.handler(new Request(idp.login(url, person, options), { headers: { cookie: cookiesOf(start) } }));
  return { authorizationUrl: new URL(url), res, location: res.headers.get("location") };
}

const ada: IdpPerson = { sub: "idp-ada", email: "Ada@Example.com", email_verified: true, name: "Ada Lovelace" };

async function passwordAccount(auth: Auth, email: string, verified: boolean) {
  const res = await auth.handler(authRequest("/sign-up/email", { email, password: PASSWORD, name: "Local" }, "203.0.113.50"));
  expect(res.status).toBe(200);
  if (verified) await db.update(user).set({ emailVerified: true }).where(eq(user.email, email));
  const [row] = await db.select().from(user).where(eq(user.email, email));
  return row;
}

describe("OIDC sign-in (AUTH-007)", () => {
  it("sends people to the provider with PKCE and a nonce, back to /api/auth/callback/oidc", async () => {
    const { auth } = testAuth(db, { oidc });
    const { authorizationUrl, location } = await signInWithOidc(auth, ada);
    const q = authorizationUrl.searchParams;
    expect(q.get("redirect_uri")).toBe("http://localhost:3000/api/auth/callback/oidc");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("nonce")).toBeTruthy();
    expect(q.get("scope")?.split(" ")).toEqual(expect.arrayContaining(["openid", "email", "profile"]));
    expect(location).toBe("/dashboard");
  });

  it("creates the first account as admin and later ones whatever the sign-up mode (AUTH-005)", async () => {
    const disabled = testAuth(db, { oidc, signupMode: "disabled" }).auth;
    const first = await signInWithOidc(disabled, ada);
    expect(first.location).toBe("/dashboard");
    expect(setsSession(first.res)).toBe(true);
    const [created] = await db.select().from(user);
    expect(created).toMatchObject({ email: "ada@example.com", name: "Ada Lovelace", emailVerified: true, role: "admin", username: null });
    expect(await db.select({ providerId: account.providerId, accountId: account.accountId }).from(account)).toEqual([
      { providerId: OIDC_PROVIDER_ID, accountId: "idp-ada" },
    ]);

    const second = await signInWithOidc(disabled, { sub: "idp-bob", email: "bob@example.com", email_verified: true, preferred_username: "bob" });
    expect(second.location).toBe("/dashboard");
    const inviteOnly = testAuth(db, { oidc, signupMode: "invite_only" }).auth;
    const third = await signInWithOidc(inviteOnly, { sub: "idp-cy", email: "cy@example.com", email_verified: true });
    expect(third.location).toBe("/dashboard");
    const rows = await db.select({ email: user.email, name: user.name, role: user.role }).from(user);
    expect(rows).toEqual(
      expect.arrayContaining([
        { email: "bob@example.com", name: "bob", role: "user" },
        { email: "cy@example.com", name: "cy", role: "user" },
      ]),
    );
    // The sign-up mode still holds for passwords.
    expect((await disabled.handler(authRequest("/sign-up/email", { email: "dee@example.com", password: PASSWORD, name: "Dee" }))).status).toBe(403);
  });

  it("reads the profile from userinfo when the ID token carries only the subject", async () => {
    const { auth } = testAuth(db, { oidc });
    const before = idp.stats.userinfo;
    const { location } = await signInWithOidc(auth, ada, { emailInIdToken: false });
    expect(location).toBe("/dashboard");
    expect(idp.stats.userinfo).toBeGreaterThan(before);
    const [created] = await db.select().from(user);
    expect(created).toMatchObject({ email: "ada@example.com", emailVerified: true });
  });

  it("joins an existing account only when the provider says the address is verified", async () => {
    const { auth } = testAuth(db, { oidc });
    const local = await passwordAccount(auth, "ada@example.com", true);

    const unverified = await signInWithOidc(auth, { ...ada, email_verified: false });
    expect(failure(unverified.location)).toEqual({ path: "/login", error: "account_not_linked" });
    expect(setsSession(unverified.res)).toBe(false);
    const missingClaim = await signInWithOidc(auth, { sub: ada.sub, email: ada.email, name: ada.name });
    expect(failure(missingClaim.location)).toEqual({ path: "/login", error: "account_not_linked" });
    expect(await db.select().from(account).where(eq(account.providerId, OIDC_PROVIDER_ID))).toHaveLength(0);

    const verified = await signInWithOidc(auth, ada);
    expect(verified.location).toBe("/dashboard");
    expect(setsSession(verified.res)).toBe(true);
    expect(await db.select({ id: user.id }).from(user)).toEqual([{ id: local.id }]);
    const accounts = await db.select({ providerId: account.providerId, userId: account.userId }).from(account);
    expect(accounts).toEqual(
      expect.arrayContaining([
        { providerId: "credential", userId: local.id },
        { providerId: OIDC_PROVIDER_ID, userId: local.id },
      ]),
    );
  });

  it("never joins an unverified local account (pre-hijack)", async () => {
    const { auth } = testAuth(db, { oidc });
    await passwordAccount(auth, "ada@example.com", false);
    const { res, location } = await signInWithOidc(auth, ada);
    expect(failure(location)).toEqual({ path: "/login", error: "account_not_linked" });
    expect(setsSession(res)).toBe(false);
    expect(await db.select().from(account).where(eq(account.providerId, OIDC_PROVIDER_ID))).toHaveLength(0);
  });

  it("refuses an ID token with a foreign signature, issuer, audience or nonce", async () => {
    const { auth } = testAuth(db, { oidc });
    const faults = (["signature", "issuer", "audience", "nonce"] as const).flatMap((fault) =>
      [true, false].map((emailInIdToken) => ({ fault, emailInIdToken })),
    );
    // One address per attempt: sign-in endpoints are rate-limited per IP.
    for (const [i, { fault, emailInIdToken }] of faults.entries()) {
      const { res, location } = await signInWithOidc(auth, ada, { fault, emailInIdToken, ip: `198.51.100.${i + 1}` });
      expect({ fault, emailInIdToken, ...failure(location) }).toEqual({ fault, emailInIdToken, path: "/login", error: "unable_to_get_user_info" });
      expect(setsSession(res)).toBe(false);
    }
    expect(await db.select().from(user)).toHaveLength(0);
  });

  it("keeps disabled accounts out", async () => {
    const { auth } = testAuth(db, { oidc });
    await signInWithOidc(auth, ada);
    await db.update(user).set({ disabledAt: new Date() });
    const { res, location } = await signInWithOidc(auth, ada);
    expect(failure(location)).toEqual({ path: "/login", error: "ACCOUNT_DISABLED" });
    expect(setsSession(res)).toBe(false);
  });

  it("accepts ID tokens only from its own code exchange", async () => {
    const { auth } = testAuth(db, { oidc });
    const res = await auth.handler(authRequest("/sign-in/social", { provider: OIDC_PROVIDER_ID, idToken: { token: "a.b.c" } }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "ID_TOKEN_NOT_SUPPORTED" });
  });

  it("offers no OIDC provider when it isn't configured", async () => {
    const { auth } = testAuth(db);
    const res = await auth.handler(authRequest("/sign-in/social", { provider: OIDC_PROVIDER_ID, callbackURL: "/dashboard" }));
    expect(res.status).toBe(404);
  });
});

describe("OIDC_ONLY (AUTH-007)", () => {
  const refused: [string, Record<string, unknown>][] = [
    ["/sign-in/email", { email: "ada@example.com", password: PASSWORD }],
    ["/sign-up/email", { email: "new@example.com", password: PASSWORD, name: "New" }],
    ["/sign-in/magic-link", { email: "ada@example.com" }],
    ["/request-password-reset", { email: "ada@example.com", redirectTo: "/reset-password" }],
    ["/reset-password", { token: "anything", newPassword: "a new passphrase!" }],
    ["/change-password", { currentPassword: PASSWORD, newPassword: "a new passphrase!" }],
    ["/sign-in/social", { provider: "google", callbackURL: "/dashboard" }],
    ["/link-social", { provider: "microsoft", callbackURL: "/dashboard" }],
  ];

  it("refuses passwords, email links and other providers", async () => {
    const { auth: open } = testAuth(db, { oidc });
    await passwordAccount(open, "ada@example.com", true);
    const { auth, sent } = testAuth(db, { oidc, oidcOnly: true });
    for (const [path, body] of refused) {
      const res = await auth.handler(authRequest(path, body, "198.51.100.20"));
      expect({ path, status: res.status }).toEqual({ path, status: 403 });
      expect(await res.json()).toMatchObject({ code: "OIDC_ONLY" });
    }
    expect(sent).toEqual([]);
    expect(await db.select().from(user).where(eq(user.email, "new@example.com"))).toHaveLength(0);
  });

  it("signs people in through the provider, joining their existing account", async () => {
    const { auth: open } = testAuth(db, { oidc });
    const local = await passwordAccount(open, "ada@example.com", true);
    const { auth } = testAuth(db, { oidc, oidcOnly: true });
    const { res, location } = await signInWithOidc(auth, ada);
    expect(location).toBe("/dashboard");
    expect(setsSession(res)).toBe(true);
    expect(await db.select({ id: user.id }).from(user)).toEqual([{ id: local.id }]);
  });

  it("lets a verification link verify the address, without signing anyone in", async () => {
    const { auth, sent } = testAuth(db, { oidc, oidcOnly: true });
    await signInWithOidc(auth, { ...ada, email_verified: false });
    const [created] = await db.select().from(user);
    expect(created.emailVerified).toBe(false);
    const link = sent.find((m) => m.template === "verify-email");
    if (link?.template !== "verify-email") throw new Error("expected a verification email");
    const res = await auth.handler(new Request(link.props.url));
    expect(setsSession(res)).toBe(false);
    const [after] = await db.select().from(user);
    expect(after.emailVerified).toBe(true);
  });
});
