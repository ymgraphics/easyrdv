import { setRequestLocale } from "next-intl/server";
import { AuthPage } from "@/components/auth/auth-page";
import { signUp } from "@/server/auth/actions";

export default async function SignUpPage({ params }: { params: Promise<{ locale: string }> }) {
  setRequestLocale((await params).locale);
  return <AuthPage kind="signUp" action={signUp} alternative={{ href: "/sign-in", kind: "signIn" }} />;
}
