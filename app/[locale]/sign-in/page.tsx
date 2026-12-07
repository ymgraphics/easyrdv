import { setRequestLocale } from "next-intl/server";
import { AuthPage } from "@/components/auth/auth-page";
import { signIn } from "@/server/auth/actions";

export default async function SignInPage({ params }: { params: Promise<{ locale: string }> }) {
  setRequestLocale((await params).locale);
  return <AuthPage kind="signIn" action={signIn} alternative={{ href: "/sign-up", kind: "signUp" }} />;
}
