import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Input } from "@/components/arc/input/input";
import { ActionForm } from "@/components/dashboard/action-form";
import styles from "@/components/dashboard/setup.module.css";
import { Link } from "@/i18n/navigation";
import { requireClinic } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";
import { addTimeOff, removeTimeOff, saveHours } from "@/server/setup/actions";

export const dynamic = "force-dynamic";

const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const clock = (minute?: number) => (minute == null ? "" : `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`);

export default async function AvailabilityPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const scoped = clinicDb(db, clinic.id);
  // shortcut: one week for the first active practitioner, add a practitioner picker with the Team screen
  const doctor = (await scoped.practitioners.list()).find((p) => p.active);
  const [hours, closures] = await Promise.all([doctor ? scoped.hours.list(doctor.id) : [], scoped.timeOff.list()]);
  const t = await getTranslations("availability");
  const format = await getFormatter();
  // 7 January 2024 was a Sunday, so day 7 + n is weekday n.
  const dayName = (weekday: number) => format.dateTime(new Date(Date.UTC(2024, 0, 7 + weekday)), { weekday: "long", timeZone: "UTC" });
  const day = (date: string) => format.dateTime(new Date(`${date}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t("lead", { timezone: clinic.timezone })}</p>
        <Link className={styles.link} href={`/${clinic.slug}`} target="_blank">
          {t("openBookingPage")}
        </Link>
      </header>
      <div className={styles.stack}>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("week.title")}</h2>
          <p className={styles.muted}>{t("week.hint")}</p>
          <ActionForm action={saveHours} submitLabel={t("week.save")}>
            <div className={styles.week}>
              {WEEK.map((weekday) => {
                const ranges = hours.filter((h) => h.weekday === weekday);
                return (
                  <fieldset key={weekday} className={styles.day}>
                    <legend>{dayName(weekday)}</legend>
                    {[0, 1].map((part) => (
                      <span key={part} className={styles.range}>
                        <input
                          className={styles.time}
                          type="time"
                          step={300}
                          name={`d${weekday}_${part}_start`}
                          defaultValue={clock(ranges[part]?.startMinute)}
                          aria-label={t(part ? "week.secondFrom" : "week.firstFrom")}
                        />
                        <span aria-hidden="true">–</span>
                        <input
                          className={styles.time}
                          type="time"
                          step={300}
                          name={`d${weekday}_${part}_end`}
                          defaultValue={clock(ranges[part]?.endMinute)}
                          aria-label={t(part ? "week.secondTo" : "week.firstTo")}
                        />
                      </span>
                    ))}
                  </fieldset>
                );
              })}
            </div>
          </ActionForm>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("closures.title")}</h2>
          <p className={styles.muted}>{t("closures.hint")}</p>
          {closures.length ? (
            <ul className={styles.closures}>
              {closures.map((c) => (
                <li key={c.id}>
                  <span>
                    {c.startDate === c.endDate ? day(c.startDate) : t("closures.range", { from: day(c.startDate), to: day(c.endDate) })}
                    {c.reason ? <small>{c.reason}</small> : null}
                  </span>
                  <ActionForm action={removeTimeOff} submitLabel={t("closures.remove")} variant="ghost">
                    <input type="hidden" name="id" value={c.id} />
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : null}
          <ActionForm action={addTimeOff} submitLabel={t("closures.add")} resetOnSuccess>
            <div className={styles.fields}>
              <Input name="startDate" type="date" required label={t("closures.from")} />
              <Input name="endDate" type="date" required label={t("closures.to")} />
              <div className={styles.wide}>
                <Input name="reason" maxLength={80} label={t("closures.reason")} />
              </div>
            </div>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
