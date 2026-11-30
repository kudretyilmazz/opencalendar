import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { LoginForm } from "@/features/auth/components/auth-forms";
import { getDb } from "@/db/client";
import { singleSignOn, visibleSocialProviders } from "@/features/auth/server/queries";
import { getSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { safeRedirectPath } from "@/lib/security/redirect";

export const metadata: Metadata = { title: "Sign in" };

const DISABLED = "This account has been disabled.";
const SIGNUPS_CLOSED = "New accounts can't be created on this instance.";

/**
 * `?error=` codes: ours, and the ones Better Auth sends back from an OAuth callback
 * (`onAPIError.errorURL` in lib/auth/auth.ts). Only these fixed texts are shown; a provider's
 * error description is never echoed.
 */
const ERRORS: Record<string, string> = {
  disabled: DISABLED,
  ACCOUNT_DISABLED: DISABLED,
  SIGNUP_DISABLED: SIGNUPS_CLOSED,
  signup_disabled: SIGNUPS_CLOSED,
  INVITE_REQUIRED: "This instance is invite-only. Ask an administrator for an invitation.",
  account_not_linked:
    "An account with this email address already exists and couldn't be joined to this sign-in: the address must be verified on both sides. Ask an administrator if this persists.",
  email_not_found: "The sign-in provider didn't share an email address.",
};
const OTHER_ERROR = "Sign-in didn't complete. Please try again.";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  // `next` comes from proxy.ts; only same-origin paths are honored (no open redirect).
  const next = safeRedirectPath(params.next);
  const session = await getSession();
  // A disabled user's leftover session must not bounce between /login and requireUser().
  if (session && !session.user.disabledAt) redirect(next);
  const env = getEnv();
  // Own keys only: `?error=constructor` must not pick up Object.prototype members.
  const error = typeof params.error === "string" ? (Object.hasOwn(ERRORS, params.error) ? ERRORS[params.error] : OTHER_ERROR) : null;
  const notice = params.reset
    ? { tone: "success" as const, text: "Your password was updated. Sign in with your new password." }
    : error
      ? { tone: "error" as const, text: error }
      : null;
  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <Alert variant={notice.tone === "error" ? "destructive" : "success"}>
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      )}
      <LoginForm providers={await visibleSocialProviders(getDb(), env)} sso={singleSignOn(env)} emailSignIn={!env.OIDC_ONLY} next={next} />
    </div>
  );
}
