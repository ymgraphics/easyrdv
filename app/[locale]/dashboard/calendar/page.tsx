import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import styles from "@/components/dashboard/calendar.module.css";
import { StatusBadge } from "@/components/dashboard/status";
import { Link } from "@/i18n/navigation";
import { addDaysTo, localDate } from "@/lib/slots";
import { requireClinic } from "@/server/auth/session";
import { weekAppointments } from "@/server/dashboard/queries";

export const dynamic = "force-dynamic";

// These free their time, so they would only clutter the week. The Appointments screen lists them.
const HIDDEN = new Set(["cancelled_by_patient", "cancelled_by_clinic", "rescheduled"]);
const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const mondayOf = (date: string) => addDaysTo(date, -((noon(date).getUTCDay() + 6) % 7));

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ week?: string }> };

// shortcut: a read-only week for the whole clinic. Day and month views, drag to reschedule and
// click to create come with the New appointment screen; a practitioner filter with the Team screen.
export default async function CalendarPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const t = await getTranslations("calendar");
  const format = await getFormatter();

  const today = localDate(Date.now(), clinic.timezone);
  const asked = (await searchParams).week;
  const picked = typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(noon(asked).getTime()) ? asked : today;
  const monday = mondayOf(picked);
  const dates = Array.from({ length: 7 }, (_, i) => addDaysTo(monday, i));
  const visits = (await weekAppointments(clinic, locale, monday)).filter((a) => !HIDDEN.has(a.status));
  const week = (date: string) => ({ pathname: "/dashboard/calendar", query: { week: date } });

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.range}>{format.dateTimeRange(noon(monday), noon(dates[6]), { dateStyle: "long", timeZone: "UTC" })}</p>
        <nav className={styles.nav} aria-label={t("weeks")}>
          <Link className={styles.link} href="/dashboard/appointments/new">
            {t("new")}
          </Link>
          <Link className={styles.link} href={week(addDaysTo(monday, -7))}>
            {t("previous")}
          </Link>
          {monday === mondayOf(today) ? null : (
            <Link className={styles.link} href="/dashboard/calendar">
              {t("thisWeek")}
            </Link>
          )}
          <Link className={styles.link} href={week(addDaysTo(monday, 7))}>
            {t("next")}
          </Link>
        </nav>
      </header>
      <ol className={styles.week}>
        {dates.map((date) => {
          const mine = visits.filter((a) => localDate(a.startAt, clinic.timezone) === date);
          return (
            <li key={date} className={styles.day} aria-current={date === today ? "date" : undefined}>
              <h2 className={styles.dayName}>
                <span>{format.dateTime(noon(date), { weekday: "long", timeZone: "UTC" })}</span>
                {format.dateTime(noon(date), { day: "numeric", month: "short", timeZone: "UTC" })}
              </h2>
              {mine.length ? (
                <ul className={styles.visits}>
                  {mine.map((a) => (
                    <li key={a.id} className={styles.visit}>
                      <time dateTime={new Date(a.startAt).toISOString()}>{format.dateTime(a.startAt, { hour: "2-digit", minute: "2-digit", timeZone: clinic.timezone })}</time>
                      <Link href={`/dashboard/appointments/${a.id}`}>{a.patient}</Link>
                      <span>{a.service}</span>
                      <StatusBadge status={a.status} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>{t("empty")}</p>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
