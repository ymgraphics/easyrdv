import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { AuthPage } from "@/components/auth/auth-page";
import { redirect } from "@/i18n/navigation";
import { resetPassword } from "@/server/auth/actions";

// The address carries the reset token: keep it out of search engines and referrers.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ token?: string }> };

export default async function ResetPasswordPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { token } = await searchParams;
  if (typeof token !== "string" || !token) return redirect({ href: "/forgot-password", locale });
  return <AuthPage kind="reset" action={resetPassword.bind(null, token)} alternative={{ href: "/sign-in", kind: "signIn" }} />;
}
