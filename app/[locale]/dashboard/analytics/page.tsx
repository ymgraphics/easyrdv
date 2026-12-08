import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Button } from "@/components/arc/button/button";
import styles from "@/components/dashboard/analytics.module.css";
import setup from "@/components/dashboard/setup.module.css";
import { Link } from "@/i18n/navigation";
import { FUNNEL } from "@/lib/analytics";
import { addDaysTo, localDate } from "@/lib/slots";
import { analyticsFor } from "@/server/analytics/report";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

// Every figure here is computed in lib/analytics.ts. This page only lays them out.
export default async function AnalyticsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const view = await analyticsFor(locale, await searchParams);
  if (!view) {
    return (
      <header className={setup.head}>
        <h1 className={setup.title}>{t("analytics.title")}</h1>
        <p className={setup.lead}>{t("analytics.ownerOnly")}</p>
      </header>
    );
  }
  const { clinic, range, before, by, filter, services, practitioners, repeatNoShows, now, then } = view;
  const format = await getFormatter();

  const day = (date: string) => format.dateTime(new Date(`${date}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  const weekday = (w: number, style: "long" | "short" = "long") => format.dateTime(new Date(Date.UTC(2027, 1, 28 + w)), { weekday: style, timeZone: "UTC" });
  const percent = (x: number | null) => (x === null ? t("analytics.none") : format.number(x, { style: "percent", maximumFractionDigits: 0 }));
  const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${format.number(Math.abs(n), { maximumFractionDigits: 0 })}`;
  const money = (minor: number) => format.number(minor / 100, { style: "currency", currency: clinic.currency, maximumFractionDigits: 0 });
  const serviceName = (id: string) => {
    const s = services.find((x) => x.id === id);
    return s ? (s.name[locale as "fr"] ?? Object.values(s.name)[0] ?? "") : "";
  };
  const practitionerName = (id: string) => practitioners.find((p) => p.id === id)?.displayName ?? "";

  // The current filters, carried by the preset links and the CSV downloads.
  const kept = { ...(filter.practitionerId ? { practitioner: filter.practitionerId } : {}), ...(filter.serviceId ? { service: filter.serviceId } : {}) };
  const query = new URLSearchParams({ from: range.from, to: range.to, by, ...kept }).toString();
  const csv = (chart: string) => (
    // A plain link: the file is made by an API route, outside the translated pages.
    <a className={setup.link} href={`/api/analytics/${chart}?${query}`} download>
      {t("analytics.csv")}
    </a>
  );
  const today = localDate(Date.now(), clinic.timezone);

  // A count, with its change against the period before.
  const card = (label: string, value: string, change?: string) => (
    <div className={styles.metric}>
      <span>{label}</span>
      <strong>{value}</strong>
      {change ? <small>{t("analytics.change", { value: change })}</small> : null}
    </div>
  );
  const countCard = (key: "booked" | "completed" | "cancelled" | "missed") =>
    card(t(`analytics.cards.${key}`), format.number(now.volume[key]), signed(now.volume[key] - then.volume[key]));
  const pointsChange = (a: number | null, b: number | null) => (a === null || b === null ? undefined : t("analytics.points", { value: signed((a - b) * 100) }));

  const bars = (rows: { label: string; value: number; shown?: string }[]) => {
    const top = Math.max(1, ...rows.map((r) => r.value));
    return (
      <ul className={styles.bars}>
        {rows.map((r) => (
          <li key={r.label}>
            <span>{r.label}</span>
            <span className={styles.track} aria-hidden="true">
              <span className={styles.fill} style={{ width: `${(r.value / top) * 100}%` }} />
            </span>
            <span className={styles.value}>{r.shown ?? format.number(r.value)}</span>
          </li>
        ))}
      </ul>
    );
  };
  const facts = (rows: [string, string][]) => (
    <dl className={styles.facts}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
  const section = (title: string, chart: string, body: React.ReactNode, lead?: string) => (
    <section className={setup.card}>
      <div className={styles.head}>
        <h2 className={setup.cardTitle}>{title}</h2>
        {csv(chart)}
      </div>
      {lead ? <p className={setup.muted}>{lead}</p> : null}
      {body}
    </section>
  );

  // One plain sentence above the charts: the emptiest half-day, or else the change in no-shows.
  const empty = now.capacity.emptiest;
  const insight =
    empty && empty.empty >= 0.2
      ? t("analytics.insight.empty", { day: weekday(empty.weekday), part: t(`analytics.insight.${empty.afternoon ? "afternoon" : "morning"}`), percent: percent(empty.empty) })
      : now.reliability.noShowRate !== null && then.reliability.noShowRate !== null
        ? t("analytics.insight.noShow", { now: percent(now.reliability.noShowRate), then: percent(then.reliability.noShowRate) })
        : null;

  // The heatmap shows the hours that have visits or opening hours, 08:00 to 19:00 at least.
  const busyHours = now.demand.heatmap.flatMap((row) => row.flatMap((n, hour) => (n ? [hour] : [])));
  const firstHour = Math.min(8, ...busyHours);
  const lastHour = Math.max(19, ...busyHours);
  const hours = Array.from({ length: lastHour - firstHour + 1 }, (_, i) => firstHour + i);
  const peak = Math.max(1, ...now.demand.heatmap.flat());
  const peakSeries = Math.max(1, ...now.volume.series.map((s) => s.booked));
  const share = (part: number, whole: number) => (whole ? part / whole : null);
  const steps = now.funnel;

  return (
    <>
      <header className={setup.head}>
        <h1 className={setup.title}>{t("analytics.title")}</h1>
        <p className={setup.lead}>{t("analytics.lead")}</p>
      </header>

      <form className={styles.filters} method="get">
        <label>
          {t("analytics.filters.from")}
          <input type="date" name="from" defaultValue={range.from} max={today} />
        </label>
        <label>
          {t("analytics.filters.to")}
          <input type="date" name="to" defaultValue={range.to} />
        </label>
        {practitioners.length > 1 ? (
          <label>
            {t("analytics.filters.practitioner")}
            <select name="practitioner" defaultValue={filter.practitionerId ?? ""}>
              <option value="">{t("analytics.filters.all")}</option>
              {practitioners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          {t("analytics.filters.service")}
          <select name="service" defaultValue={filter.serviceId ?? ""}>
            <option value="">{t("analytics.filters.all")}</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {serviceName(s.id)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("analytics.filters.by")}
          <select name="by" defaultValue={by}>
            {(["day", "week", "month"] as const).map((b) => (
              <option key={b} value={b}>
                {t(`analytics.filters.${b}`)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="secondary">
          {t("analytics.filters.apply")}
        </Button>
      </form>
      <nav className={styles.presets} aria-label={t("analytics.title")}>
        {([7, 30, 90, 365] as const).map((n) => (
          <Link key={n} className={setup.link} href={{ pathname: "/dashboard/analytics", query: { from: addDaysTo(today, -(n - 1)), to: today, ...kept } }}>
            {t(`analytics.presets.${n}`)}
          </Link>
        ))}
      </nav>
      <p className={setup.muted}>{t("analytics.period", { from: day(range.from), to: day(range.to), beforeFrom: day(before.from), beforeTo: day(before.to) })}</p>
      {insight ? <p className={styles.insight}>{insight}</p> : null}

      <div className={styles.cards}>
        {countCard("booked")}
        {countCard("completed")}
        {countCard("cancelled")}
        {countCard("missed")}
        {card(t("analytics.cards.noShowRate"), percent(now.reliability.noShowRate), pointsChange(now.reliability.noShowRate, then.reliability.noShowRate))}
        {now.revenueMinor !== null ? card(t("analytics.cards.revenue"), money(now.revenueMinor), then.revenueMinor !== null ? `${now.revenueMinor >= then.revenueMinor ? "+" : "−"}${money(Math.abs(now.revenueMinor - then.revenueMinor))}` : undefined) : null}
      </div>
      {now.revenueMinor !== null ? <p className={setup.muted}>{t("analytics.revenueNote")}</p> : null}

      <div className={styles.grid}>
        {section(
          t("analytics.volume.title"),
          "volume",
          now.volume.booked ? (
            <>
              <div className={styles.series} role="img" aria-label={`${t("analytics.volume.booked")}: ${now.volume.series.map((s) => `${s.bucket} ${s.booked}`).join(", ")}`}>
                {now.volume.series.map((s) => (
                  <span key={s.bucket} title={`${s.bucket}: ${s.booked}`} style={{ height: `${Math.max(2, (s.booked / peakSeries) * 100)}%` }} />
                ))}
              </div>
              {facts([
                [t("analytics.volume.booked"), format.number(now.volume.booked)],
                [t("analytics.volume.completed"), format.number(now.volume.completed)],
                [t("analytics.volume.cancelled"), format.number(now.volume.cancelled)],
                [t("analytics.volume.missed"), format.number(now.volume.missed)],
              ])}
            </>
          ) : (
            <p className={setup.muted}>{t("analytics.empty")}</p>
          ),
        )}

        {section(
          t("analytics.reliability.title"),
          "reliability",
          facts([
            [t("analytics.reliability.noShowRate"), percent(now.reliability.noShowRate)],
            [t("analytics.reliability.cancelledByPatient"), percent(now.reliability.cancelledByPatientRate)],
            [t("analytics.reliability.cancelledByClinic"), percent(now.reliability.cancelledByClinicRate)],
            [t("analytics.reliability.late"), format.number(now.reliability.lateCancellations)],
            [t("analytics.reliability.rescheduled"), percent(now.reliability.rescheduleRate)],
          ]),
        )}

        {section(
          t("analytics.patients.title"),
          "patients",
          <>
            {facts([
              [t("analytics.patients.active"), format.number(now.patients.active)],
              [t("analytics.patients.new"), format.number(now.patients.new)],
              [t("analytics.patients.returning"), format.number(now.patients.returning)],
              [t("analytics.patients.repeat"), percent(now.patients.repeatRate)],
            ])}
            {repeatNoShows.length ? (
              <>
                <h3 className={setup.muted}>{t("analytics.patients.repeatNoShows")}</h3>
                {facts(repeatNoShows.slice(0, 10).map((p) => [p.name, t("analytics.patients.missedCount", { count: p.missed })]))}
              </>
            ) : null}
          </>,
        )}

        {section(
          t("analytics.demand.title"),
          "demand",
          <>
            <h3 className={setup.muted}>{t("analytics.demand.heatmap")}</h3>
            <div className={styles.scroll}>
              <table className={styles.heat}>
                <thead>
                  <tr>
                    <th />
                    {hours.map((h) => (
                      <th key={h} scope="col">
                        {String(h).padStart(2, "0")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[1, 2, 3, 4, 5, 6, 0].map((w) => (
                    <tr key={w}>
                      <th scope="row">{weekday(w, "short")}</th>
                      {hours.map((h) => {
                        const n = now.demand.heatmap[w][h];
                        return (
                          <td key={h} style={{ "--level": n / peak } as React.CSSProperties} data-dark={n / peak > 0.5 ? "" : undefined}>
                            {n || ""}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3 className={setup.muted}>{t("analytics.demand.services")}</h3>
            {bars(now.demand.services.map((s) => ({ label: serviceName(s.id), value: s.visits })))}
            {facts([[t("analytics.demand.lead"), now.demand.leadDays === null ? t("analytics.none") : t("analytics.demand.leadDays", { days: format.number(now.demand.leadDays, { maximumFractionDigits: 1 }) })]])}
          </>,
        )}

        {section(
          t("analytics.capacity.title"),
          "capacity",
          <>
            {facts([[t("analytics.capacity.unfilled"), t("analytics.capacity.hours", { hours: format.number(now.capacity.unfilledMinutes / 60, { maximumFractionDigits: 0 }) })]])}
            {practitioners.length > 1 ? (
              <>
                <h3 className={setup.muted}>{t("analytics.capacity.practitioner")}</h3>
                {bars(now.capacity.byPractitioner.map((p) => ({ label: practitionerName(p.id), value: p.booked / Math.max(1, p.available), shown: percent(share(p.booked, p.available)) })))}
              </>
            ) : null}
            <h3 className={setup.muted}>{t("analytics.capacity.weekday")}</h3>
            {bars(now.capacity.byWeekday.map((w) => ({ label: weekday(w.weekday), value: w.booked / Math.max(1, w.available), shown: percent(share(w.booked, w.available)) })))}
          </>,
          t("analytics.capacity.lead"),
        )}

        {section(
          t("analytics.channels.title"),
          "channels",
          <>
            <h3 className={setup.muted}>{t("analytics.channels.source")}</h3>
            {bars(Object.entries(now.channels.bySource).map(([source, n]) => ({ label: t(`source.${source}` as "source.staff"), value: n })))}
            <h3 className={setup.muted}>{t("analytics.channels.tag")}</h3>
            {Object.keys(now.channels.byTag).length ? (
              bars(Object.entries(now.channels.byTag).map(([tag, n]) => ({ label: tag, value: n })))
            ) : (
              <p className={setup.muted}>{t("analytics.channels.noTag")}</p>
            )}
          </>,
        )}

        {section(
          t("analytics.funnel.title"),
          "funnel",
          <ul className={styles.bars}>
            {steps.map((s, i) => {
              const next = steps[i + 1];
              const dropped = next && s.visitors ? (s.visitors - next.visitors) / s.visitors : null;
              return (
                <li key={s.step}>
                  <span>
                    {t(`analytics.funnel.steps.${s.step as (typeof FUNNEL)[number]}`)}
                    {dropped ? (
                      <>
                        <br />
                        <small className={setup.muted}>{t("analytics.funnel.dropped", { percent: percent(dropped) })}</small>
                      </>
                    ) : null}
                  </span>
                  <span className={styles.track} aria-hidden="true">
                    <span className={styles.fill} style={{ width: `${(s.visitors / Math.max(1, steps[0].visitors)) * 100}%` }} />
                  </span>
                  <span className={styles.value}>{format.number(s.visitors)}</span>
                </li>
              );
            })}
          </ul>,
          t("analytics.funnel.lead"),
        )}

        {section(
          t("analytics.whatsapp.title"),
          "whatsapp",
          facts([
            [t("analytics.whatsapp.sent"), format.number(now.whatsapp.sent)],
            [t("analytics.whatsapp.delivered"), format.number(now.whatsapp.delivered)],
            [t("analytics.whatsapp.read"), format.number(now.whatsapp.read)],
            [t("analytics.whatsapp.failed"), format.number(now.whatsapp.failed)],
            [t("analytics.whatsapp.automatic"), percent(share(now.whatsapp.automatic, now.whatsapp.sent))],
            [t("analytics.whatsapp.tapToSend"), percent(share(now.whatsapp.tapToSend, now.whatsapp.sent))],
            [t("analytics.whatsapp.confirmed"), percent(now.whatsapp.confirmedByReply)],
            [t("analytics.whatsapp.cancelled"), percent(now.whatsapp.cancelledByReply)],
            [t("analytics.whatsapp.noShowConfirmed"), percent(now.whatsapp.noShowConfirmed.rate)],
            [t("analytics.whatsapp.noShowUnconfirmed"), percent(now.whatsapp.noShowUnconfirmed.rate)],
          ]),
        )}
      </div>
    </>
  );
}
