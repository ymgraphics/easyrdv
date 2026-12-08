import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { BookingShell } from "@/components/booking/booking-shell";
import styles from "@/components/booking/booking.module.css";
import { Link } from "@/i18n/navigation";
import { cancelAppointment } from "@/server/booking/actions";
import { canCancel, canReschedule, managedAppointment } from "@/server/booking/queries";

export const dynamic = "force-dynamic";
// The address itself is the key to this appointment: keep it out of search engines and referrers.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { params: Promise<{ locale: string; slug: string; token: string }>; searchParams: Promise<{ cancel?: string }> };

export default async function ManagePage({ params, searchParams }: Props) {
  const { locale, slug, token } = await params;
  setRequestLocale(locale);
  const found = await managedAppointment(slug, token);
  if (!found) notFound();
  const { clinic, appointment } = found;

  const t = await getTranslations("booking");
  const status = await getTranslations("status");
  const format = await getFormatter();
  const path = `/${slug}/manage/${token}`;
  const asking = (await searchParams).cancel === "1";
  const cancellable = canCancel(appointment, clinic.bookingRules, Date.now());
  const active = appointment.status === "pending" || appointment.status === "confirmed";
  const cancelled = appointment.status.startsWith("cancelled");
  // Offered only when the clinic's own number sends the messages and this patient agreed to them.
  const session = active ? await found.scoped.whatsapp.session() : undefined;
  const number = session?.connectionStatus === "connected" && (await found.scoped.notifications.agreed(appointment.patientId)) ? session.linkedNumber : null;
  const hello = t("manage.whatsappText", {
    date: format.dateTime(appointment.startAt, { dateStyle: "full", timeZone: clinic.timezone }),
    time: format.dateTime(appointment.startAt, { timeStyle: "short", timeZone: clinic.timezone }),
    ref: `RDV-${appointment.id.slice(0, 6).toUpperCase()}`,
  });
  const whatsapp = number ? `https://wa.me/${number.replace(/\D/g, "")}?text=${encodeURIComponent(hello)}` : null;

  return (
    <BookingShell clinicName={clinic.name} href={{ pathname: path }}>
      <h1 className={styles.title}>{t("manage.title")}</h1>
      {appointment.status === "confirmed" ? (
        <Alert tone="success" title={t("manage.confirmed.title")}>{t("manage.confirmed.body")}</Alert>
      ) : appointment.status === "pending" ? (
        <Alert tone="info" title={t("manage.pending.title")}>{t("manage.pending.body")}</Alert>
      ) : cancelled ? (
        <Alert tone="warning" title={t("manage.cancelled.title")}>{t("manage.cancelled.body")}</Alert>
      ) : (
        <Alert tone="info" title={status(appointment.status)} />
      )}
      <dl className={styles.summary}>
        <div>
          <dt>{t("summary.service")}</dt>
          <dd>{appointment.service[locale as "fr"] ?? Object.values(appointment.service)[0]}</dd>
        </div>
        <div>
          <dt>{t("summary.with")}</dt>
          <dd>{appointment.practitioner}</dd>
        </div>
        <div>
          <dt>{t("summary.when")}</dt>
          <dd>{format.dateTime(appointment.startAt, { dateStyle: "full", timeStyle: "short", timeZone: clinic.timezone })}</dd>
        </div>
      </dl>
      {active ? <p className={styles.muted}>{t("manage.keepLink")}</p> : null}
      {active && whatsapp ? (
        // The patient writes first, so the clinic's number is not a stranger when its messages arrive.
        <a className={styles.link} href={whatsapp} target="_blank" rel="noopener noreferrer">
          {t("manage.whatsapp")}
        </a>
      ) : null}
      {active ? (
        <div className={styles.row}>
          {/* A plain link: the calendar file lives outside the translated pages. */}
          <a className={styles.link} href={`/api/calendar/${slug}/${token}`}>
            {t("manage.calendar")}
          </a>
          {canReschedule(appointment, clinic.bookingRules, Date.now()) ? (
            <Link className={styles.link} href={{ pathname: `/${slug}`, query: { reschedule: token } }}>
              {t("manage.reschedule")}
            </Link>
          ) : null}
        </div>
      ) : null}
      {cancellable && asking ? (
        <form action={cancelAppointment.bind(null, slug, token)} className={styles.form}>
          <p className={styles.muted}>{t("manage.cancelQuestion")}</p>
          <Button type="submit" variant="danger">
            {t("manage.cancelYes")}
          </Button>
          <Link className={styles.link} href={path}>
            {t("manage.cancelNo")}
          </Link>
        </form>
      ) : cancellable ? (
        <Link className={`${styles.link} ${styles.danger}`} href={{ pathname: path, query: { cancel: "1" } }}>
          {t("manage.cancel")}
        </Link>
      ) : active ? (
        <p className={styles.muted}>{t("manage.tooLate", { hours: Math.ceil(clinic.bookingRules.cancelCutoffMinutes / 60) })}</p>
      ) : null}
      {cancelled ? (
        <Link className={styles.link} href={`/${slug}`}>
          {t("manage.bookAgain")}
        </Link>
      ) : null}
    </BookingShell>
  );
}
