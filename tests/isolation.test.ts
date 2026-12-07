import { readdirSync, readFileSync } from "node:fs";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import { BookingError, clinicDb, type ClinicDb, type Db } from "@/server/db/scoped";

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
  return { scoped, practitionerId: doctor.id, serviceId, patientId };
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

let a: Clinic;
let b: Clinic;
beforeEach(async () => {
  const db = await freshDb();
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

describe("tenant isolation", () => {
  it("does not let a clinic read another clinic's patients or appointments", async () => {
    await book(b, "09:00");
    expect(await a.scoped.patients.list()).toHaveLength(1);
    expect((await a.scoped.patients.list())[0].name).toBe("Patient clinic-a");
    expect(await a.scoped.appointments.recent()).toHaveLength(0);
    expect(await a.scoped.appointments.between(at("00:00"), at("23:55"))).toHaveLength(0);
    expect(await b.scoped.appointments.recent()).toHaveLength(1);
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
