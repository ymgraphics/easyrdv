import { describe, expect, it } from "vitest";
import { addDaysTo, daySlots, localDate, type Availability } from "@/lib/slots";

const TZ = "Europe/Paris";
const service = { durationMinutes: 30, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 };
const rules = { slotStepMinutes: 30, minNoticeMinutes: 0, maxAdvanceDays: 60 };
// Monday 1 March 2027: Paris is UTC+1.
const DAY = "2027-03-01";
const now = Date.UTC(2027, 1, 28, 12);
const hours = (startMinute: number, endMinute: number, weekday = 1) => ({ weekday, startMinute, endMinute });
const open = (over: Partial<Availability> = {}): Availability => ({ hours: [hours(9 * 60, 11 * 60)], timeOff: [], busy: new Set(), ...over });
const utc = (h: number, min = 0, day = 1) => Date.UTC(2027, 2, day, h, min);
const times = (slots: number[]) => slots.map((s) => new Date(s).toISOString().slice(11, 16));

describe("daySlots", () => {
  it("lists the working hours in the clinic's timezone", () => {
    expect(times(daySlots(DAY, TZ, open(), service, rules, now))).toEqual(["08:00", "08:30", "09:00", "09:30"]);
  });

  it("offers nothing on a weekday without hours", () => {
    expect(daySlots("2027-03-02", TZ, open(), service, rules, now)).toEqual([]);
  });

  it("leaves the gap between two rows of hours as a break", () => {
    const a = open({ hours: [hours(9 * 60, 10 * 60), hours(14 * 60, 15 * 60)] });
    expect(times(daySlots(DAY, TZ, a, service, rules, now))).toEqual(["08:00", "08:30", "13:00", "13:30"]);
  });

  it("does not start a visit that would end after closing", () => {
    const long = { ...service, durationMinutes: 45 };
    expect(times(daySlots(DAY, TZ, open(), long, rules, now))).toEqual(["08:00", "08:30", "09:00"]);
  });

  it("skips taken times", () => {
    const a = open({ busy: new Set([utc(8, 30), utc(8, 35), utc(8, 40), utc(8, 45), utc(8, 50), utc(8, 55)]) });
    expect(times(daySlots(DAY, TZ, a, service, rules, now))).toEqual(["08:00", "09:00", "09:30"]);
  });

  it("keeps the buffers clear of other visits", () => {
    const buffered = { durationMinutes: 30, bufferBeforeMinutes: 10, bufferAfterMinutes: 10 };
    // 09:00 UTC is taken: 08:30 would run its buffer into it, 09:30 would start its buffer inside it.
    const a = open({ busy: new Set([utc(9, 0), utc(9, 25)]) });
    expect(times(daySlots(DAY, TZ, a, buffered, rules, now))).toEqual(["08:00"]);
  });

  it("is closed during time off, including the first and last day", () => {
    const a = open({ timeOff: [{ startDate: "2027-02-27", endDate: DAY }] });
    expect(daySlots(DAY, TZ, a, service, rules, now)).toEqual([]);
    expect(daySlots("2027-03-08", TZ, a, service, rules, now)).toHaveLength(4);
  });

  it("applies the minimum notice", () => {
    const soon = utc(8, 15) - 0;
    expect(times(daySlots(DAY, TZ, open(), service, { ...rules, minNoticeMinutes: 60 }, soon))).toEqual(["09:30"]);
  });

  it("stops at the maximum advance", () => {
    const short = { ...rules, maxAdvanceDays: 7 };
    expect(daySlots("2027-03-01", TZ, open(), service, short, now)).toHaveLength(4);
    expect(daySlots("2027-03-08", TZ, open(), service, short, now)).toEqual([]);
  });

  it("drops the hour that a clock change skips", () => {
    // Sunday 28 March 2027 in Paris: 02:00 jumps to 03:00.
    const a = open({ hours: [hours(60, 4 * 60, 0)] });
    expect(times(daySlots("2027-03-28", TZ, a, service, rules, now))).toEqual(["00:00", "00:30", "01:00", "01:30"]);
  });

  it("keeps wall-clock hours after the clock change", () => {
    // Monday 29 March 2027: Paris is now UTC+2, so 09:00 local is 07:00 UTC.
    expect(times(daySlots("2027-03-29", TZ, open(), service, rules, now))[0]).toBe("07:00");
  });
});

describe("dates", () => {
  it("reads the calendar date in the clinic's timezone", () => {
    expect(localDate(Date.UTC(2027, 2, 1, 23, 30), TZ)).toBe("2027-03-02");
    expect(localDate(Date.UTC(2027, 2, 1, 23, 30), "America/New_York")).toBe("2027-03-01");
  });

  it("adds days across a month end", () => {
    expect(addDaysTo("2027-02-27", 3)).toBe("2027-03-02");
  });
});
