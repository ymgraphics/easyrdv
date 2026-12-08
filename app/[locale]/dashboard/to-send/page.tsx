import { createFormatter } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ActionForm } from "@/components/dashboard/action-form";
import styles from "@/components/dashboard/setup.module.css";
import { Link } from "@/i18n/navigation";
import { requireClinic } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { clinicDb, type MessageKey } from "@/server/db/scoped";
import { settleMessage } from "@/server/notifications/actions";

export const dynamic = "force-dynamic";

// Tap to send: the app writes each message, a person presses Send in WhatsApp. Nothing is sent
// automatically, and only patients who ticked the WhatsApp box appear here.
export default async function ToSendPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const t = await getTranslations("toSend");
  const due = await clinicDb(db, clinic.id).notifications.due();

  // Each message is written in the patient's own language, not the dashboard's.
  const cards = await Promise.all(
    due.map(async (m) => {
      const text = await getTranslations({ locale: m.locale, namespace: "whatsapp.templates" });
      const format = createFormatter({ locale: m.locale, timeZone: clinic.timezone });
      const body = text(m.templateKey as MessageKey, {
        name: m.patient.split(" ")[0],
        clinic: clinic.name,
        practitioner: m.practitioner,
        date: format.dateTime(m.startAt, { weekday: "long", day: "numeric", month: "long" }),
        time: format.dateTime(m.startAt, { hour: "2-digit", minute: "2-digit" }),
      });
      return { ...m, body, href: `https://wa.me/${m.phone.replace(/\D/g, "")}?text=${encodeURIComponent(body)}` };
    }),
  );

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t("lead")}</p>
      </header>
      <div className={styles.stack}>
        {cards.length ? (
          cards.map((m) => (
            <section key={m.id} className={styles.card} aria-label={`${m.patient}, ${t(`kinds.${m.templateKey as MessageKey}`)}`}>
              <div className={styles.head}>
                <h2 className={styles.cardTitle}>
                  <Link href={`/dashboard/appointments/${m.appointmentId}`}>{m.patient}</Link>
                </h2>
                <p className={styles.muted}>{t(`kinds.${m.templateKey as MessageKey}`)}</p>
              </div>
              <p className={styles.message} lang={m.locale} dir="auto">
                {m.body}
              </p>
              <a className={styles.whatsapp} href={m.href} target="_blank" rel="noopener noreferrer">
                {t("open")}
              </a>
              <div className={styles.moves}>
                <ActionForm action={settleMessage} submitLabel={t("sent")} variant="secondary">
                  <input type="hidden" name="id" value={m.id} />
                  <input type="hidden" name="outcome" value="sent" />
                </ActionForm>
                <ActionForm action={settleMessage} submitLabel={t("skip")} variant="ghost" confirmText={t("skipQuestion")}>
                  <input type="hidden" name="id" value={m.id} />
                  <input type="hidden" name="outcome" value="skipped" />
                </ActionForm>
              </div>
            </section>
          ))
        ) : (
          <section className={styles.card}>
            <p className={styles.muted}>{t("empty")}</p>
          </section>
        )}
      </div>
    </>
  );
}
