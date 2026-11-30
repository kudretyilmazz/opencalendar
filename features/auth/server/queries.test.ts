import { describe, expect, it } from "vitest";
import type { Database } from "@/db/client";
import { singleSignOn, visibleSocialProviders } from "./queries";

const oidc = { issuer: "https://id.example.com", clientId: "client", clientSecret: "secret", name: "Acme ID", scopes: ["openid"] };
const oauth = { google: { clientId: "g", clientSecret: "s" }, microsoft: null, zoom: null };
/** Fails the test if the code under test reads the database. */
const noDatabase = new Proxy({}, {
  get() {
    throw new Error("unexpected database access");
  },
}) as unknown as Database;

describe("sign-in options (AUTH-007)", () => {
  it("offers the single sign-on button only when the provider is configured", () => {
    expect(singleSignOn({ oidc })).toEqual({ name: "Acme ID" });
    expect(singleSignOn({ oidc: null })).toBeNull();
  });

  it("hides the Google and Microsoft buttons with OIDC_ONLY", async () => {
    expect(await visibleSocialProviders(noDatabase, { oauth, OIDC_ONLY: true })).toEqual([]);
  });
});
