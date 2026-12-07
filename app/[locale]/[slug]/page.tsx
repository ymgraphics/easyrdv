import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { BookingForm } from "@/components/booking/booking-form";
import { BookingShell } from "@/components/booking/booking-shell";
import styles from "@/components/booking/booking.module.css";
import { Link } from "@/i18n/navigation";
import { addDaysTo, daySlots, localDate } from "@/lib/slots";
import { bookingContext } from "@/server/booking/queries";

export const dynamic = "force-dynamic";

const WINDOW = 14; // days shown at once
const DAY = 86_400_000;

type Props = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await bookingContext((await params).slug);
  return ctx ? { title: ctx.clinic.name } : {};
}

// Every step is a plain link that adds one choice to the address, so choosing a service, a day
// and a time works without JavaScript and the back button undoes one choice.
export default async function BookingPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const ctx = await bookingContext(slug);
  if (!ctx) notFound();
  const { clinic, services, practitioner, scoped } = ctx;

  const query = await searchParams;
  const one = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const t = await getTranslations("booking");
  const format = await getFormatter();
  const tz = clinic.timezone;
  const path = `/${slug}`;
  const nameOf = (s: (typeof services)[number]) => s.name[locale as "fr"] ?? Object.values(s.name)[0] ?? "";
  const priceOf = (s: (typeof services)[number]) =>
    s.priceMinor == null ? null : format.number(s.priceMinor / 100, { style: "currency", currency: clinic.currency });

  const service = services.find((s) => s.id === one("service")) ?? (services.length === 1 ? services[0] : undefined);
  const heading = <h1 className={styles.title}>{t("title")}</h1>;

  if (!practitioner || services.length === 0) {
    return (
      <BookingShell clinicName={clinic.name} href={{ pathname: path }}>
        {heading}
        <p className={styles.muted}>{t("unavailable")}</p>
      </BookingShell>
    );
  }

  if (!service) {
    return (
      <BookingShell clinicName={clinic.name} href={{ pathname: path }}>
        {heading}
        <h2 className={styles.step}>{t("steps.service")}</h2>
        <ul className={styles.list}>
          {services.map((s) => (
            <li key={s.id}>
              <Link className={styles.option} href={{ pathname: path, query: { service: s.id } }}>
                <span>{nameOf(s)}</span>
                <small>{[t("duration", { minutes: s.durationMinutes }), priceOf(s)].filter(Boolean).join(" · ")}</small>
              </Link>
            </li>
          ))}
        </ul>
      </BookingShell>
    );
  }

  const now = Date.now();
  const today = localDate(now, tz);
  const lastDay = localDate(now + clinic.bookingRules.maxAdvanceDays * DAY, tz);
  const asked = one("from");
  const from = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked > today && asked <= lastDay ? asked : today;
  const dates = Array.from({ length: WINDOW }, (_, i) => addDaysTo(from, i));
  const availability = await scoped.availability(practitioner.id, new Date(`${from}T00:00:00Z`), new Date(`${dates[WINDOW - 1]}T23:59:59Z`));
  const days = dates.map((date) => ({ date, slots: daySlots(date, tz, availability, service, clinic.bookingRules, now) }));

  const base = { service: service.id, ...(from === today ? {} : { from }) };
  const time = Number(one("time"));
  const chosen = days.some((d) => d.slots.includes(time)) ? time : undefined;
  const day = days.find((d) => d.date === one("day") && d.slots.length) ?? days.find((d) => d.slots.length);
  const here = { pathname: path, query: { ...base, ...(day ? { day: day.date } : {}), ...(chosen ? { time: String(chosen) } : {}) } };

  const zone = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: "long" }).formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? tz;
  const summary = (
    <dl className={styles.summary}>
      <div>
        <dt>{t("summary.service")}</dt>
        <dd>{[nameOf(service), t("duration", { minutes: service.durationMinutes }), priceOf(service)].filter(Boolean).join(" · ")}</dd>
      </div>
      <div>
        <dt>{t("summary.with")}</dt>
        <dd>{practitioner.displayName}</dd>
      </div>
      {chosen ? (
        <div>
          <dt>{t("summary.when")}</dt>
          <dd>{format.dateTime(new Date(chosen), { dateStyle: "full", timeStyle: "short", timeZone: tz })}</dd>
        </div>
      ) : null}
    </dl>
  );

  if (chosen) {
    return (
      <BookingShell clinicName={clinic.name} href={here}>
        {heading}
        {summary}
        <div className={styles.row}>
          <h2 className={styles.step}>{t("steps.details")}</h2>
          <Link className={styles.link} href={{ pathname: path, query: { ...base, day: localDate(chosen, tz) } }}>
            {t("changeTime")}
          </Link>
        </div>
        <BookingForm slug={slug} serviceId={service.id} startAt={chosen} />
      </BookingShell>
    );
  }

  const later = addDaysTo(from, WINDOW);
  return (
    <BookingShell clinicName={clinic.name} href={here}>
      {heading}
      {summary}
      {services.length > 1 ? (
        <Link className={styles.link} href={path}>
          {t("changeService")}
        </Link>
      ) : null}
      <h2 className={styles.step}>{t("steps.day")}</h2>
      <ul className={styles.days}>
        {days.map((d) => {
          const noon = new Date(`${d.date}T12:00:00Z`);
          const label = (
            <>
              <small>{format.dateTime(noon, { weekday: "short", timeZone: "UTC" })}</small>
              {format.dateTime(noon, { day: "numeric", month: "short", timeZone: "UTC" })}
            </>
          );
          return (
            <li key={d.date}>
              {d.slots.length ? (
                <Link className={styles.chip} href={{ pathname: path, query: { ...base, day: d.date } }} aria-current={d === day ? "true" : undefined}>
                  {label}
                </Link>
              ) : (
                <span className={`${styles.chip} ${styles.closed}`}>
                  {label}
                  <span className="visually-hidden">{t("dayFull")}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className={styles.row}>
        {from > today ? (
          <Link className={styles.link} href={{ pathname: path, query: { service: service.id, from: addDaysTo(from, -WINDOW) } }}>
            {t("earlier")}
          </Link>
        ) : (
          <span />
        )}
        {later <= lastDay ? (
          <Link className={styles.link} href={{ pathname: path, query: { service: service.id, from: later } }}>
            {t("later")}
          </Link>
        ) : null}
      </div>
      {day ? (
        <>
          <h2 className={styles.step}>
            {t("steps.time", { date: format.dateTime(new Date(`${day.date}T12:00:00Z`), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }) })}
          </h2>
          <ul className={styles.times}>
            {day.slots.map((s) => (
              <li key={s}>
                <Link className={styles.chip} href={{ pathname: path, query: { ...base, day: day.date, time: String(s) } }}>
                  {format.dateTime(new Date(s), { hour: "2-digit", minute: "2-digit", timeZone: tz })}
                </Link>
              </li>
            ))}
          </ul>
          <p className={styles.muted}>{t("timezone", { zone })}</p>
        </>
      ) : (
        <p className={styles.muted}>{t("noSlots")}</p>
      )}
    </BookingShell>
  );
}
