import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ResetPasswordForm } from "@/features/auth/components/auth-forms";
import { getEnv } from "@/lib/env";

export const metadata: Metadata = { title: "Reset password" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  // OIDC_ONLY: the server refuses password resets, so an older link leads to sign-in instead.
  if (getEnv().OIDC_ONLY) redirect("/login");
  const { token, error } = await searchParams;
  const valid = typeof token === "string" && !error;
  return <ResetPasswordForm token={valid ? token : null} />;
}
