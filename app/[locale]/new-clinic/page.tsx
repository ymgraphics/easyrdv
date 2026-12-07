import { setRequestLocale } from "next-intl/server";
import { AuthPage } from "@/components/auth/auth-page";
import { redirect } from "@/i18n/navigation";
import { createClinic } from "@/server/auth/actions";
import { getSession } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function NewClinicPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) redirect({ href: "/sign-in", locale });
  return <AuthPage kind="newClinic" action={createClinic} />;
}
