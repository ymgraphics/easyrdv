import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { ActionForm } from "@/components/dashboard/action-form";
import styles from "@/components/dashboard/setup.module.css";
import { StatusBadge } from "@/components/dashboard/status";
import { Link } from "@/i18n/navigation";
import { STAFF_MOVES, type AppointmentStatus } from "@/lib/views";
import { requireClinic } from "@/server/auth/session";
import { changeStatus } from "@/server/dashboard/actions";
import { db } from "@/server/db/client";
import { clinicDb, type MessageKey } from "@/server/db/scoped";

export const dynamic = "force-dynamic";

// shortcut: details, timeline, messages and status changes only. The private
// note and a cancel reason come with notifications; moving the time comes with the calendar's drag.
export default async function AppointmentPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const scoped = clinicDb(db, clinic.id);
  const visit = /^[0-9a-f-]{36}$/.test(id) ? await scoped.appointments.byId(id) : undefined;
  if (!visit) notFound();
  const [events, messages] = await Promise.all([scoped.appointments.events(visit.id), scoped.notifications.forAppointment(visit.id)]);
  const t = await getTranslations();
  const format = await getFormatter();
  const when = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  const moves = STAFF_MOVES[visit.status] ?? [];

  const row = (label: string, value: React.ReactNode) => (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const move = (to: AppointmentStatus) => (
    <ActionForm
      key={to}
      action={changeStatus}
      submitLabel={t(`appointment.moves.${to}`)}
      variant={to === "cancelled_by_clinic" ? "danger" : to === "no_show" ? "ghost" : "primary"}
      confirmText={to === "cancelled_by_clinic" ? t("appointment.cancelQuestion") : undefined}
    >
      <input type="hidden" name="id" value={visit.id} />
      <input type="hidden" name="status" value={to} />
    </ActionForm>
  );

  return (
    <>
      <header className={styles.head}>
        <Link className={styles.link} href="/dashboard/appointments">
          {t("appointment.back")}
        </Link>
        <h1 className={styles.title}>{visit.patient}</h1>
        <p className={styles.lead}>{format.dateTime(visit.startAt, { dateStyle: "full", timeStyle: "short" })}</p>
      </header>
      <div className={styles.stack}>
        <section className={styles.card}>
          <dl className={styles.facts}>
            {row(t("appointment.status"), <StatusBadge status={visit.status} />)}
            {row(t("appointments.columns.service"), visit.service[locale as "fr"] ?? Object.values(visit.service)[0])}
            {row(t("appointment.practitioner"), visit.practitioner)}
            {row(
              t("patients.columns.phone"),
              <a href={`tel:${visit.phone}`} dir="ltr">
                {visit.phone}
              </a>,
            )}
            {row(t("appointments.columns.source"), t(`source.${visit.source}`))}
            {visit.firstVisit ? row(t("appointment.firstVisit"), t("appointment.yes")) : null}
            {visit.patientConfirmedAt ? row(t("appointment.patientConfirmed"), t("appointment.yes")) : null}
          </dl>
          {moves.length ? <div className={styles.moves}>{moves.map(move)}</div> : null}
        </section>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("appointment.messages.title")}</h2>
          {messages.length ? (
            <ol className={styles.people}>
              {messages.map((m) => {
                const planned = m.status === "to_send" && m.dueAt.getTime() > Date.now();
                const at = m.readAt ?? m.deliveredAt ?? m.sentAt ?? (planned ? m.dueAt : null);
                return (
                  <li key={m.id}>
                    <div>
                      <strong>{t(`toSend.kinds.${m.templateKey as MessageKey}`)}</strong>
                      <span>{t(`appointment.messages.status.${planned ? "planned" : m.status}`)}</span>
                    </div>
                    {at ? <time dateTime={at.toISOString()}>{when(at)}</time> : null}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className={styles.muted}>{t("appointment.messages.empty")}</p>
          )}
        </section>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("appointment.history")}</h2>
          <ol className={styles.people}>
            {events.map((e) => (
              <li key={e.id}>
                <div>
                  <strong>{t(`status.${e.toStatus}`)}</strong>
                  <span>{t(`appointment.by.${e.actorType}`)}</span>
                </div>
                <time dateTime={e.createdAt.toISOString()}>{when(e.createdAt)}</time>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
