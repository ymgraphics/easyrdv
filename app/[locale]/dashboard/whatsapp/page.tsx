import { getTranslations, setRequestLocale } from "next-intl/server";
import { renderSVG } from "uqr";
import { Alert } from "@/components/arc/alert/alert";
import { ActionForm } from "@/components/dashboard/action-form";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import styles from "@/components/dashboard/setup.module.css";
import { requireClinic } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";
import { linkWhatsapp, unlinkWhatsapp } from "@/server/notifications/whatsapp";

export const dynamic = "force-dynamic";

// Automatic sending from the clinic's own WhatsApp number. Linking is the owner's decision, taken
// after reading the risk. Without a link the clinic stays on tap to send.
export default async function WhatsappPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic, role } = await requireClinic(locale);
  const t = await getTranslations("whatsappLink");
  const session = await clinicDb(db, clinic.id).whatsapp.session();
  const status = session?.connectionStatus ?? "unlinked";
  const isOwner = role === "owner";

  // The gateway reports every few seconds. Half a minute of silence means it is not running.
  const lastHeard = Math.max(session?.lastSeenAt?.getTime() ?? 0, status === "linking" ? (session?.riskAcknowledgedAt?.getTime() ?? 0) : 0);
  const senderOff = (status === "linking" || status === "connected") && Date.now() - lastHeard > 30_000;

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t("lead")}</p>
      </header>
      <div className={styles.stack}>
        {senderOff ? <Alert tone="warning" title={t("senderOff.title")}>{t("senderOff.text")}</Alert> : null}
        {status === "disconnected" || status === "banned" ? <Alert tone="danger" title={t(`${status}.title`)}>{t(`${status}.text`)}</Alert> : null}

        {status === "connected" ? (
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("connected.title")}</h2>
            <p className={styles.muted}>{t("connected.text")}</p>
            <dl className={styles.facts}>
              <div>
                <dt>{t("connected.number")}</dt>
                <dd dir="ltr">{session?.linkedNumber}</dd>
              </div>
              <div>
                <dt>{t("connected.today")}</dt>
                <dd>{t("connected.count", { sent: session?.sentToday ?? 0, limit: session?.dailyLimit ?? 0 })}</dd>
              </div>
            </dl>
            {isOwner ? (
              <div className={styles.moves}>
                <ActionForm action={unlinkWhatsapp} submitLabel={t("unlink")} variant="secondary" confirmText={t("unlinkQuestion")} />
              </div>
            ) : null}
          </section>
        ) : status === "linking" ? (
          <section className={styles.card}>
            <AutoRefresh />
            <h2 className={styles.cardTitle}>{t("linking.title")}</h2>
            {session?.linkQr ? (
              <>
                <ol className={styles.steps}>
                  <li>{t("linking.step1")}</li>
                  <li>{t("linking.step2")}</li>
                  <li>{t("linking.step3")}</li>
                </ol>
                {/* The picture is drawn by our own code from the linking code; it holds no markup from outside. */}
                <div className={styles.qr} role="img" aria-label={t("linking.code")} dangerouslySetInnerHTML={{ __html: renderSVG(session.linkQr) }} />
              </>
            ) : (
              <p className={styles.muted}>{t("linking.preparing")}</p>
            )}
            {isOwner ? (
              <div className={styles.moves}>
                <ActionForm action={unlinkWhatsapp} submitLabel={t("linking.cancel")} variant="ghost" />
              </div>
            ) : null}
          </section>
        ) : (
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("start.title")}</h2>
            <p className={styles.muted}>{t("start.text")}</p>
            <Alert tone="warning" title={t("risk.title")}>
              {t("risk.text")}
            </Alert>
            <ul className={styles.steps}>
              <li>{t("risk.sim")}</li>
              <li>{t("risk.consent")}</li>
              <li>{t("risk.fallback")}</li>
            </ul>
            {isOwner ? (
              <ActionForm action={linkWhatsapp} submitLabel={t("start.submit")}>
                <label className={styles.check}>
                  <input type="checkbox" name="risk" required />
                  {t("risk.accept")}
                </label>
              </ActionForm>
            ) : (
              <p className={styles.muted}>{t("ownerOnly")}</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}
