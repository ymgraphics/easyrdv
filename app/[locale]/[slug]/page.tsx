import { env } from "cloudflare:workers";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { BookingForm } from "@/components/booking/booking-form";
import { BookingShell } from "@/components/booking/booking-shell";
import { FunnelBeacon } from "@/components/booking/funnel-beacon";
import styles from "@/components/booking/booking.module.css";
import { Link } from "@/i18n/navigation";
import { brandingOf, imageUrl } from "@/lib/branding";
import { addDaysTo, daySlots, localDate } from "@/lib/slots";
import { sourceTagOf } from "@/server/analytics/funnel";
import { rescheduleAppointment } from "@/server/booking/actions";
import { bookingContext, canReschedule, managedAppointment } from "@/server/booking/queries";

export const dynamic = "force-dynamic";

const WINDOW = 14; // days shown at once
const DAY = 86_400_000;

type Props = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const ctx = await bookingContext(slug);
  if (!ctx) return {};
  const { clinic } = ctx;
  const brand = brandingOf(clinic.branding);
  const t = await getTranslations({ locale, namespace: "booking" });
  // What WhatsApp and social apps show when the link is shared: the cover is cut to 1200 x 630 for this.
  const description = (brand.welcome?.[locale as "fr"] || t("preview", { clinic: clinic.name })).replace(/\s+/g, " ");
  const images = brand.cover ? [{ url: new URL(imageUrl(clinic.id, "cover", brand.cover), env.APP_URL).href, width: 1200, height: 630 }] : undefined;
  return {
    title: clinic.name,
    description,
    openGraph: { title: clinic.name, description, images, type: "website" },
    // A reschedule address carries the manage token: keep it out of referrers and search engines.
    referrer: "no-referrer",
    robots: { index: !("reschedule" in (await searchParams)) },
  };
}

// Every step is a plain link that adds one choice to the address, so choosing a service, a day
// and a time works without JavaScript and the back button undoes one choice.
export default async function BookingPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const ctx = await bookingContext(slug);
  if (!ctx) notFound();
  const { clinic, services, scoped } = ctx;

  const query = await searchParams;
  const one = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const t = await getTranslations("booking");
  const format = await getFormatter();
  const tz = clinic.timezone;
  const path = `/${slug}`;
  // A channel tag from a shared link, kept through every step so the booking is credited to it.
  const src = sourceTagOf(one("src"));
  const tag: Record<string, string> = src ? { src } : {};
  const nameOf = (s: (typeof services)[number]) => s.name[locale as "fr"] ?? Object.values(s.name)[0] ?? "";
  const priceOf = (s: (typeof services)[number]) =>
    s.priceMinor == null ? null : format.number(s.priceMinor / 100, { style: "currency", currency: clinic.currency });

  // Reschedule mode: the manage link's token arrives in the address, and the service and
  // practitioner are those of the existing appointment.
  const token = one("reschedule");
  const moving = token ? await managedAppointment(slug, token) : undefined;
  if (token && (!moving || !canReschedule(moving.appointment, clinic.bookingRules, Date.now()))) notFound();
  const all = moving ? await scoped.services.list() : services;
  const practitioner = moving ? { id: moving.appointment.practitionerId, displayName: moving.appointment.practitioner } : ctx.practitioner;

  const service = moving
    ? all.find((s) => s.id === moving.appointment.serviceId)
    : (services.find((s) => s.id === one("service")) ?? (services.length === 1 ? services[0] : undefined));
  const heading = <h1 className={styles.title}>{t(moving ? "reschedule.title" : "title")}</h1>;

  if (!practitioner || all.length === 0) {
    return (
      <BookingShell clinic={clinic} href={{ pathname: path }}>
        {heading}
        <p className={styles.muted}>{t("unavailable")}</p>
      </BookingShell>
    );
  }

  if (!service) {
    // Plain text the owner wrote: React escapes it, and line breaks are kept by CSS.
    const welcome = brandingOf(clinic.branding).welcome?.[locale as "fr"];
    return (
      <BookingShell clinic={clinic} href={{ pathname: path }}>
        {heading}
        {welcome ? <p className={styles.welcome}>{welcome}</p> : null}
        <FunnelBeacon slug={slug} reached={1} src={src} />
        <h2 className={styles.step}>{t("steps.service")}</h2>
        <ul className={styles.list}>
          {services.map((s) => (
            <li key={s.id}>
              <Link className={styles.option} href={{ pathname: path, query: { service: s.id, ...tag } }}>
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
  const availability = await scoped.availability(practitioner.id, new Date(`${from}T00:00:00Z`), new Date(`${dates[WINDOW - 1]}T23:59:59Z`), { appointmentId: moving?.appointment.id });
  const days = dates.map((date) => ({ date, slots: daySlots(date, tz, availability, service, clinic.bookingRules, now) }));

  const base = { ...(token ? { reschedule: token } : { service: service.id, ...tag }), ...(from === today ? {} : { from }) };
  // A time someone is only holding still opens the details step: the hold may be this visitor's own.
  const unbooked = { ...availability, busy: availability.booked };
  const time = Number(one("time"));
  const chosen = dates.some((date) => daySlots(date, tz, unbooked, service, clinic.bookingRules, now).includes(time)) ? time : undefined;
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
      {moving ? (
        <div>
          <dt>{t("reschedule.current")}</dt>
          <dd>{format.dateTime(moving.appointment.startAt, { dateStyle: "full", timeStyle: "short", timeZone: tz })}</dd>
        </div>
      ) : null}
      {chosen ? (
        <div>
          <dt>{t(moving ? "reschedule.new" : "summary.when")}</dt>
          <dd>{format.dateTime(new Date(chosen), { dateStyle: "full", timeStyle: "short", timeZone: tz })}</dd>
        </div>
      ) : null}
    </dl>
  );
  const taken = one("taken") ? <Alert tone="danger" title={t("errors.slotTaken")} /> : null;

  if (chosen) {
    return (
      <BookingShell clinic={clinic} href={here}>
        {heading}
        {token ? null : <FunnelBeacon slug={slug} reached={3} src={src} />}
        {summary}
        <div className={styles.row}>
          <h2 className={styles.step}>{t(moving ? "reschedule.confirm" : "steps.details")}</h2>
          <Link className={styles.link} href={{ pathname: path, query: { ...base, day: localDate(chosen, tz) } }}>
            {t("changeTime")}
          </Link>
        </div>
        {token ? (
          <form action={rescheduleAppointment.bind(null, slug, token, chosen)} className={styles.form}>
            <Button type="submit">{t("reschedule.submit")}</Button>
          </form>
        ) : (
          // Keyed by the time, so choosing another time places a fresh hold.
          <BookingForm key={chosen} slug={slug} serviceId={service.id} startAt={chosen} sourceTag={src} />
        )}
      </BookingShell>
    );
  }

  const later = addDaysTo(from, WINDOW);
  return (
    <BookingShell clinic={clinic} href={here}>
      {heading}
      {token ? null : <FunnelBeacon slug={slug} reached={one("service") ? 2 : 1} src={src} />}
      {summary}
      {taken}
      {token ? (
        <Link className={styles.link} href={`${path}/manage/${token}`}>
          {t("reschedule.keep")}
        </Link>
      ) : services.length > 1 ? (
        <Link className={styles.link} href={{ pathname: path, query: tag }}>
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
          <Link className={styles.link} href={{ pathname: path, query: { ...base, from: addDaysTo(from, -WINDOW) } }}>
            {t("earlier")}
          </Link>
        ) : (
          <span />
        )}
        {later <= lastDay ? (
          <Link className={styles.link} href={{ pathname: path, query: { ...base, from: later } }}>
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
