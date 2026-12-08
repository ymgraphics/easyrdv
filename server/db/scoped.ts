// The one data-access layer for clinic-owned rows. Every query here filters by clinic_id, and
// every write checks that the ids it is given belong to the same clinic. D1 has no row-level
// security, so this file plus tests/isolation.test.ts is what keeps clinics apart.
import { and, count, desc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema";
import { ACTIVE_STATUSES, appointment, appointmentEvent, appointmentSlot, patient, practitioner, service, timeOff, weeklyHours, whatsappConsent } from "./schema";

export type Db = DrizzleD1Database<typeof schema>;
export type AppointmentStatus = (typeof schema.APPOINTMENT_STATUSES)[number];
export type AppointmentSource = (typeof schema.APPOINTMENT_SOURCES)[number];
type Actor = { type: "user"; userId: string } | { type: "patient" } | { type: "system" };

type ServiceInput = {
  name: Partial<Record<"fr" | "ar" | "en", string>>;
  durationMinutes: number;
  priceMinor?: number | null;
  bufferAfterMinutes?: number;
  bookableOnline?: boolean;
};

const UNIT = 5 * 60_000;
const self = sql`${patient}.${sql.identifier("id")}`;
const isActive = (s: AppointmentStatus) => (ACTIVE_STATUSES as readonly string[]).includes(s);

export class BookingError extends Error {
  constructor(public code: "slot_taken" | "not_found" | "not_on_grid") {
    super(code);
  }
}

export function clinicDb(db: Db, clinicId: string) {
  const appointmentRows = () =>
    db
      .select({
        id: appointment.id,
        startAt: appointment.startAt,
        status: appointment.status,
        source: appointment.source,
        firstVisit: appointment.firstVisit,
        patient: patient.fullName,
        phone: patient.phone,
        service: service.name,
        practitioner: practitioner.displayName,
      })
      .from(appointment)
      .innerJoin(patient, eq(patient.id, appointment.patientId))
      .innerJoin(service, eq(service.id, appointment.serviceId))
      .innerJoin(practitioner, eq(practitioner.id, appointment.practitionerId));

  return {
    appointments: {
      between: (from: Date, to: Date) =>
        appointmentRows()
          .where(and(eq(appointment.clinicId, clinicId), gte(appointment.startAt, from), lt(appointment.startAt, to)))
          .orderBy(appointment.startAt),

      // shortcut: newest 200 only, add paging when the appointments screen gets filters
      recent: () => appointmentRows().where(eq(appointment.clinicId, clinicId)).orderBy(desc(appointment.startAt)).limit(200),

      /** Books a visit. The slot rows and the appointment are written in one atomic batch. */
      async book(input: {
        practitionerId: string;
        serviceId: string;
        patientId: string;
        startAt: Date;
        status: "pending" | "confirmed";
        source: AppointmentSource;
        firstVisit?: boolean;
        /** SHA-256 of the manage-link token. The link stops working when the visit ends. */
        manageTokenHash?: string;
        actor: Actor;
      }) {
        const [[doc], [svc], [pat]] = await Promise.all([
          db.select({ id: practitioner.id }).from(practitioner).where(and(eq(practitioner.id, input.practitionerId), eq(practitioner.clinicId, clinicId))),
          db.select().from(service).where(and(eq(service.id, input.serviceId), eq(service.clinicId, clinicId))),
          db.select({ id: patient.id }).from(patient).where(and(eq(patient.id, input.patientId), eq(patient.clinicId, clinicId))),
        ]);
        if (!doc || !svc || !pat) throw new BookingError("not_found");

        const start = input.startAt.getTime();
        const end = start + svc.durationMinutes * 60_000;
        const from = start - svc.bufferBeforeMinutes * 60_000;
        const to = end + svc.bufferAfterMinutes * 60_000;
        if (from % UNIT !== 0 || to % UNIT !== 0) throw new BookingError("not_on_grid");

        const id = crypto.randomUUID();
        const slots: (typeof appointmentSlot.$inferInsert)[] = [];
        for (let t = from; t < to; t += UNIT) slots.push({ practitionerId: doc.id, slotStart: new Date(t), clinicId, appointmentId: id });

        try {
          await db.batch([
            // Expired holds on these units no longer block anyone.
            db.delete(appointmentSlot).where(and(eq(appointmentSlot.practitionerId, doc.id), lt(appointmentSlot.holdExpiresAt, new Date()))),
            db.insert(appointment).values({
              id,
              clinicId,
              practitionerId: doc.id,
              serviceId: svc.id,
              patientId: pat.id,
              startAt: new Date(start),
              endAt: new Date(end),
              status: input.status,
              source: input.source,
              firstVisit: input.firstVisit,
              priceMinorSnapshot: svc.priceMinor,
              manageTokenHash: input.manageTokenHash,
              manageTokenExpiresAt: input.manageTokenHash ? new Date(end) : null,
            }),
            // The primary key (practitioner, slot start) rejects any overlap and rolls the batch back.
            // D1 allows 100 bound values per statement, so a long visit is written 12 units at a time.
            ...Array.from({ length: Math.ceil(slots.length / 12) }, (_, i) => db.insert(appointmentSlot).values(slots.slice(i * 12, i * 12 + 12))),
            db.insert(appointmentEvent).values({
              clinicId,
              appointmentId: id,
              toStatus: input.status,
              actorType: input.actor.type,
              actorUserId: input.actor.type === "user" ? input.actor.userId : null,
            }),
          ]);
        } catch (e) {
          const text = `${e} ${(e as { cause?: unknown }).cause ?? ""}`;
          if (/UNIQUE|PRIMARY KEY/i.test(text)) throw new BookingError("slot_taken");
          throw e;
        }
        return id;
      },

      /** The one appointment a manage link opens, or nothing once the link has expired. */
      async byManageToken(hash: string) {
        const [row] = await db
          .select({
            id: appointment.id,
            startAt: appointment.startAt,
            status: appointment.status,
            service: service.name,
            practitioner: practitioner.displayName,
          })
          .from(appointment)
          .innerJoin(service, eq(service.id, appointment.serviceId))
          .innerJoin(practitioner, eq(practitioner.id, appointment.practitionerId))
          .where(and(eq(appointment.clinicId, clinicId), eq(appointment.manageTokenHash, hash), gt(appointment.manageTokenExpiresAt, new Date())));
        return row;
      },

      /** Returns false when the appointment is not in this clinic. Frees the slot when the visit stops being active. */
      async setStatus(id: string, to: AppointmentStatus, actor: Actor) {
        const mine = and(eq(appointment.id, id), eq(appointment.clinicId, clinicId));
        const [current] = await db.select({ status: appointment.status }).from(appointment).where(mine);
        if (!current) return false;
        const update = db.update(appointment).set({ status: to }).where(mine);
        const event = db.insert(appointmentEvent).values({
          clinicId,
          appointmentId: id,
          fromStatus: current.status,
          toStatus: to,
          actorType: actor.type,
          actorUserId: actor.type === "user" ? actor.userId : null,
        });
        const free = db.delete(appointmentSlot).where(and(eq(appointmentSlot.appointmentId, id), eq(appointmentSlot.clinicId, clinicId)));
        await (isActive(to) ? db.batch([update, event]) : db.batch([update, event, free]));
        return true;
      },
    },

    // A bare column inside a subquery resolves to the subquery's own table, so the outer row is named in full.
    patients: {
      list: () =>
        db
          .select({
            id: patient.id,
            name: patient.fullName,
            phone: patient.phone,
            visits: sql<number>`(select count(*) from ${appointment} where ${appointment.patientId} = ${self} and ${appointment.status} = 'completed')`,
            noShows: sql<number>`(select count(*) from ${appointment} where ${appointment.patientId} = ${self} and ${appointment.status} = 'no_show')`,
            lastVisitAt: sql<number | null>`(select max(${appointment.startAt}) from ${appointment} where ${appointment.patientId} = ${self} and ${appointment.status} = 'completed')`,
            whatsappConsent: sql<number | null>`(select ${whatsappConsent.optedIn} from ${whatsappConsent} where ${whatsappConsent.patientId} = ${self} order by ${whatsappConsent.createdAt} desc limit 1)`,
          })
          .from(patient)
          .where(eq(patient.clinicId, clinicId))
          .orderBy(patient.fullName),

      /** The patient with this phone number, created on a first booking. An existing patient keeps their stored name. */
      async byPhone(input: { fullName: string; phone: string; locale: "fr" | "ar" | "en" }) {
        await db.insert(patient).values({ clinicId, ...input }).onConflictDoNothing();
        const [row] = await db
          .select({ id: patient.id, blocked: patient.blocked })
          .from(patient)
          .where(and(eq(patient.clinicId, clinicId), eq(patient.phone, input.phone)));
        return row;
      },

      /** Upcoming visits that still hold a slot. Backs the "maximum active bookings per patient" rule. */
      async activeCount(patientId: string) {
        const [row] = await db
          .select({ n: count() })
          .from(appointment)
          .where(and(eq(appointment.clinicId, clinicId), eq(appointment.patientId, patientId), inArray(appointment.status, ACTIVE_STATUSES), gte(appointment.startAt, new Date())));
        return row.n;
      },

      /** Appends the patient's answer to the WhatsApp checkbox, with the exact text they were shown. */
      async recordConsent(patientId: string, optedIn: boolean, wording: string) {
        const [mine] = await db.select({ id: patient.id }).from(patient).where(and(eq(patient.id, patientId), eq(patient.clinicId, clinicId)));
        if (mine) await db.insert(whatsappConsent).values({ clinicId, patientId, optedIn, source: "booking_form", wording });
      },

      async create(input: { fullName: string; phone: string; locale?: "fr" | "ar" | "en"; whatsappConsent?: { wording: string } }) {
        const id = crypto.randomUUID();
        const row = db.insert(patient).values({ id, clinicId, fullName: input.fullName, phone: input.phone, locale: input.locale });
        const consent = input.whatsappConsent
          ? db.insert(whatsappConsent).values({ clinicId, patientId: id, optedIn: true, source: "staff", wording: input.whatsappConsent.wording })
          : null;
        await (consent ? db.batch([row, consent]) : row);
        return id;
      },
    },

    services: {
      list: () => db.select().from(service).where(eq(service.clinicId, clinicId)).orderBy(service.position),
      async create(input: ServiceInput) {
        const id = crypto.randomUUID();
        await db.insert(service).values({ id, clinicId, ...input });
        return id;
      },
      async update(id: string, input: ServiceInput) {
        const done = await db.update(service).set(input).where(and(eq(service.id, id), eq(service.clinicId, clinicId))).returning({ id: service.id });
        return done.length > 0;
      },
      /** "in_use" when a visit was ever booked for it: those visits must keep their service. */
      async remove(id: string): Promise<"removed" | "in_use" | "not_found"> {
        const mine = and(eq(service.id, id), eq(service.clinicId, clinicId));
        const [used] = await db.select({ n: count() }).from(appointment).where(and(eq(appointment.serviceId, id), eq(appointment.clinicId, clinicId)));
        if (used.n > 0) return "in_use";
        return (await db.delete(service).where(mine).returning({ id: service.id })).length ? "removed" : "not_found";
      },
    },

    hours: {
      list: (practitionerId: string) =>
        db
          .select({ weekday: weeklyHours.weekday, startMinute: weeklyHours.startMinute, endMinute: weeklyHours.endMinute })
          .from(weeklyHours)
          .where(and(eq(weeklyHours.clinicId, clinicId), eq(weeklyHours.practitionerId, practitionerId)))
          .orderBy(weeklyHours.weekday, weeklyHours.startMinute),

      /** Swaps a practitioner's whole week in one atomic batch. Returns false for another clinic's practitioner. */
      async replace(practitionerId: string, rows: { weekday: number; startMinute: number; endMinute: number }[]) {
        const [doc] = await db.select({ id: practitioner.id }).from(practitioner).where(and(eq(practitioner.id, practitionerId), eq(practitioner.clinicId, clinicId)));
        if (!doc) return false;
        const clear = db.delete(weeklyHours).where(and(eq(weeklyHours.clinicId, clinicId), eq(weeklyHours.practitionerId, practitionerId)));
        // A week with every day closed has nothing to insert.
        await (rows.length ? db.batch([clear, db.insert(weeklyHours).values(rows.map((r) => ({ ...r, clinicId, practitionerId })))]) : clear);
        return true;
      },
    },

    // Whole-clinic closures only (practitioner_id null) until a clinic can have several practitioners.
    timeOff: {
      list: () => db.select().from(timeOff).where(eq(timeOff.clinicId, clinicId)).orderBy(timeOff.startDate),
      add: (input: { startDate: string; endDate: string; reason?: string }) => db.insert(timeOff).values({ clinicId, ...input }),
      remove: (id: string) => db.delete(timeOff).where(and(eq(timeOff.id, id), eq(timeOff.clinicId, clinicId))),
    },

    practitioners: {
      list: () => db.select().from(practitioner).where(eq(practitioner.clinicId, clinicId)),
    },

    /** Everything lib/slots.ts needs to list one practitioner's free times between two instants. */
    async availability(practitionerId: string, from: Date, to: Date) {
      const day = 86_400_000; // widened by a day each side so buffers at the edges are seen
      const [hours, off, busy] = await Promise.all([
        db
          .select({ weekday: weeklyHours.weekday, startMinute: weeklyHours.startMinute, endMinute: weeklyHours.endMinute })
          .from(weeklyHours)
          .where(and(eq(weeklyHours.clinicId, clinicId), eq(weeklyHours.practitionerId, practitionerId))),
        db
          .select({ startDate: timeOff.startDate, endDate: timeOff.endDate })
          .from(timeOff)
          .where(and(eq(timeOff.clinicId, clinicId), or(isNull(timeOff.practitionerId), eq(timeOff.practitionerId, practitionerId)))),
        db
          .select({ slotStart: appointmentSlot.slotStart })
          .from(appointmentSlot)
          .where(
            and(
              eq(appointmentSlot.clinicId, clinicId),
              eq(appointmentSlot.practitionerId, practitionerId),
              gte(appointmentSlot.slotStart, new Date(from.getTime() - day)),
              lt(appointmentSlot.slotStart, new Date(to.getTime() + day)),
              or(isNull(appointmentSlot.holdExpiresAt), gt(appointmentSlot.holdExpiresAt, new Date())),
            ),
          ),
      ]);
      return { hours, timeOff: off, busy: new Set(busy.map((b) => b.slotStart.getTime())) };
    },

    /** Statuses of the given appointments, limited to this clinic. Used by tests and status checks. */
    statusesOf: (ids: string[]) =>
      db.select({ id: appointment.id, status: appointment.status }).from(appointment).where(and(inArray(appointment.id, ids), eq(appointment.clinicId, clinicId))),
  };
}

export type ClinicDb = ReturnType<typeof clinicDb>;
