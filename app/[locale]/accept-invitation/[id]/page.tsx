import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import styles from "@/components/auth/auth.module.css";
import { Link } from "@/i18n/navigation";
import { getSession } from "@/server/auth/session";
import { acceptInvitation } from "@/server/team/actions";
import { openInvitation } from "@/server/team/queries";

export const dynamic = "force-dynamic";
// The address is the key to the invitation: keep it out of search engines and referrers.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ failed?: string }> };

export default async function AcceptInvitationPage({ params, searchParams }: Props) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const [invite, session] = await Promise.all([openInvitation(id.slice(0, 64)), getSession()]);
  const role = invite?.role === "practitioner" ? "practitioner" : "staff";

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <header className={styles.head}>
          <span className={styles.brand}>{t("app.name")}</span>
          <h1 className={styles.title}>{t("invitation.title")}</h1>
          {invite ? <p className={styles.lead}>{t("invitation.body", { clinic: invite.clinicName, role: t(`team.roles.${role}`) })}</p> : null}
        </header>
        {!invite ? (
          <Alert tone="warning" title={t("invitation.invalid")} />
        ) : !session ? (
          <>
            <Alert tone="info" title={t("invitation.signInFirst", { email: invite.email })} />
            <p className={styles.foot}>
              <Link href="/sign-up">{t("auth.signUp.title")}</Link> · <Link href="/sign-in">{t("auth.signIn.title")}</Link>
            </p>
          </>
        ) : session.user.email.toLowerCase() !== invite.email.toLowerCase() ? (
          <Alert tone="warning" title={t("invitation.wrongAccount", { email: invite.email })} />
        ) : (
          <form action={acceptInvitation.bind(null, invite.id)} className={styles.form}>
            {(await searchParams).failed ? <Alert tone="danger" title={t("invitation.failed")} /> : null}
            <Button type="submit">{t("invitation.join")}</Button>
          </form>
        )}
      </div>
    </main>
  );
}
