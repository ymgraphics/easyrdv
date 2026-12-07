// Free start times for one practitioner on one calendar day. Pure: no database, no clock.
import { TZDate } from "@date-fns/tz";

const UNIT = 5 * 60_000;

export type Availability = {
  hours: { weekday: number; startMinute: number; endMinute: number }[];
  timeOff: { startDate: string; endDate: string }[];
  /** Starts (UTC ms) of the 5-minute units already taken. */
  busy: Set<number>;
};
type Service = { durationMinutes: number; bufferBeforeMinutes: number; bufferAfterMinutes: number };
type Rules = { slotStepMinutes: number; minNoticeMinutes: number; maxAdvanceDays: number };

const pad = (n: number) => String(n).padStart(2, "0");

/** The calendar date (YYYY-MM-DD) of an instant, as seen in the given timezone. */
export function localDate(ms: number, timezone: string) {
  const d = new TZDate(ms, timezone);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The date `days` after a YYYY-MM-DD date. Plain calendar arithmetic, no timezone involved. */
export function addDaysTo(date: string, days: number) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Start times (UTC ms, ascending) a patient may book on `date`, a clinic-local YYYY-MM-DD. */
export function daySlots(date: string, timezone: string, a: Availability, service: Service, rules: Rules, now: number) {
  if (a.timeOff.some((o) => o.startDate <= date && date <= o.endDate)) return [];
  if (date > localDate(now + rules.maxAdvanceDays * 86_400_000, timezone)) return [];

  const [y, m, d] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const earliest = now + rules.minNoticeMinutes * 60_000;
  const length = service.durationMinutes * 60_000;
  const before = service.bufferBeforeMinutes * 60_000;
  const after = service.bufferAfterMinutes * 60_000;

  const out: number[] = [];
  for (const h of a.hours) {
    if (h.weekday !== weekday) continue;
    for (let minute = h.startMinute; minute + service.durationMinutes <= h.endMinute; minute += rules.slotStepMinutes) {
      const at = new TZDate(y, m - 1, d, Math.floor(minute / 60), minute % 60, timezone);
      // A wall-clock time skipped by a clock change does not exist on that day.
      if (at.getHours() * 60 + at.getMinutes() !== minute) continue;
      const start = at.getTime();
      if (start < earliest) continue;
      let free = true;
      for (let t = start - before; t < start + length + after; t += UNIT) if (a.busy.has(t)) free = false;
      if (free) out.push(start);
    }
  }
  return out.sort((x, z) => x - z);
}
