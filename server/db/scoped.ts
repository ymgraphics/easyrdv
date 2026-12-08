// The one data-access layer for clinic-owned rows. Every query here filters by clinic_id, and
// every write checks that the ids it is given belong to the same clinic. D1 has no row-level
// security, so this file plus tests/isolation.test.ts is what keeps clinics apart.
import { and, count, desc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema";
import { ACTIVE_STATUSES, appointment, appointmentEvent, appointmentSlot, notificationMessage, patient, practitioner, service, timeOff, weeklyHours, whatsappConsent } from "./schema";

export type Db = DrizzleD1Database<typeof schema>;
export type AppointmentStatus = (typeof schema.APPOINTMENT_STATUSES)[number];
export type AppointmentSource = (typeof schema.APPOINTMENT_SOURCES)[number];
/** The WhatsApp messages a patient can get about a visit. Each has a default text in the translation files. */
export type MessageKey = "appointment_confirmed" | "appointment_received" | "appointment_reminder" | "appointment_rescheduled" | "appointment_cancelled";
type Actor = { type: "user"; userId: string } | { type: "patient" } | { type: "system" };

type ServiceInput = {
  name: Partial<Record<"fr" | "ar" | "en", string>>;
  durationMinutes: number;
  priceMinor?: number | null;
  bufferAfterMinutes?: number;
  bookableOnline?: boolean;
};

type Statement = Parameters<Db["batch"]>[0][number];
type NewVisit = {
  practitionerId: string;
  serviceId: string;
  patientId: string;
  startAt: Date;
  status: "pending" | "confirmed";
  source: AppointmentSource;
  firstVisit?: boolean;
  /** SHA-256 of the manage-link token. The link stops working when the visit ends. */
  manageTokenHash?: string;
  /** The booking page's own hold on this time, released as the visit is written. */
  holdToken?: string;
  rescheduledFromId?: string;
  actor: Actor;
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

  const by = (actor: Actor) => ({ actorType: actor.type, actorUserId: actor.type === "user" ? actor.userId : null });
  // Expired holds no longer block anyone.
  const dropExpiredHolds = (practitionerId: string) =>
    db.delete(appointmentSlot).where(and(eq(appointmentSlot.practitionerId, practitionerId), lt(appointmentSlot.holdExpiresAt, new Date())));
  // D1 allows 100 bound values per statement, so a long visit is written 12 units at a time.
  const insertSlots = (rows: (typeof appointmentSlot.$inferInsert)[]) =>
    Array.from({ length: Math.ceil(rows.length / 12) }, (_, i) => db.insert(appointmentSlot).values(rows.slice(i * 12, i * 12 + 12)));
  const run = async (statements: Statement[]) => {
    try {
      await db.batch(statements as [Statement, ...Statement[]]);
    } catch (e) {
      // The primary key (practitioner, slot start) rejects any overlap and rolls the whole batch back.
      const text = `${e} ${(e as { cause?: unknown }).cause ?? ""}`;
      if (/UNIQUE|PRIMARY KEY/i.test(text)) throw new BookingError("slot_taken");
      throw e;
    }
  };

  /** The practitioner and service, checked to be this clinic's, and the 5-minute units a visit at `start` occupies. */
  async function span(practitionerId: string, serviceId: string, start: number) {
    const [[doc], [svc]] = await Promise.all([
      db.select({ id: practitioner.id }).from(practitioner).where(and(eq(practitioner.id, practitionerId), eq(practitioner.clinicId, clinicId))),
      db.select().from(service).where(and(eq(service.id, serviceId), eq(service.clinicId, clinicId))),
    ]);
    if (!doc || !svc) throw new BookingError("not_found");
    const end = start + svc.durationMinutes * 60_000;
    const from = start - svc.bufferBeforeMinutes * 60_000;
    const to = end + svc.bufferAfterMinutes * 60_000;
    if (from % UNIT !== 0 || to % UNIT !== 0) throw new BookingError("not_on_grid");
    const units: Date[] = [];
    for (let t = from; t < to; t += UNIT) units.push(new Date(t));
    return { svc, end, units };
  }

  /** Writes the appointment, its slot rows and its first event in one atomic batch, after `first`. */
  async function insertVisit(input: NewVisit, first: Statement[] = []) {
    const start = input.startAt.getTime();
    const [{ svc, end, units }, [pat]] = await Promise.all([
      span(input.practitionerId, input.serviceId, start),
      db.select({ id: patient.id }).from(patient).where(and(eq(patient.id, input.patientId), eq(patient.clinicId, clinicId))),
    ]);
    if (!pat) throw new BookingError("not_found");
    const id = crypto.randomUUID();
    await run([
      dropExpiredHolds(input.practitionerId),
      // The patient's own hold gives way to the booking it was keeping the time for.
      ...(input.holdToken ? [db.delete(appointmentSlot).where(and(eq(appointmentSlot.holdToken, input.holdToken), eq(appointmentSlot.clinicId, clinicId)))] : []),
      ...first,
      db.insert(appointment).values({
        id,
        clinicId,
        practitionerId: input.practitionerId,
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
        rescheduledFromId: input.rescheduledFromId,
      }),
      ...insertSlots(units.map((slotStart) => ({ practitionerId: input.practitionerId, slotStart, clinicId, appointmentId: id }))),
      db.insert(appointmentEvent).values({ clinicId, appointmentId: id, toStatus: input.status, ...by(input.actor) }),
    ]);
    return id;
  }

  return {
    appointments: {
      between: (from: Date, to: Date) =>
        appointmentRows()
          .where(and(eq(appointment.clinicId, clinicId), gte(appointment.startAt, from), lt(appointment.startAt, to)))
          .orderBy(appointment.startAt),

      byId: async (id: string) => (await appointmentRows().where(and(eq(appointment.id, id), eq(appointment.clinicId, clinicId))))[0],

      /** Every status this visit has had, oldest first, with who caused each change. */
      events: (id: string) =>
        db
          .select({ id: appointmentEvent.id, toStatus: appointmentEvent.toStatus, actorType: appointmentEvent.actorType, createdAt: appointmentEvent.createdAt })
          .from(appointmentEvent)
          .where(and(eq(appointmentEvent.appointmentId, id), eq(appointmentEvent.clinicId, clinicId)))
          .orderBy(appointmentEvent.createdAt),

      // shortcut: newest 200 only, add paging when the appointments screen gets filters
      recent: () => appointmentRows().where(eq(appointment.clinicId, clinicId)).orderBy(desc(appointment.startAt)).limit(200),

      /** Books a visit. The slot rows and the appointment are written in one atomic batch. */
      book: (input: NewVisit) => insertVisit(input),

      /**
       * Moves a visit to another time, in one atomic batch: the old row becomes "rescheduled"
       * and frees its time, and a new row takes over the manage link. If the new time is taken,
       * nothing changes.
       */
      async reschedule(id: string, startAt: Date, actor: Actor) {
        const mine = and(eq(appointment.id, id), eq(appointment.clinicId, clinicId));
        const [old] = await db.select().from(appointment).where(mine);
        if (!old || (old.status !== "pending" && old.status !== "confirmed")) throw new BookingError("not_found");
        return insertVisit(
          {
            practitionerId: old.practitionerId,
            serviceId: old.serviceId,
            patientId: old.patientId,
            startAt,
            status: old.status,
            source: old.source,
            firstVisit: old.firstVisit ?? undefined,
            manageTokenHash: old.manageTokenHash ?? undefined,
            rescheduledFromId: id,
            actor,
          },
          [
            db.update(appointment).set({ status: "rescheduled", manageTokenHash: null }).where(mine),
            db.delete(appointmentSlot).where(and(eq(appointmentSlot.appointmentId, id), eq(appointmentSlot.clinicId, clinicId))),
            db.insert(appointmentEvent).values({ clinicId, appointmentId: id, fromStatus: old.status, toStatus: "rescheduled", ...by(actor) }),
          ],
        );
      },

      /** The one appointment a manage link opens, or nothing once the link has expired. */
      async byManageToken(hash: string) {
        const [row] = await db
          .select({
            id: appointment.id,
            practitionerId: appointment.practitionerId,
            serviceId: appointment.serviceId,
            startAt: appointment.startAt,
            endAt: appointment.endAt,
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
    // The WhatsApp outbox. Each row is one message waiting for staff to send it by hand.
    // shortcut: written right after the appointment change, not inside its batch. The
    // idempotency key makes a repeat harmless. Move into the batch with the automatic sender.
    notifications: (() => {
      const DAY = 86_400_000;
      const visit = async (appointmentId: string) =>
        (
          await db
            .select({ patientId: appointment.patientId, startAt: appointment.startAt, status: appointment.status, locale: patient.locale })
            .from(appointment)
            .innerJoin(patient, eq(patient.id, appointment.patientId))
            .where(and(eq(appointment.id, appointmentId), eq(appointment.clinicId, clinicId)))
        )[0];

      /** Queues one message, only when the patient's latest answer to the WhatsApp box was yes. */
      async function enqueue(appointmentId: string, templateKey: MessageKey, dueAt = new Date()) {
        const v = await visit(appointmentId);
        if (!v) return false;
        const [consent] = await db
          .select({ optedIn: whatsappConsent.optedIn })
          .from(whatsappConsent)
          .where(and(eq(whatsappConsent.patientId, v.patientId), eq(whatsappConsent.clinicId, clinicId)))
          .orderBy(desc(whatsappConsent.createdAt), desc(sql`rowid`))
          .limit(1);
        if (!consent?.optedIn) return false;
        await db
          .insert(notificationMessage)
          .values({ clinicId, appointmentId, patientId: v.patientId, channel: "whatsapp", templateKey, locale: v.locale, sendingMode: "tap_to_send", status: "to_send", idempotencyKey: `${appointmentId}:${templateKey}`, dueAt })
          .onConflictDoNothing();
        return true;
      }
      // A reminder is skipped when the visit is less than a day away.
      async function remind(appointmentId: string, now: number) {
        const v = await visit(appointmentId);
        if (v && v.startAt.getTime() - DAY > now) await enqueue(appointmentId, "appointment_reminder", new Date(v.startAt.getTime() - DAY));
      }
      const dropPending = (appointmentId: string) =>
        db
          .update(notificationMessage)
          .set({ status: "cancelled" })
          .where(and(eq(notificationMessage.appointmentId, appointmentId), eq(notificationMessage.clinicId, clinicId), eq(notificationMessage.status, "to_send")));

      return {
        enqueue,
        /** After a booking: the confirmation now and a reminder 24 hours before. */
        async booked(appointmentId: string, now = Date.now()) {
          const v = await visit(appointmentId);
          if (!v) return;
          await enqueue(appointmentId, v.status === "pending" ? "appointment_received" : "appointment_confirmed");
          await remind(appointmentId, now);
        },
        /** After a move: nothing more is sent about the old time. */
        async rescheduled(oldId: string, newId: string, now = Date.now()) {
          await dropPending(oldId);
          await enqueue(newId, "appointment_rescheduled");
          await remind(newId, now);
        },
        async cancelled(appointmentId: string) {
          await dropPending(appointmentId);
          await enqueue(appointmentId, "appointment_cancelled");
        },
        /** Messages whose time has come, oldest first. */
        // shortcut: 100 at most, add paging if a clinic ever lets the queue grow that long
        due: (now = new Date()) =>
          db
            .select({
              id: notificationMessage.id,
              templateKey: notificationMessage.templateKey,
              locale: notificationMessage.locale,
              appointmentId: appointment.id,
              startAt: appointment.startAt,
              patient: patient.fullName,
              phone: patient.phone,
              practitioner: practitioner.displayName,
            })
            .from(notificationMessage)
            .innerJoin(appointment, eq(appointment.id, notificationMessage.appointmentId))
            .innerJoin(patient, eq(patient.id, appointment.patientId))
            .innerJoin(practitioner, eq(practitioner.id, appointment.practitionerId))
            .where(and(eq(notificationMessage.clinicId, clinicId), eq(notificationMessage.status, "to_send"), lt(notificationMessage.dueAt, new Date(now.getTime() + 1))))
            .orderBy(notificationMessage.dueAt)
            .limit(100),
        /** Staff sent the message, or chose not to. True when a waiting message of this clinic was changed. */
        async settle(id: string, outcome: "sent" | "skipped") {
          const changed = await db
            .update(notificationMessage)
            .set({ status: outcome, sentAt: outcome === "sent" ? new Date() : null })
            .where(and(eq(notificationMessage.id, id), eq(notificationMessage.clinicId, clinicId), eq(notificationMessage.status, "to_send")))
            .returning({ id: notificationMessage.id });
          return changed.length > 0;
        },
      };
    })(),

    timeOff: {
      list: () => db.select().from(timeOff).where(eq(timeOff.clinicId, clinicId)).orderBy(timeOff.startDate),
      add: (input: { startDate: string; endDate: string; reason?: string }) => db.insert(timeOff).values({ clinicId, ...input }),
      remove: (id: string) => db.delete(timeOff).where(and(eq(timeOff.id, id), eq(timeOff.clinicId, clinicId))),
    },

    practitioners: {
      list: () => db.select().from(practitioner).where(eq(practitioner.clinicId, clinicId)),
    },

    /** Everything lib/slots.ts needs to list one practitioner's free times between two instants. */
    // A 5-minute hold: the same rows a visit would own, with an expiry instead of an appointment.
    holds: {
      /** A token for the hold, or nothing when any of the time is already taken or held. */
      async place(practitionerId: string, serviceId: string, startAt: Date, minutes = 5) {
        const { units } = await span(practitionerId, serviceId, startAt.getTime());
        const holdToken = crypto.randomUUID();
        const holdExpiresAt = new Date(Date.now() + minutes * 60_000);
        try {
          await run([dropExpiredHolds(practitionerId), ...insertSlots(units.map((slotStart) => ({ practitionerId, slotStart, clinicId, holdToken, holdExpiresAt })))]);
        } catch (e) {
          if (e instanceof BookingError && e.code === "slot_taken") return;
          throw e;
        }
        return holdToken;
      },
      release: (holdToken: string) => db.delete(appointmentSlot).where(and(eq(appointmentSlot.holdToken, holdToken), eq(appointmentSlot.clinicId, clinicId))),
    },

    /** `mine` names the caller's own hold or appointment, whose time counts as free for them. */
    async availability(practitionerId: string, from: Date, to: Date, mine: { holdToken?: string; appointmentId?: string } = {}) {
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
          .select({ slotStart: appointmentSlot.slotStart, holdToken: appointmentSlot.holdToken, appointmentId: appointmentSlot.appointmentId })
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
      const others = busy.filter((b) => !(mine.holdToken && b.holdToken === mine.holdToken) && !(mine.appointmentId && b.appointmentId === mine.appointmentId));
      const starts = (rows: typeof others) => new Set(rows.map((b) => b.slotStart.getTime()));
      // "booked" leaves holds out: a held time may still come free, a booked one will not.
      return { hours, timeOff: off, busy: starts(others), booked: starts(others.filter((b) => b.appointmentId)) };
    },

    /** Statuses of the given appointments, limited to this clinic. Used by tests and status checks. */
    statusesOf: (ids: string[]) =>
      db.select({ id: appointment.id, status: appointment.status }).from(appointment).where(and(inArray(appointment.id, ids), eq(appointment.clinicId, clinicId))),
  };
}

export type ClinicDb = ReturnType<typeof clinicDb>;
