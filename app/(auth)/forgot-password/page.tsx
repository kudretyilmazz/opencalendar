import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ForgotPasswordForm } from "@/features/auth/components/auth-forms";
import { getEnv } from "@/lib/env";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  // OIDC_ONLY: passwords are not used; the provider handles forgotten passwords.
  if (getEnv().OIDC_ONLY) redirect("/login");
  return <ForgotPasswordForm />;
}
