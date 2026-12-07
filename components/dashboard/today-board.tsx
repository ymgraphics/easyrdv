"use client";

import { useTransition } from "react";
import { Phone } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { useRouter } from "@/i18n/navigation";
import type { AppointmentStatus, AppointmentView } from "@/lib/views";
import { addSampleData, setAppointmentStatus } from "@/server/dashboard/actions";
import { StatusBadge } from "./status";
import styles from "./today.module.css";

const WAITING_FOR_VISIT: AppointmentStatus[] = ["pending", "confirmed"];
const BOOKED: AppointmentStatus[] = ["pending", "confirmed", "checked_in", "completed", "no_show"];

type Props = { appointments: AppointmentView[]; now: number; canAddSamples: boolean };

export function TodayBoard({ appointments: rows, now, canAddSamples }: Props) {
  const t = useTranslations("today");
  const format = useFormatter();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const run = (work: () => Promise<unknown>) =>
    startTransition(async () => {
      await work();
      router.refresh();
    });
  const count = (...statuses: AppointmentStatus[]) => rows.filter((a) => statuses.includes(a.status)).length;
  const time = (ms: number) => format.dateTime(new Date(ms), { hour: "2-digit", minute: "2-digit" });

  // Whoever is already in the waiting room comes first, then the next visit still to come.
  const next = rows.find((a) => a.status === "checked_in") ?? rows.find((a) => WAITING_FOR_VISIT.includes(a.status));

  const change = (a: AppointmentView, status: AppointmentStatus, variant: "secondary" | "ghost", label: string) => (
    <Button variant={variant} size="sm" disabled={pending} onClick={() => run(() => setAppointmentStatus(a.id, status))}>
      {label}
    </Button>
  );
  const actions = (a: AppointmentView) =>
    a.status === "checked_in" ? (
      change(a, "completed", "secondary", t("actions.complete"))
    ) : WAITING_FOR_VISIT.includes(a.status) ? (
      <>
        {change(a, "checked_in", "secondary", t("actions.checkIn"))}
        {change(a, "no_show", "ghost", t("actions.noShow"))}
      </>
    ) : null;

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.sub}>{format.dateTime(new Date(now), { dateStyle: "full" })}</p>
      </header>

      {rows.length === 0 ? (
        <div className={styles.card}>
          <EmptyState
            title={t("empty.title")}
            description={t("empty.body")}
            action={
              canAddSamples ? (
                <Button variant="secondary" loading={pending} onClick={() => run(addSampleData)}>
                  {t("empty.addSamples")}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          <section aria-label={t("counters.label")} className={styles.kpis}>
            <MetricCard label={t("counters.booked")} value={count(...BOOKED)} context={t("counters.bookedContext")} />
            <MetricCard label={t("counters.confirmed")} value={count("confirmed")} context={t("counters.confirmedContext")} />
            <MetricCard label={t("counters.waiting")} value={count("checked_in")} context={t("counters.waitingContext")} />
            <MetricCard label={t("counters.done")} value={count("completed")} context={t("counters.doneContext")} />
          </section>

          <div className={styles.columns}>
            <section className={styles.region} aria-labelledby="schedule-title">
              <h2 id="schedule-title" className={styles.regionTitle}>
                {t("schedule")}
              </h2>
              <div className={styles.card}>
                <ol className={styles.rows}>
                  {rows.map((a) => (
                    <li key={a.id} className={styles.row} data-done={!WAITING_FOR_VISIT.includes(a.status) && a.status !== "checked_in"}>
                      <time className={styles.time} dateTime={new Date(a.startAt).toISOString()}>
                        {time(a.startAt)}
                      </time>
                      <div className={styles.patient}>
                        <Avatar name={a.patient} size="md" />
                        <div className={styles.text}>
                          <span className={styles.who}>{a.patient}</span>
                          <span className={styles.what}>{a.service}</span>
                        </div>
                      </div>
                      <div className={styles.side}>
                        <StatusBadge status={a.status} />
                        <div className={styles.actions}>{actions(a)}</div>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </section>

            <section className={styles.region} aria-labelledby="next-title">
              <h2 id="next-title" className={styles.regionTitle}>
                {t("next.title")}
              </h2>
              <div className={styles.card}>
                {next ? (
                  <div className={styles.next}>
                    <time className={styles.nextTime} dateTime={new Date(next.startAt).toISOString()}>
                      {time(next.startAt)}
                    </time>
                    <div className={styles.patient}>
                      <Avatar name={next.patient} size="lg" />
                      <div className={styles.text}>
                        <span className={styles.who}>{next.patient}</span>
                        <span className={styles.what}>{next.service}</span>
                      </div>
                    </div>
                    <div className={styles.nextActions}>
                      <StatusBadge status={next.status} />
                      {next.firstVisit ? <Badge tone="neutral">{t("next.firstVisit")}</Badge> : null}
                    </div>
                    <div className={styles.nextActions}>
                      {actions(next)}
                      <a className={styles.call} href={`tel:${next.phone}`}>
                        <Phone size={16} aria-hidden="true" />
                        {t("actions.call")}
                      </a>
                    </div>
                  </div>
                ) : (
                  <p className={styles.empty}>{t("next.none")}</p>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </>
  );
}
