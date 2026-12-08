import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { ActionForm } from "@/components/dashboard/action-form";
import styles from "@/components/dashboard/setup.module.css";
import { Link } from "@/i18n/navigation";
import { requireClinic } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";
import { resolveReply } from "@/server/notifications/actions";

export const dynamic = "force-dynamic";

// WhatsApp replies the app could not act on by itself. "Stop", 1 and 2 are handled without anyone.
export default async function InboxPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const t = await getTranslations("inbox");
  const format = await getFormatter();
  const replies = await clinicDb(db, clinic.id).inbox.list();

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t("lead")}</p>
      </header>
      <div className={styles.stack}>
        {replies.length ? (
          replies.map((m) => (
            <section key={m.id} className={styles.card} aria-label={m.patient}>
              <div className={styles.head}>
                <h2 className={styles.cardTitle}>{m.appointmentId ? <Link href={`/dashboard/appointments/${m.appointmentId}`}>{m.patient}</Link> : m.patient}</h2>
                <p className={styles.muted}>{format.dateTime(m.createdAt, { dateStyle: "medium", timeStyle: "short", timeZone: clinic.timezone })}</p>
              </div>
              <p className={styles.message} dir="auto">
                {m.body}
              </p>
              <a className={styles.whatsapp} href={`https://wa.me/${m.phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer">
                {t("answer")}
              </a>
              <div className={styles.moves}>
                <ActionForm action={resolveReply} submitLabel={t("done")} variant="secondary">
                  <input type="hidden" name="id" value={m.id} />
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
