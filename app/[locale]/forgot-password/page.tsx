import { setRequestLocale } from "next-intl/server";
import { AuthPage } from "@/components/auth/auth-page";
import { requestPasswordReset } from "@/server/auth/actions";

export default async function ForgotPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  setRequestLocale((await params).locale);
  return <AuthPage kind="forgot" action={requestPasswordReset} alternative={{ href: "/sign-in", kind: "signIn" }} />;
}
