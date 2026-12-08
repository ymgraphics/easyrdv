import { describe, expect, it } from "vitest";
import { bucketOf, previous, report, toCsv, type AnalyticsData, type Visit } from "@/lib/analytics";

// UTC: the hours below are clinic hours as well. (Casablanca itself is UTC+0 since September
// 2026, but the test machine's timezone data may still say +1.)
const TZ = "UTC";
const at = (s: string) => new Date(`${s}:00Z`);
const visit = (over: Partial<Visit> & { startAt: Date }): Visit => ({
  endAt: new Date(over.startAt.getTime() + 30 * 60_000),
  createdAt: new Date(over.startAt.getTime() - 3 * 86_400_000),
  status: "completed",
  source: "public_link",
  sourceTag: null,
  serviceId: "consult",
  practitionerId: "dr",
  patientId: "p1",
  priceMinor: 30000,
  patientConfirmedAt: null,
  cancelledAt: null,
  ...over,
});
const empty: AnalyticsData = { visits: [], firstVisit: new Map(), messages: [], replies: [], funnel: [], hours: [], timeOff: [] };

// One week, Monday 1 to Sunday 7 March 2027.
const week = { from: "2027-03-01", to: "2027-03-07" };
const visits: Visit[] = [
  visit({ startAt: at("2027-03-01T09:00"), patientId: "p1" }),
  visit({ startAt: at("2027-03-01T09:30"), patientId: "p2", status: "no_show", patientConfirmedAt: at("2027-02-28T10:00") }),
  visit({ startAt: at("2027-03-02T14:00"), patientId: "p1", status: "no_show" }),
  visit({ startAt: at("2027-03-02T15:00"), patientId: "p3", status: "cancelled_by_patient", cancelledAt: at("2027-03-02T08:00"), sourceTag: "instagram" }),
  visit({ startAt: at("2027-03-03T10:00"), patientId: "p3", status: "cancelled_by_clinic", cancelledAt: at("2027-02-25T08:00"), source: "staff" }),
  visit({ startAt: at("2027-03-03T11:00"), patientId: "p4", status: "rescheduled" }),
  visit({ startAt: at("2027-03-04T11:00"), patientId: "p4", status: "confirmed", serviceId: "follow", priceMinor: 20000, source: "walk_in", createdAt: at("2027-03-04T11:00") }),
  visit({ startAt: at("2027-03-10T09:00"), patientId: "p1" }), // next week: outside
];
const data: AnalyticsData = {
  ...empty,
  visits,
  firstVisit: new Map([
    ["p1", at("2027-01-05T09:00")],
    ["p2", at("2027-03-01T09:30")],
    ["p3", at("2027-03-02T15:00")],
    ["p4", at("2027-03-04T11:00")],
  ]),
  // Monday and Tuesday, 09:00 to 17:00: 4 morning hours and 4 afternoon hours each.
  hours: [1, 2].map((weekday) => ({ practitionerId: "dr", weekday, startMinute: 9 * 60, endMinute: 17 * 60 })),
};

describe("analytics", () => {
  const r = report(data, week, TZ);

  it("counts visits by their own day, a moved visit once", () => {
    expect(r.volume).toMatchObject({ booked: 6, completed: 1, cancelled: 2, missed: 2 });
    expect(r.volume.series.map((d) => d.booked)).toEqual([2, 2, 1, 1, 0, 0, 0]);
    expect(report(data, week, TZ, {}, "week").volume.series).toEqual([{ bucket: "2027-03-01", booked: 6, completed: 1, cancelled: 2, missed: 2 }]);
  });

  it("works out no-show, cancellation and reschedule rates", () => {
    expect(r.reliability.noShowRate).toBeCloseTo(2 / 3); // 2 missed, 1 attended
    expect(r.reliability.cancelledByPatientRate).toBeCloseTo(1 / 6);
    expect(r.reliability.cancelledByClinicRate).toBeCloseTo(1 / 6);
    expect(r.reliability.lateCancellations).toBe(1); // 7 hours before; the other was 6 days before
    expect(r.reliability.rescheduleRate).toBeCloseTo(1 / 7);
  });

  it("tells new patients from returning ones", () => {
    // Kept visits: p1 twice, p2, p4. p3 only cancelled.
    expect(r.patients).toMatchObject({ active: 3, new: 2, returning: 1 });
    expect(r.patients.repeatRate).toBeCloseTo(1 / 3);
  });

  it("maps demand, lead time and channels", () => {
    expect(r.demand.heatmap[1][9]).toBe(2); // Monday 09:00
    expect(r.demand.heatmap[2][14]).toBe(1);
    expect(r.demand.services).toEqual([{ id: "consult", visits: 5 }, { id: "follow", visits: 1 }]);
    expect(r.demand.leadDays).toBeCloseTo(3); // the walk-in is left out
    expect(r.channels.bySource).toEqual({ public_link: 4, staff: 1, walk_in: 1 });
    expect(r.channels.byTag).toEqual({ instagram: 1 });
  });

  it("measures capacity against opening hours and finds the emptiest half-day", () => {
    // 16 open hours; Monday morning 2 visits, Tuesday afternoon 1 no-show (still held). Cancelled ones free their time.
    expect(r.capacity).toMatchObject({ available: 960, booked: 90, unfilledMinutes: 870 });
    expect(r.capacity.byWeekday).toEqual([
      { weekday: 1, available: 480, booked: 60 },
      { weekday: 2, available: 480, booked: 30 },
    ]);
    expect(r.capacity.emptiest).toMatchObject({ weekday: 1, afternoon: true, empty: 1 });
  });

  it("filters by practitioner and service", () => {
    expect(report(data, week, TZ, { serviceId: "follow" }).volume.booked).toBe(1);
    expect(report(data, week, TZ, { practitionerId: "other" }).volume.booked).toBe(0);
    expect(report(data, week, TZ, { practitionerId: "other" }).capacity.available).toBe(0);
  });

  it("estimates revenue only when prices are set", () => {
    expect(r.revenueMinor).toBe(30000);
    expect(report({ ...data, visits: visits.map((v) => ({ ...v, priceMinor: null })) }, week, TZ).revenueMinor).toBeNull();
  });

  it("counts each funnel visitor once per step", () => {
    const funnel = [
      ...["a", "b", "c"].map((sessionHash) => ({ step: "page_view", sessionHash, createdAt: at("2027-03-01T10:00") })),
      { step: "page_view", sessionHash: "a", createdAt: at("2027-03-01T11:00") },
      { step: "service_chosen", sessionHash: "a", createdAt: at("2027-03-01T10:00") },
      { step: "booked", sessionHash: "a", createdAt: at("2027-03-01T10:00") },
      { step: "page_view", sessionHash: "z", createdAt: at("2027-02-01T10:00") },
    ];
    expect(report({ ...data, funnel }, week, TZ).funnel.map((s) => s.visitors)).toEqual([3, 1, 0, 0, 1]);
  });

  it("sums up WhatsApp messages and replies", () => {
    const m = (status: string, over = {}) => ({ templateKey: "appointment_reminder", status, sendingMode: "linked", errorCode: null, dueAt: at("2027-03-01T08:00"), serviceId: "consult", practitionerId: "dr", ...over });
    const w = report(
      { ...data, messages: [m("sent"), m("delivered"), m("read", { sendingMode: "tap_to_send" }), m("to_send", { errorCode: "send_failed" }), m("cancelled")], replies: [{ handledAs: "confirm", createdAt: at("2027-03-01T09:00") }] },
      week,
      TZ,
    ).whatsapp;
    expect(w).toMatchObject({ sent: 3, delivered: 2, read: 1, failed: 1, automatic: 2, tapToSend: 1, remindersSent: 3 });
    expect(w.confirmedByReply).toBeCloseTo(1 / 3);
    expect(w.noShowConfirmed).toEqual({ visits: 1, rate: 1 });
    expect(w.noShowUnconfirmed).toEqual({ visits: 2, rate: 0.5 });
  });

  it("compares with the period just before, and groups weeks from Monday", () => {
    expect(previous(week)).toEqual({ from: "2027-02-22", to: "2027-02-28" });
    expect(bucketOf("2027-03-07", "week")).toBe("2027-03-01");
    expect(bucketOf("2027-03-07", "month")).toBe("2027-03");
  });

  it("writes CSV that a spreadsheet opens safely", () => {
    expect(toCsv([["name", "n"], ['Dr "A", B', 2], ["=cmd()", null]])).toBe('name,n\r\n"Dr ""A"", B",2\r\n\'=cmd(),\r\n');
  });
});
