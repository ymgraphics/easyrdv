// Every figure on the Analytics screen, computed from plain rows. Pure: no database, no clock, so
// tests can check each number against a hand count. Days are calendar days in the clinic's timezone.
import { TZDate } from "@date-fns/tz";
import { addDaysTo, localDate } from "./slots";

export type Visit = {
  startAt: Date;
  endAt: Date;
  createdAt: Date;
  status: string;
  source: string;
  sourceTag: string | null;
  serviceId: string;
  practitionerId: string;
  patientId: string;
  priceMinor: number | null;
  patientConfirmedAt: Date | null;
  cancelledAt: Date | null;
};
export type Message = { templateKey: string; status: string; sendingMode: string; errorCode: string | null; dueAt: Date; serviceId: string; practitionerId: string };
export type AnalyticsData = {
  visits: Visit[];
  /** Each patient's first visit ever, to tell new patients from returning ones. */
  firstVisit: Map<string, Date>;
  messages: Message[];
  replies: { handledAs: string; createdAt: Date }[];
  funnel: { step: string; sessionHash: string; createdAt: Date }[];
  hours: { practitionerId: string; weekday: number; startMinute: number; endMinute: number }[];
  timeOff: { practitionerId: string | null; startDate: string; endDate: string }[];
};
export type Range = { from: string; to: string };
export type Filter = { practitionerId?: string; serviceId?: string };
export type Bucket = "day" | "week" | "month";

const HOUR = 3_600_000;
const NOON_MINUTE = 13 * 60; // afternoons start at 13:00
const CANCELLED = ["cancelled_by_patient", "cancelled_by_clinic"];
const HELD = ["pending", "confirmed", "checked_in", "completed", "no_show"]; // visits that keep their time
export const FUNNEL = ["page_view", "service_chosen", "slot_chosen", "details_entered", "booked"] as const;

const rate = (part: number, whole: number) => (whole ? part / whole : null);
const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const tally = <K extends string | number>(keys: K[]) => keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<K, number>());

export function days({ from, to }: Range) {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDaysTo(d, 1)) out.push(d);
  return out;
}

/** The period of the same length just before this one. */
export function previous(range: Range): Range {
  const length = days(range).length;
  return { from: addDaysTo(range.from, -length), to: addDaysTo(range.from, -1) };
}

/** The first instant of a clinic-local day. */
export function dayStart(date: string, timezone: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(new TZDate(y, m - 1, d, 0, 0, timezone).getTime());
}

export function bucketOf(date: string, by: Bucket) {
  if (by === "month") return date.slice(0, 7);
  if (by === "week") return addDaysTo(date, -((weekdayOf(date) + 6) % 7)); // the Monday
  return date;
}

export function report(data: AnalyticsData, range: Range, timezone: string, filter: Filter = {}, by: Bucket = "day") {
  const inRange = (at: Date) => {
    const date = localDate(at.getTime(), timezone);
    return range.from <= date && date <= range.to;
  };
  const mine = (r: { practitionerId: string; serviceId: string }) =>
    (!filter.practitionerId || r.practitionerId === filter.practitionerId) && (!filter.serviceId || r.serviceId === filter.serviceId);

  const all = data.visits.filter((v) => mine(v) && inRange(v.startAt));
  const booked = all.filter((v) => v.status !== "rescheduled"); // a moved visit counts once, at its new time
  const count = (statuses: string[]) => booked.filter((v) => statuses.includes(v.status)).length;
  const completed = count(["completed"]);
  const missed = count(["no_show"]);
  const attended = count(["completed", "checked_in"]);
  const kept = booked.filter((v) => !CANCELLED.includes(v.status));

  // Volume, per day, week or month.
  const buckets = [...new Set(days(range).map((d) => bucketOf(d, by)))];
  const series = buckets.map((bucket) => {
    const here = booked.filter((v) => bucketOf(localDate(v.startAt.getTime(), timezone), by) === bucket);
    const n = (statuses: string[]) => here.filter((v) => statuses.includes(v.status)).length;
    return { bucket, booked: here.length, completed: n(["completed"]), cancelled: n(CANCELLED), missed: n(["no_show"]) };
  });

  // Patients. "New" means the patient's first visit ever falls in this period.
  const active = new Set(kept.map((v) => v.patientId));
  const fresh = [...active].filter((p) => {
    const first = data.firstVisit.get(p);
    return first && inRange(first);
  });
  const visitsPer = tally(kept.map((v) => v.patientId));

  // Demand: when visits are booked for, in the clinic's time.
  const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const v of booked) {
    const local = new TZDate(v.startAt.getTime(), timezone);
    heatmap[local.getDay()][local.getHours()]++;
  }
  const ahead = booked.filter((v) => v.source !== "walk_in").map((v) => (v.startAt.getTime() - v.createdAt.getTime()) / (24 * HOUR));

  // Capacity: opening hours against the time taken by visits, per practitioner and weekday,
  // split into mornings and afternoons for the insight.
  const practitioners = [...new Set(data.hours.map((h) => h.practitionerId))].filter((p) => !filter.practitionerId || p === filter.practitionerId);
  const open = new Map<string, number>(); // `${practitionerId}:${weekday}:${afternoon}` -> minutes
  for (const date of days(range)) {
    const weekday = weekdayOf(date);
    for (const p of practitioners) {
      if (data.timeOff.some((o) => (o.practitionerId === null || o.practitionerId === p) && o.startDate <= date && date <= o.endDate)) continue;
      for (const h of data.hours.filter((x) => x.practitionerId === p && x.weekday === weekday)) {
        const morning = Math.max(0, Math.min(h.endMinute, NOON_MINUTE) - h.startMinute);
        const afternoon = Math.max(0, h.endMinute - Math.max(h.startMinute, NOON_MINUTE));
        open.set(`${p}:${weekday}:0`, (open.get(`${p}:${weekday}:0`) ?? 0) + morning);
        open.set(`${p}:${weekday}:1`, (open.get(`${p}:${weekday}:1`) ?? 0) + afternoon);
      }
    }
  }
  const taken = new Map<string, number>();
  for (const v of booked.filter((x) => HELD.includes(x.status))) {
    const local = new TZDate(v.startAt.getTime(), timezone);
    const key = `${v.practitionerId}:${local.getDay()}:${local.getHours() * 60 + local.getMinutes() >= NOON_MINUTE ? 1 : 0}`;
    taken.set(key, (taken.get(key) ?? 0) + (v.endAt.getTime() - v.startAt.getTime()) / 60_000);
  }
  const sum = (map: Map<string, number>, match: (key: string[]) => boolean) => [...map].filter(([k]) => match(k.split(":"))).reduce((s, [, n]) => s + n, 0);
  // Visits on a closed half-day (a walk-in on a Sunday) take no open time, so they are left out.
  const capacity = (match: (key: string[]) => boolean) => ({ available: sum(open, match), booked: sum(taken, (k) => match(k) && (open.get(k.join(":")) ?? 0) > 0) });
  const byPractitioner = practitioners.map((id) => ({ id, ...capacity(([p]) => p === id) }));
  const byWeekday = [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, ...capacity(([, w]) => w === String(weekday)) })).filter((w) => w.available > 0);
  const total = capacity(() => true);
  // The emptiest half-day, if the period is long enough to say so and it has at least two open hours.
  const halves = [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => [0, 1].map((half) => ({ weekday, afternoon: half === 1, ...capacity(([, w, a]) => w === String(weekday) && a === String(half)) })));
  const emptiest =
    days(range).length >= 7
      ? halves
          .filter((h) => h.available >= 120)
          .map((h) => ({ ...h, empty: 1 - Math.min(1, h.booked / h.available) }))
          .sort((x, y) => y.empty - x.empty)[0]
      : undefined;

  // Channels.
  const bySource = Object.fromEntries(tally(booked.map((v) => v.source)));
  const byTag = Object.fromEntries(tally(booked.filter((v) => v.sourceTag).map((v) => v.sourceTag!)));

  // Funnel: visitors per step. Practitioner and service filters do not apply: the visitor has not chosen yet.
  const funnel = FUNNEL.map((step) => ({ step, visitors: new Set(data.funnel.filter((f) => f.step === step && inRange(f.createdAt)).map((f) => f.sessionHash)).size }));

  // WhatsApp.
  const messages = data.messages.filter((m) => mine(m) && inRange(m.dueAt));
  const sent = messages.filter((m) => ["sent", "delivered", "read"].includes(m.status));
  const remindersSent = sent.filter((m) => m.templateKey === "appointment_reminder").length;
  const replies = data.replies.filter((r) => inRange(r.createdAt));
  const happened = booked.filter((v) => ["completed", "checked_in", "no_show"].includes(v.status));
  const noShowAmong = (list: Visit[]) => ({ visits: list.length, rate: rate(list.filter((v) => v.status === "no_show").length, list.length) });

  const priced = booked.some((v) => v.priceMinor !== null);
  return {
    volume: { booked: booked.length, completed, cancelled: count(CANCELLED), missed, series },
    reliability: {
      noShowRate: rate(missed, missed + attended),
      cancelledByPatientRate: rate(count(["cancelled_by_patient"]), booked.length),
      cancelledByClinicRate: rate(count(["cancelled_by_clinic"]), booked.length),
      // Late: cancelled less than 24 hours before the visit.
      lateCancellations: booked.filter((v) => CANCELLED.includes(v.status) && v.cancelledAt && v.startAt.getTime() - v.cancelledAt.getTime() < 24 * HOUR).length,
      rescheduleRate: rate(all.length - booked.length, all.length),
    },
    patients: {
      active: active.size,
      new: fresh.length,
      returning: active.size - fresh.length,
      repeatRate: rate([...visitsPer.values()].filter((n) => n >= 2).length, active.size),
    },
    demand: {
      heatmap,
      services: [...tally(booked.map((v) => v.serviceId))].map(([id, visits]) => ({ id, visits })).sort((x, y) => y.visits - x.visits),
      leadDays: ahead.length ? ahead.reduce((s, n) => s + n, 0) / ahead.length : null,
    },
    capacity: { ...total, unfilledMinutes: Math.max(0, total.available - total.booked), byPractitioner, byWeekday, emptiest },
    channels: { bySource, byTag },
    funnel,
    whatsapp: {
      sent: sent.length,
      delivered: messages.filter((m) => ["delivered", "read"].includes(m.status)).length,
      read: messages.filter((m) => m.status === "read").length,
      failed: messages.filter((m) => m.status === "failed" || (m.status === "to_send" && m.errorCode)).length,
      automatic: sent.filter((m) => m.sendingMode === "linked").length,
      tapToSend: sent.filter((m) => m.sendingMode === "tap_to_send").length,
      remindersSent,
      confirmedByReply: rate(replies.filter((r) => r.handledAs === "confirm").length, remindersSent),
      cancelledByReply: rate(replies.filter((r) => r.handledAs === "cancel").length, remindersSent),
      noShowConfirmed: noShowAmong(happened.filter((v) => v.patientConfirmedAt)),
      noShowUnconfirmed: noShowAmong(happened.filter((v) => !v.patientConfirmedAt)),
    },
    revenueMinor: priced ? booked.filter((v) => v.status === "completed").reduce((s, v) => s + (v.priceMinor ?? 0), 0) : null,
  };
}

export type Report = ReturnType<typeof report>;

/** One CSV file: a header row, then the rows. Cells with commas, quotes or line breaks are quoted. */
export function toCsv(rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    const s = v === null ? "" : String(v);
    // A leading = + - @ would run as a formula in a spreadsheet.
    const safe = /^[=+\-@]/.test(s) && typeof v === "string" ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
