import { describe, expect, it } from "vitest";
import { isOidcCallback, isOidcIdTokenSignIn, OIDC_PROVIDER_ID, oidcProfileToUser, refusedWhenOidcOnly } from "./oidc";

describe("oidcProfileToUser (AUTH-007)", () => {
  it("takes the name, else the preferred username, else the email's local part", () => {
    expect(oidcProfileToUser({ sub: "1", email: "ada@example.com", name: " Ada Lovelace ", preferred_username: "ada" }).name).toBe("Ada Lovelace");
    expect(oidcProfileToUser({ sub: "1", email: "ada@example.com", name: "  ", preferred_username: "ada" }).name).toBe("ada");
    expect(oidcProfileToUser({ sub: "1", email: "ada@example.com" }).name).toBe("ada");
    expect(oidcProfileToUser({ sub: "1" }).name).toBe("");
  });

  it("caps the name at the length the profile form allows", () => {
    expect(oidcProfileToUser({ name: "x".repeat(300) }).name).toHaveLength(100);
  });

  it("counts the email as verified only when the provider says so explicitly", () => {
    expect(oidcProfileToUser({ email_verified: true }).emailVerified).toBe(true);
    expect(oidcProfileToUser({ email_verified: "true" }).emailVerified).toBe(true);
    for (const value of [false, "false", undefined, null, 1, "yes"]) {
      expect(oidcProfileToUser({ email_verified: value }).emailVerified).toBe(false);
    }
  });

  it("never maps fields beyond name and verification", () => {
    expect(Object.keys(oidcProfileToUser({ name: "A", role: "admin", username: "root", email_verified: true }))).toEqual(["name", "emailVerified"]);
  });
});

describe("isOidcCallback", () => {
  it("is true only in the OIDC provider's callback", () => {
    expect(isOidcCallback({ path: "/callback/:id", params: { id: OIDC_PROVIDER_ID } })).toBe(true);
    expect(isOidcCallback({ path: "/callback/:id", params: { id: "google" } })).toBe(false);
    expect(isOidcCallback({ path: "/sign-in/social", body: { provider: OIDC_PROVIDER_ID } })).toBe(false);
    expect(isOidcCallback({ path: "/magic-link/verify" })).toBe(false);
    expect(isOidcCallback(null)).toBe(false);
    expect(isOidcCallback(undefined)).toBe(false);
  });
});

describe("refusedWhenOidcOnly", () => {
  it("refuses every password and email-link endpoint", () => {
    for (const path of ["/sign-in/email", "/sign-up/email", "/sign-in/magic-link", "/magic-link/verify", "/request-password-reset", "/reset-password", "/change-password"]) {
      expect(refusedWhenOidcOnly({ path })).toBe(true);
    }
  });

  it("refuses other OAuth providers but not the OIDC one", () => {
    expect(refusedWhenOidcOnly({ path: "/sign-in/social", body: { provider: "google" } })).toBe(true);
    expect(refusedWhenOidcOnly({ path: "/link-social", body: { provider: "microsoft" } })).toBe(true);
    expect(refusedWhenOidcOnly({ path: "/callback/:id", params: { id: "google" } })).toBe(true);
    expect(refusedWhenOidcOnly({ path: "/sign-in/social", body: { provider: OIDC_PROVIDER_ID } })).toBe(false);
    expect(refusedWhenOidcOnly({ path: "/link-social", body: { provider: OIDC_PROVIDER_ID } })).toBe(false);
    expect(refusedWhenOidcOnly({ path: "/callback/:id", params: { id: OIDC_PROVIDER_ID } })).toBe(false);
  });

  it("leaves sessions, sign-out, email verification and profile updates alone", () => {
    for (const path of ["/get-session", "/sign-out", "/verify-email", "/send-verification-email", "/update-user", "/list-accounts", "/reset-password/:token"]) {
      expect(refusedWhenOidcOnly({ path })).toBe(false);
    }
    expect(refusedWhenOidcOnly(undefined)).toBe(false);
  });
});

describe("isOidcIdTokenSignIn", () => {
  it("spots a client-submitted ID token for the OIDC provider only", () => {
    expect(isOidcIdTokenSignIn({ path: "/sign-in/social", body: { provider: OIDC_PROVIDER_ID, idToken: { token: "x" } } })).toBe(true);
    expect(isOidcIdTokenSignIn({ path: "/sign-in/social", body: { provider: OIDC_PROVIDER_ID } })).toBe(false);
    expect(isOidcIdTokenSignIn({ path: "/sign-in/social", body: { provider: "google", idToken: { token: "x" } } })).toBe(false);
  });
});
