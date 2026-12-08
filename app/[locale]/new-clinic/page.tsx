import { setRequestLocale } from "next-intl/server";
import { AuthPage } from "@/components/auth/auth-page";
import { redirect } from "@/i18n/navigation";
import { createClinic } from "@/server/auth/actions";
import { getSession } from "@/server/auth/session";
import { invitationFor } from "@/server/team/queries";

export const dynamic = "force-dynamic";

export default async function NewClinicPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) return redirect({ href: "/sign-in", locale });
  // Someone who was invited is here to join a clinic, not to create one.
  const invite = await invitationFor(session.user.email);
  if (invite) return redirect({ href: `/accept-invitation/${invite.id}`, locale });
  return <AuthPage kind="newClinic" action={createClinic} />;
}
