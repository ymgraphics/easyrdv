import { readdirSync, readFileSync } from "node:fs";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, it } from "vitest";
import { fill, unknownVariables } from "@/lib/messages";
import * as schema from "@/server/db/schema";
import { allow } from "@/server/db/limit";
import { BookingError, clinicDb, gatewayDb, type ClinicDb, type Db } from "@/server/db/scoped";

// The same SQL migrations that run on D1, applied to an in-memory SQLite database.
async function freshDb() {
  const client = createClient({ url: ":memory:" });
  await client.execute("PRAGMA foreign_keys = ON");
  for (const file of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) {
    for (const statement of readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")) await client.execute(statement);
  }
  return drizzle(client, { schema, casing: "snake_case" }) as unknown as Db;
}

async function makeClinic(db: Db, slug: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.organization).values({ id, name: slug, slug, createdAt: new Date() });
  await db.insert(schema.clinic).values({
    id,
    name: slug,
    slug,
    enabledLocales: ["fr"],
    branding: {},
    bookingRules: {
      slotStepMinutes: 30,
      minNoticeMinutes: 0,
      maxAdvanceDays: 60,
      maxPerDay: null,
      maxActivePerPatient: 2,
      autoConfirm: true,
      cancelCutoffMinutes: 0,
      rescheduleCutoffMinutes: 0,
    },
  });
  const [doctor] = await db.insert(schema.practitioner).values({ clinicId: id, displayName: `Dr ${slug}` }).returning();
  const scoped = clinicDb(db, id);
  const serviceId = await scoped.services.create({ name: { fr: "Consultation" }, durationMinutes: 30 });
  const patientId = await scoped.patients.create({ fullName: `Patient ${slug}`, phone: "+212600000001" });
  return { id, scoped, practitionerId: doctor.id, serviceId, patientId };
}

type Clinic = Awaited<ReturnType<typeof makeClinic>>;
const at = (hhmm: string) => new Date(`2027-03-01T${hhmm}:00Z`);
const book = (c: Clinic, time: string, on: ClinicDb = c.scoped) =>
  on.appointments.book({
    practitionerId: c.practitionerId,
    serviceId: c.serviceId,
    patientId: c.patientId,
    startAt: at(time),
    status: "confirmed",
    source: "staff",
    actor: { type: "system" },
  });

let db: Db;
let a: Clinic;
let b: Clinic;
beforeEach(async () => {
  db = await freshDb();
  a = await makeClinic(db, "clinic-a");
  b = await makeClinic(db, "clinic-b");
});

describe("patient list", () => {
  it("counts each patient's own completed visits and no-shows", async () => {
    const done = await book(a, "09:00");
    const missed = await book(a, "10:00");
    await a.scoped.appointments.setStatus(done, "completed", { type: "system" });
    await a.scoped.appointments.setStatus(missed, "no_show", { type: "system" });
    const [p] = await a.scoped.patients.list();
    expect(p).toMatchObject({ visits: 1, noShows: 1, lastVisitAt: at("09:00").getTime() });
    expect((await b.scoped.patients.list())[0]).toMatchObject({ visits: 0, noShows: 0, lastVisitAt: null });
  });
});

describe("public booking", () => {
  it("opens a manage link only inside its own clinic, and frees the time on cancel", async () => {
    const id = await a.scoped.appointments.book({
      practitionerId: a.practitionerId,
      serviceId: a.serviceId,
      patientId: a.patientId,
      startAt: new Date(Date.now() - (Date.now() % 1_800_000) + 86_400_000),
      status: "confirmed",
      source: "public_link",
      manageTokenHash: "hash-a",
      actor: { type: "patient" },
    });
    expect((await a.scoped.appointments.byManageToken("hash-a"))?.id).toBe(id);
    expect(await b.scoped.appointments.byManageToken("hash-a")).toBeUndefined();
    expect(await a.scoped.appointments.byManageToken("other")).toBeUndefined();

    const range = [new Date(), new Date(Date.now() + 2 * 86_400_000)] as const;
    expect((await a.scoped.availability(a.practitionerId, ...range)).busy.size).toBe(6);
    await a.scoped.appointments.setStatus(id, "cancelled_by_patient", { type: "patient" });
    expect((await a.scoped.availability(a.practitionerId, ...range)).busy.size).toBe(0);
  });

  it("does not open a manage link once the visit is over", async () => {
    const past = await a.scoped.appointments.book({
      practitionerId: a.practitionerId,
      serviceId: a.serviceId,
      patientId: a.patientId,
      startAt: new Date("2020-01-01T09:00:00Z"),
      status: "confirmed",
      source: "public_link",
      manageTokenHash: "old",
      actor: { type: "patient" },
    });
    expect(past).toBeTruthy();
    expect(await a.scoped.appointments.byManageToken("old")).toBeUndefined();
  });

  it("finds a returning patient by phone and keeps clinics apart", async () => {
    const first = await a.scoped.patients.byPhone({ fullName: "Sara", phone: "+212600000099", locale: "fr" });
    const again = await a.scoped.patients.byPhone({ fullName: "Someone Else", phone: "+212600000099", locale: "ar" });
    const other = await b.scoped.patients.byPhone({ fullName: "Sara", phone: "+212600000099", locale: "fr" });
    expect(again.id).toBe(first.id);
    expect(other.id).not.toBe(first.id);
    expect((await a.scoped.patients.list()).map((p) => p.name)).toContain("Sara");

    await b.scoped.patients.recordConsent(first.id, true, "wording");
    expect((await a.scoped.patients.list()).find((p) => p.id === first.id)?.whatsappConsent).toBeNull();
    await a.scoped.patients.recordConsent(first.id, true, "wording");
    expect((await a.scoped.patients.list()).find((p) => p.id === first.id)?.whatsappConsent).toBe(1);
  });

  it("counts only upcoming active visits for the per-patient limit", async () => {
    // Relative to today, so the test does not expire.
    const tomorrow = Date.now() - (Date.now() % 3_600_000) + 86_400_000;
    const visit = (startAt: number) =>
      a.scoped.appointments.book({ practitionerId: a.practitionerId, serviceId: a.serviceId, patientId: a.patientId, startAt: new Date(startAt), status: "confirmed", source: "staff", actor: { type: "system" } });
    const id = await visit(tomorrow);
    await visit(tomorrow + 3_600_000);
    await visit(tomorrow - 7 * 86_400_000); // last week: no longer upcoming
    expect(await a.scoped.patients.activeCount(a.patientId)).toBe(2);
    await a.scoped.appointments.setStatus(id, "cancelled_by_patient", { type: "patient" });
    expect(await a.scoped.patients.activeCount(a.patientId)).toBe(1);
    expect(await b.scoped.patients.activeCount(a.patientId)).toBe(0);
  });
});

describe("reschedule and holds", () => {
  const tokenBooking = (c: Clinic, time: string) =>
    c.scoped.appointments.book({ practitionerId: c.practitionerId, serviceId: c.serviceId, patientId: c.patientId, startAt: at(time), status: "confirmed", source: "public_link", manageTokenHash: "tok", actor: { type: "patient" } });

  it("moves a visit, frees the old time and keeps the manage link", async () => {
    const old = await tokenBooking(a, "09:00");
    const moved = await a.scoped.appointments.reschedule(old, at("11:00"), { type: "patient" });
    const statuses = Object.fromEntries((await a.scoped.statusesOf([old, moved])).map((r) => [r.id, r.status]));
    expect(statuses).toEqual({ [old]: "rescheduled", [moved]: "confirmed" });
    await book(a, "09:00"); // the old time is free again
    await expect(book(a, "11:00")).rejects.toMatchObject({ code: "slot_taken" });
  });

  it("can move a visit onto part of its own old time", async () => {
    const long = await a.scoped.services.create({ name: { fr: "Bilan" }, durationMinutes: 60 });
    const old = await a.scoped.appointments.book({ practitionerId: a.practitionerId, serviceId: long, patientId: a.patientId, startAt: at("09:00"), status: "confirmed", source: "staff", actor: { type: "system" } });
    await a.scoped.appointments.reschedule(old, at("09:30"), { type: "patient" });
    await book(a, "09:00");
    await expect(book(a, "10:00")).rejects.toMatchObject({ code: "slot_taken" });
  });

  it("changes nothing when the new time is taken", async () => {
    const old = await tokenBooking(a, "09:00");
    await book(a, "11:00");
    await expect(a.scoped.appointments.reschedule(old, at("11:00"), { type: "patient" })).rejects.toMatchObject({ code: "slot_taken" });
    expect(await a.scoped.statusesOf([old])).toEqual([{ id: old, status: "confirmed" }]);
    await expect(book(a, "09:00")).rejects.toMatchObject({ code: "slot_taken" });
  });

  it("does not let another clinic move a visit", async () => {
    const old = await tokenBooking(a, "09:00");
    await expect(b.scoped.appointments.reschedule(old, at("11:00"), { type: "patient" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("holds a time for one visitor only, until they book or it expires", async () => {
    const range = [at("00:00"), at("23:00")] as const;
    const hold = await a.scoped.holds.place(a.practitionerId, a.serviceId, at("09:00"));
    expect(hold).toBeTruthy();
    expect(await a.scoped.holds.place(a.practitionerId, a.serviceId, at("09:00"))).toBeUndefined();
    await expect(book(a, "09:00")).rejects.toMatchObject({ code: "slot_taken" });
    // Others see the time as busy; the holder still sees it free.
    expect((await a.scoped.availability(a.practitionerId, ...range)).busy.size).toBe(6);
    expect((await a.scoped.availability(a.practitionerId, ...range, { holdToken: hold })).busy.size).toBe(0);

    const id = await a.scoped.appointments.book({ practitionerId: a.practitionerId, serviceId: a.serviceId, patientId: a.patientId, startAt: at("09:00"), status: "confirmed", source: "public_link", holdToken: hold, actor: { type: "patient" } });
    expect(id).toBeTruthy();

    const stale = await a.scoped.holds.place(a.practitionerId, a.serviceId, at("14:00"), -1); // already expired
    expect(stale).toBeTruthy();
    expect((await a.scoped.availability(a.practitionerId, ...range, { appointmentId: id })).busy.size).toBe(0);
    await book(a, "14:00");
  });

  it("refuses a hold on another clinic's practitioner", async () => {
    await expect(b.scoped.holds.place(a.practitionerId, b.serviceId, at("09:00"))).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("rate limit", () => {
  it("allows a number of calls per window, per key", async () => {
    const calls = [];
    for (let i = 0; i < 4; i++) calls.push(await allow(db, "booking:x", 3, 1000, 5000 + i));
    expect(calls).toEqual([true, true, true, false]);
    expect(await allow(db, "booking:y", 3, 1000, 5004)).toBe(true);
    expect(await allow(db, "booking:x", 3, 1000, 6000)).toBe(true); // a new window
  });
});

describe("clinic setup", () => {
  it("lets a clinic edit and remove only its own services, and keeps one that has visits", async () => {
    expect(await b.scoped.services.update(a.serviceId, { name: { fr: "Vol" }, durationMinutes: 5 })).toBe(false);
    expect(await b.scoped.services.remove(a.serviceId)).toBe("not_found");
    expect(await a.scoped.services.update(a.serviceId, { name: { fr: "Suivi" }, durationMinutes: 20, priceMinor: null })).toBe(true);
    expect((await a.scoped.services.list())[0]).toMatchObject({ name: { fr: "Suivi" }, durationMinutes: 20 });

    await book(a, "09:00");
    expect(await a.scoped.services.remove(a.serviceId)).toBe("in_use");
    const spare = await a.scoped.services.create({ name: { fr: "Bilan" }, durationMinutes: 45 });
    expect(await a.scoped.services.remove(spare)).toBe("removed");
    expect(await a.scoped.services.list()).toHaveLength(1);
  });

  it("books a long visit and still refuses an overlap with its last minutes", async () => {
    const long = await a.scoped.services.create({ name: { fr: "Bilan" }, durationMinutes: 180 });
    const visit = (time: string, serviceId: string) =>
      a.scoped.appointments.book({ practitionerId: a.practitionerId, serviceId, patientId: a.patientId, startAt: at(time), status: "confirmed", source: "staff", actor: { type: "system" } });
    await visit("09:00", long);
    await expect(visit("11:30", a.serviceId)).rejects.toMatchObject({ code: "slot_taken" });
    await visit("12:00", a.serviceId);
  });

  it("replaces one practitioner's week and refuses another clinic's practitioner", async () => {
    const week = [{ weekday: 1, startMinute: 540, endMinute: 720 }, { weekday: 1, startMinute: 840, endMinute: 1020 }];
    expect(await b.scoped.hours.replace(a.practitionerId, week)).toBe(false);
    expect(await a.scoped.hours.replace(a.practitionerId, week)).toBe(true);
    expect(await a.scoped.hours.replace(a.practitionerId, [week[0]])).toBe(true);
    expect(await a.scoped.hours.list(a.practitionerId)).toEqual([week[0]]);
    expect(await b.scoped.hours.list(a.practitionerId)).toEqual([]);
    expect(await a.scoped.hours.replace(a.practitionerId, [])).toBe(true);
    expect(await a.scoped.hours.list(a.practitionerId)).toEqual([]);
  });

  it("keeps closures per clinic", async () => {
    await a.scoped.timeOff.add({ startDate: "2027-08-01", endDate: "2027-08-15", reason: "Congés" });
    const [closure] = await a.scoped.timeOff.list();
    expect(await b.scoped.timeOff.list()).toEqual([]);
    await b.scoped.timeOff.remove(closure.id);
    expect(await a.scoped.timeOff.list()).toHaveLength(1);
    expect((await a.scoped.availability(a.practitionerId, new Date(), new Date())).timeOff).toHaveLength(1);
    await a.scoped.timeOff.remove(closure.id);
    expect(await a.scoped.timeOff.list()).toEqual([]);
  });
});

describe("tenant isolation", () => {
  it("does not let a clinic read another clinic's patients or appointments", async () => {
    await book(b, "09:00");
    expect(await a.scoped.patients.list()).toHaveLength(1);
    expect((await a.scoped.patients.list())[0].name).toBe("Patient clinic-a");
    expect(await a.scoped.appointments.recent()).toHaveLength(0);
    expect(await a.scoped.appointments.between(at("00:00"), at("23:55"))).toHaveLength(0);
    expect(await b.scoped.appointments.recent()).toHaveLength(1);
  });

  it("opens one appointment and its history only inside its own clinic", async () => {
    const id = await book(b, "09:00");
    await b.scoped.appointments.setStatus(id, "checked_in", { type: "system" });
    expect((await b.scoped.appointments.byId(id))?.status).toBe("checked_in");
    expect((await b.scoped.appointments.events(id)).map((e) => e.toStatus)).toEqual(["confirmed", "checked_in"]);
    expect(await a.scoped.appointments.byId(id)).toBeUndefined();
    expect(await a.scoped.appointments.events(id)).toHaveLength(0);
  });

  it("does not let a clinic change another clinic's appointment", async () => {
    const id = await book(b, "09:00");
    expect(await a.scoped.appointments.setStatus(id, "cancelled_by_clinic", { type: "system" })).toBe(false);
    expect(await b.scoped.statusesOf([id])).toEqual([{ id, status: "confirmed" }]);
    expect(await a.scoped.statusesOf([id])).toEqual([]);
  });

  it("refuses to book with a patient, service or practitioner from another clinic", async () => {
    await expect(book({ ...a, patientId: b.patientId }, "09:00")).rejects.toThrow(BookingError);
    await expect(book({ ...a, serviceId: b.serviceId }, "09:00")).rejects.toThrow(BookingError);
    await expect(book({ ...a, practitionerId: b.practitionerId }, "09:00")).rejects.toThrow(BookingError);
    expect(await b.scoped.appointments.recent()).toHaveLength(0);
  });
});

describe("double booking", () => {
  it("rejects an overlapping visit and accepts the next slot", async () => {
    await book(a, "09:00");
    await expect(book(a, "09:00")).rejects.toMatchObject({ code: "slot_taken" });
    await expect(book(a, "09:15")).rejects.toMatchObject({ code: "slot_taken" });
    await book(a, "09:30");
    expect(await a.scoped.appointments.recent()).toHaveLength(2);
  });

  it("creates exactly one appointment from 50 simultaneous requests for one slot", async () => {
    const results = await Promise.allSettled(Array.from({ length: 50 }, () => book(a, "10:00")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await a.scoped.appointments.recent()).toHaveLength(1);
  });

  it("frees the slot when the visit is cancelled", async () => {
    const id = await book(a, "11:00");
    await a.scoped.appointments.setStatus(id, "cancelled_by_patient", { type: "patient" });
    await book(a, "11:00");
  });

  it("refuses a start time that is off the 5-minute grid", async () => {
    await expect(book(a, "09:03")).rejects.toMatchObject({ code: "not_on_grid" });
  });
});

describe("whatsapp outbox", () => {
  const farFuture = new Date("2028-01-01T00:00:00Z");
  const keys = async (c: Clinic, now = farFuture) => (await c.scoped.notifications.due(now)).map((m) => m.templateKey);

  it("queues nothing for a patient who did not agree, or who withdrew", async () => {
    const id = await book(a, "09:00");
    await a.scoped.notifications.booked(id);
    expect(await keys(a)).toEqual([]);
    await a.scoped.patients.recordConsent(a.patientId, true, "yes");
    await a.scoped.patients.recordConsent(a.patientId, false, "no");
    await a.scoped.notifications.booked(id);
    expect(await keys(a)).toEqual([]);
  });

  it("queues the confirmation now and the reminder 24 hours before, once", async () => {
    await a.scoped.patients.recordConsent(a.patientId, true, "yes");
    const id = await book(a, "09:00");
    await a.scoped.notifications.booked(id);
    await a.scoped.notifications.booked(id); // a repeat changes nothing
    expect(await keys(a, new Date())).toEqual(["appointment_confirmed"]);
    expect(await keys(a, new Date(at("09:00").getTime() - 86_400_000 - 1))).toEqual(["appointment_confirmed"]);
    expect(await keys(a, new Date(at("09:00").getTime() - 86_400_000))).toEqual(["appointment_confirmed", "appointment_reminder"]);
  });

  it("skips the reminder when the visit is less than a day away", async () => {
    await a.scoped.patients.recordConsent(a.patientId, true, "yes");
    const id = await book(a, "09:00");
    await a.scoped.notifications.booked(id, at("09:00").getTime() - 3_600_000);
    expect(await keys(a)).toEqual(["appointment_confirmed"]);
  });

  it("moves the reminder with the visit and drops what was waiting for the old time", async () => {
    await a.scoped.patients.recordConsent(a.patientId, true, "yes");
    const oldId = await book(a, "09:00");
    await a.scoped.notifications.booked(oldId);
    const newId = await a.scoped.appointments.reschedule(oldId, at("11:00"), { type: "patient" });
    await a.scoped.notifications.rescheduled(oldId, newId);
    const due = await a.scoped.notifications.due(farFuture);
    expect(due.map((m) => [m.templateKey, m.startAt.toISOString()])).toEqual([
      ["appointment_rescheduled", at("11:00").toISOString()],
      ["appointment_reminder", at("11:00").toISOString()],
    ]);
  });

  it("replaces waiting messages with one cancellation notice", async () => {
    await a.scoped.patients.recordConsent(a.patientId, true, "yes");
    const id = await book(a, "09:00");
    await a.scoped.notifications.booked(id);
    await a.scoped.appointments.setStatus(id, "cancelled_by_clinic", { type: "system" });
    await a.scoped.notifications.cancelled(id);
    expect(await keys(a)).toEqual(["appointment_cancelled"]);
  });

  it("lets only the message's own clinic see it or mark it sent", async () => {
    await a.scoped.patients.recordConsent(a.patientId, true, "yes");
    const id = await book(a, "09:00");
    await a.scoped.notifications.booked(id);
    const [message] = await a.scoped.notifications.due();
    expect(await keys(b)).toEqual([]);
    expect(await b.scoped.notifications.enqueue(id, "appointment_cancelled")).toBe(false);
    expect(await b.scoped.notifications.settle(message.id, "sent")).toBe(false);
    expect(await a.scoped.notifications.settle(message.id, "sent")).toBe(true);
    expect(await a.scoped.notifications.settle(message.id, "sent")).toBe(false); // already sent
    expect(await keys(a, new Date())).toEqual([]);
  });
});

describe("whatsapp gateway", () => {
  const now = new Date("2027-02-20T10:00:00Z"); // late morning in Casablanca
  const connect = async (c: Clinic) => {
    await c.scoped.whatsapp.requestLink("owner", now);
    await gatewayDb(db).report([{ clinicId: c.id, status: "connected", number: "+212600000009" }], now);
  };
  const queued = async (c: Clinic, time = "09:00") => {
    await c.scoped.patients.recordConsent(c.patientId, true, "yes");
    const id = await book(c, time);
    await c.scoped.notifications.booked(id, now.getTime());
    return id;
  };
  const statusOf = async (id: string) => (await db.select().from(schema.notificationMessage).where(eq(schema.notificationMessage.id, id)))[0];

  it("keeps a link only after the owner asked, and drops a code nobody scanned", async () => {
    const gateway = gatewayDb(db);
    await gateway.report([{ clinicId: a.id, status: "connected", number: "+212600000009" }], now); // nobody asked
    expect(await gateway.wanted(now)).toEqual([]);
    expect(await a.scoped.whatsapp.session()).toBeUndefined();

    await a.scoped.whatsapp.requestLink("owner", now);
    await gateway.report([{ clinicId: a.id, status: "linking", qr: "code-1" }], now);
    expect(await a.scoped.whatsapp.session()).toMatchObject({ connectionStatus: "linking", linkQr: "code-1", sendingMode: "tap_to_send" });
    expect(await b.scoped.whatsapp.session()).toBeUndefined();
    expect(await gateway.wanted(new Date(now.getTime() + 9 * 60_000))).toEqual([a.id]);
    expect(await gateway.wanted(new Date(now.getTime() + 11 * 60_000))).toEqual([]);
    expect((await a.scoped.whatsapp.session())?.connectionStatus).toBe("unlinked");
  });

  it("hands out one message at a time, only for a connected clinic, and counts what was sent", async () => {
    const gateway = gatewayDb(db);
    await queued(a);
    await queued(b);
    await connect(a);
    expect(await gateway.claim([a.id, b.id], now)).toHaveLength(1); // b never linked a number
    const [message] = await db.select().from(schema.notificationMessage).where(eq(schema.notificationMessage.status, "sending"));
    expect(message).toMatchObject({ clinicId: a.id, templateKey: "appointment_confirmed" });
    expect(await a.scoped.notifications.settle(message.id, "sent")).toBe(false); // staff cannot send it twice by hand
    expect(await gateway.claim([a.id], new Date("2027-03-01T08:00:00Z"))).toEqual([]); // the reminder waits its turn

    await gateway.settle({ id: message.id, clinicId: b.id, ok: true }, now); // wrong clinic: ignored
    expect((await statusOf(message.id)).status).toBe("sending");
    await gateway.settle({ id: message.id, clinicId: a.id, ok: true, gatewayMessageId: "wa-1" }, now);
    expect(await statusOf(message.id)).toMatchObject({ status: "sent", sendingMode: "linked", gatewayMessageId: "wa-1" });
    expect(await a.scoped.whatsapp.session()).toMatchObject({ sentToday: 1, sentTodayDate: "2027-02-20" });
    expect((await gateway.claim([a.id], new Date("2027-02-28T10:00:00Z"))).map((m) => m.templateKey)).toEqual(["appointment_reminder"]);
  });

  it("holds reminders at night and stops at the daily limit", async () => {
    const gateway = gatewayDb(db);
    await queued(a, "23:30"); // reminder due the night before
    await connect(a);
    const [first] = await gateway.claim([a.id], now);
    await gateway.settle({ id: first.id, clinicId: a.id, ok: true }, now);
    expect(await gateway.claim([a.id], new Date("2027-02-28T23:40:00Z"))).toEqual([]);
    await db.update(schema.whatsappSession).set({ dailyLimit: 1, sentToday: 1, sentTodayDate: "2027-03-01" });
    expect(await gateway.claim([a.id], new Date("2027-03-01T09:00:00Z"))).toEqual([]);
    await db.update(schema.whatsappSession).set({ dailyLimit: 2 });
    expect(await gateway.claim([a.id], new Date("2027-03-01T09:05:00Z"))).toHaveLength(1);
  });

  it("returns a failed message to the To send screen and never sends after consent is withdrawn", async () => {
    const gateway = gatewayDb(db);
    await queued(a);
    await connect(a);
    const [first] = await gateway.claim([a.id], now);
    await gateway.settle({ id: first.id, clinicId: a.id, ok: false, error: "send_failed" }, now);
    expect(await a.scoped.notifications.due(now)).toEqual([]); // an automatic retry comes first
    const later = new Date(now.getTime() + 6 * 60_000);
    expect((await a.scoped.notifications.due(later))[0]).toMatchObject({ id: first.id, errorCode: "send_failed" });

    const [again] = await gateway.claim([a.id], later);
    await gateway.settle({ id: again.id, clinicId: a.id, ok: false, error: "not_on_whatsapp" }, later);
    expect(await gateway.claim([a.id], new Date(later.getTime() + 3_600_000))).toEqual([]); // for a person now
    expect((await a.scoped.notifications.due(later))[0]).toMatchObject({ errorCode: "not_on_whatsapp" });

    await gateway.release();
    await a.scoped.patients.recordConsent(a.patientId, false, "no");
    expect(await gateway.claim([a.id], new Date("2027-02-28T10:00:00Z"))).toEqual([]);
    expect(await a.scoped.notifications.due(new Date("2027-02-28T10:00:00Z"))).toHaveLength(1); // only the failed one is left
  });

  it("goes back to tap to send when the link ends, and names only that clinic's owner", async () => {
    const gateway = gatewayDb(db);
    await db.insert(schema.user).values({ id: "u1", name: "Owner", email: "owner@a.test", emailVerified: true, createdAt: now, updatedAt: now });
    await db.insert(schema.member).values({ id: "m1", organizationId: a.id, userId: "u1", role: "owner", createdAt: now });
    await connect(a);
    await connect(b);
    await queued(a);
    expect(await gateway.claim([a.id], now)).toHaveLength(1);
    await gateway.release(); // the gateway restarted
    expect(await a.scoped.notifications.due(now)).toHaveLength(1);

    expect(await gateway.report([{ clinicId: a.id, status: "banned" }], now)).toEqual([a.id]);
    expect(await gateway.report([{ clinicId: a.id, status: "banned" }], now)).toEqual([]); // one alert, not one per round
    expect(await a.scoped.whatsapp.session()).toMatchObject({ connectionStatus: "banned", sendingMode: "tap_to_send" });
    expect((await b.scoped.whatsapp.session())?.connectionStatus).toBe("connected");
    expect(await gateway.claim([a.id], now)).toEqual([]);
    expect(await gateway.ownerEmails(a.id)).toEqual(["owner@a.test"]);
    expect(await gateway.ownerEmails(b.id)).toEqual([]);
  });
});

describe("whatsapp replies", () => {
  const now = new Date("2027-02-20T10:00:00Z");
  const phone = "+212600000001"; // the patient of both test clinics has this number
  const reply = (c: Clinic, text: string, id = crypto.randomUUID(), from = phone) => gatewayDb(db).inbound({ clinicId: c.id, id, phone: from, text }, now);
  const visit = async (c: Clinic) => {
    await c.scoped.patients.recordConsent(c.patientId, true, "yes");
    const id = await book(c, "09:00");
    await c.scoped.notifications.booked(id, now.getTime());
    return id;
  };
  const stored = () => db.select().from(schema.inboundMessage);

  it("stops every message after a stop word, in that clinic only, and keeps no text", async () => {
    await visit(a);
    await visit(b);
    await reply(a, " Arrêt. ");
    expect(await a.scoped.notifications.due(new Date("2028-01-01T00:00:00Z"))).toEqual([]);
    expect(await b.scoped.notifications.due(new Date("2028-01-01T00:00:00Z"))).toHaveLength(2);
    const again = await book(a, "11:00");
    expect(await a.scoped.notifications.enqueue(again, "appointment_confirmed")).toBe(false);
    expect(await stored()).toMatchObject([{ handledAs: "opt_out", body: null, clinicId: a.id }]);
  });

  it("confirms the next visit on 1 and cancels it on 2, once", async () => {
    const id = await visit(a);
    await reply(a, "1");
    expect((await a.scoped.appointments.byId(id))?.patientConfirmedAt).toEqual(now);
    expect((await a.scoped.appointments.byId(id))?.status).toBe("confirmed");

    await reply(a, "2", "wa-2");
    await reply(a, "2", "wa-2"); // delivered twice
    expect((await a.scoped.appointments.byId(id))?.status).toBe("cancelled_by_patient");
    expect((await a.scoped.appointments.events(id)).filter((e) => e.toStatus === "cancelled_by_patient")).toHaveLength(1);
    expect((await a.scoped.notifications.due(now)).map((m) => m.templateKey)).toEqual(["appointment_cancelled"]);
    await book(a, "09:00"); // the time is free again
    expect(await a.scoped.inbox.list()).toEqual([]);
  });

  it("leaves a late cancellation and any other text to a person", async () => {
    const id = await visit(a);
    await db.update(schema.clinic).set({ bookingRules: { ...(await db.select().from(schema.clinic).where(eq(schema.clinic.id, a.id)))[0].bookingRules, cancelCutoffMinutes: 60 * 24 * 30 } }).where(eq(schema.clinic.id, a.id));
    await reply(a, "2");
    await reply(a, "Can I come 10 minutes late?");
    await reply(b, "1"); // no visit in clinic b
    expect((await a.scoped.appointments.byId(id))?.status).toBe("confirmed");
    const inbox = await a.scoped.inbox.list();
    expect(inbox.map((m) => m.body).sort()).toEqual(["2", "Can I come 10 minutes late?"]);
    expect((await b.scoped.inbox.list()).map((m) => m.body)).toEqual(["1"]);

    expect(await b.scoped.inbox.resolve(inbox[0].id)).toBe(false); // another clinic's reply
    expect(await a.scoped.inbox.resolve(inbox[0].id)).toBe(true);
    expect(await a.scoped.inbox.list()).toHaveLength(1);
  });

  it("stores nothing from a number that is not a patient of the clinic", async () => {
    await visit(a);
    await reply(a, "stop", undefined, "+212699999999");
    await reply(a, "hello", undefined, "+212699999999");
    expect(await stored()).toEqual([]);
    expect(await a.scoped.notifications.due(now)).toHaveLength(1);
  });
});

describe("message texts", () => {
  it("keeps each clinic's own wording apart, and gives it back to the default", async () => {
    await a.scoped.templates.save("appointment_reminder", "fr", "Rappel pour {name}");
    await a.scoped.templates.save("appointment_reminder", "fr", "Rappel : {name}, le {date}"); // saved again: replaced
    expect(await a.scoped.templates.list()).toEqual([{ key: "appointment_reminder", locale: "fr", body: "Rappel : {name}, le {date}" }]);
    expect(await b.scoped.templates.list()).toEqual([]);
    expect(await gatewayDb(db).templates([b.id])).toEqual([]);
    expect(await gatewayDb(db).templates([a.id, b.id])).toHaveLength(1);

    await b.scoped.templates.reset("appointment_reminder", "fr"); // not its text
    expect(await a.scoped.templates.list()).toHaveLength(1);
    await a.scoped.templates.reset("appointment_reminder", "fr");
    expect(await a.scoped.templates.list()).toEqual([]);
  });

  it("fills the known words and points at the unknown ones", () => {
    const values = { name: "Salma", clinic: "Cabinet", practitioner: "Dr Amina", date: "lundi 1 mars", time: "09:00", link: "https://x.test/l", address: "" };
    expect(fill("Bonjour {name}, le {date} à {time}. {nom}", values)).toBe("Bonjour Salma, le lundi 1 mars à 09:00. {nom}");
    expect(unknownVariables("{name} {nom} {} {date}")).toEqual(["nom", ""]);
    expect(unknownVariables("Bonjour {name}")).toEqual([]);
  });
});

describe("message switches, receipts and links", () => {
  const now = new Date("2027-02-20T10:00:00Z");
  const later = new Date("2028-01-01T10:00:00Z"); // after every test visit, outside quiet hours
  const keys = async (c: Clinic) => (await c.scoped.notifications.due(later)).map((m) => m.templateKey);
  const agree = (c: Clinic) => c.scoped.patients.recordConsent(c.patientId, true, "yes");
  const messages = () => db.select().from(schema.notificationMessage);
  const sendFirst = async (c: Clinic) => {
    await c.scoped.whatsapp.requestLink("owner", now);
    await gatewayDb(db).report([{ clinicId: c.id, status: "connected", number: "+212600000009" }], now);
    const [m] = await gatewayDb(db).claim([c.id], now);
    await gatewayDb(db).settle({ id: m.id, clinicId: c.id, ok: true, gatewayMessageId: "wa-1" }, now);
    return m.id;
  };

  it("sends the two-hour reminder only when the clinic turned it on, and nothing that was turned off", async () => {
    await agree(a);
    await agree(b);
    await a.scoped.notifications.booked(await book(a, "09:00"), now.getTime());
    expect(await keys(a)).not.toContain("appointment_reminder_soon");

    await a.scoped.notifications.setSwitch("appointment_reminder_soon", true);
    await a.scoped.notifications.setSwitch("appointment_confirmed", false);
    await a.scoped.notifications.booked(await book(a, "11:00"), now.getTime());
    await b.scoped.notifications.booked(await book(b, "11:00"), now.getTime());
    expect((await keys(a)).sort()).toEqual(["appointment_confirmed", "appointment_reminder", "appointment_reminder", "appointment_reminder_soon"]);
    expect((await keys(b)).sort()).toEqual(["appointment_confirmed", "appointment_reminder"]); // its own settings
  });

  it("marks a message delivered then read, never backwards, and only in its own clinic", async () => {
    await agree(a);
    const visit = await book(a, "09:00");
    await a.scoped.notifications.booked(visit, now.getTime());
    const id = await sendFirst(a);
    const status = async () => (await messages()).find((m) => m.id === id)!;
    const gateway = gatewayDb(db);

    await gateway.receipt({ clinicId: b.id, id: "wa-1", status: "read" }, now);
    expect((await status()).status).toBe("sent");
    await gateway.receipt({ clinicId: a.id, id: "wa-1", status: "read" }, now);
    await gateway.receipt({ clinicId: a.id, id: "wa-1", status: "delivered" }, later);
    expect(await status()).toMatchObject({ status: "read", readAt: now, deliveredAt: now });

    expect((await a.scoped.notifications.forAppointment(visit)).map((m) => m.status)).toEqual(["read", "to_send"]);
    expect(await b.scoped.notifications.forAppointment(visit)).toEqual([]);
  });

  it("drops a reminder that waited past the visit", async () => {
    await agree(a);
    await a.scoped.notifications.booked(await book(a, "09:00"), now.getTime());
    await sendFirst(a); // the confirmation
    expect(await gatewayDb(db).claim([a.id], later)).toEqual([]);
    expect((await messages()).map((m) => m.status).sort()).toEqual(["cancelled", "sent"]);
  });

  it("ignores the opening message a patient sends from the booking page", async () => {
    await gatewayDb(db).inbound({ clinicId: a.id, id: "wa-in", phone: "+212600000001", text: "Bonjour, j'ai pris rendez-vous. (RDV-0A1B2C)" }, now);
    expect(await db.select().from(schema.inboundMessage)).toEqual([]);
  });

  it("keeps what the manage link is built from when a visit moves", async () => {
    const old = await a.scoped.appointments.book({ practitionerId: a.practitionerId, serviceId: a.serviceId, patientId: a.patientId, startAt: at("09:00"), status: "confirmed", source: "public_link", manageTokenHash: "hash", manageNonce: "nonce", actor: { type: "patient" } });
    const moved = await a.scoped.appointments.reschedule(old, at("11:00"), { type: "patient" });
    const rows = await db.select().from(schema.appointment);
    expect(rows.find((r) => r.id === moved)).toMatchObject({ manageNonce: "nonce", manageTokenHash: "hash" });
    expect(rows.find((r) => r.id === old)).toMatchObject({ manageNonce: null, manageTokenHash: null });
  });
});

describe("clinic data export and deletion", () => {
  it("exports only the clinic's own rows, without manage-link secrets", async () => {
    const id = await a.scoped.appointments.book({
      practitionerId: a.practitionerId, serviceId: a.serviceId, patientId: a.patientId, startAt: at("09:00"),
      status: "confirmed", source: "staff", actor: { type: "system" }, manageNonce: "nonce", manageTokenHash: "hash",
    });
    await book(b, "09:00");
    const data = await a.scoped.settings.exportAll();
    expect(data.clinic?.id).toBe(a.id);
    expect(data.patients.map((p) => p.fullName)).toEqual(["Patient clinic-a"]);
    expect(data.appointments.map((x) => x.id)).toEqual([id]);
    expect(JSON.stringify(data)).not.toMatch(/"hash"|"nonce"|manageTokenHash|privateNoteEnc/);
  });

  it("deleting a clinic removes all its data and leaves the other clinic whole", async () => {
    await book(a, "09:00");
    await book(b, "09:00");
    await db.delete(schema.organization).where(eq(schema.organization.id, a.id));
    for (const table of [schema.clinic, schema.patient, schema.appointment, schema.appointmentSlot, schema.service, schema.practitioner] as const) {
      const rows: { clinicId?: string; id?: string }[] = await db.select().from(table);
      expect(rows.some((r) => (r.clinicId ?? r.id) === a.id)).toBe(false);
      expect(rows.some((r) => (r.clinicId ?? r.id) === b.id)).toBe(true);
    }
  });
});
