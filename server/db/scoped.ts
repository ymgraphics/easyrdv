// The one data-access layer for clinic-owned rows. Every query here filters by clinic_id, and
// every write checks that the ids it is given belong to the same clinic. D1 has no row-level
// security, so this file plus tests/isolation.test.ts is what keeps clinics apart.
import { TZDate } from "@date-fns/tz";
import { and, count, desc, eq, gt, gte, inArray, isNull, lt, notExists, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";
import { type BrandImage, type Branding, brandingOf, brandingSchema } from "@/lib/branding";
import { isOn, type MESSAGE_KEYS } from "@/lib/messages";
import { localDate } from "@/lib/slots";
import * as schema from "./schema";
import { ACTIVE_STATUSES, appointment, appointmentEvent, appointmentSlot, inboundMessage, notificationMessage, notificationTemplate, patient, practitioner, service, timeOff, weeklyHours, whatsappConsent, whatsappSession } from "./schema";

export type Db = DrizzleD1Database<typeof schema>;
export type AppointmentStatus = (typeof schema.APPOINTMENT_STATUSES)[number];
export type AppointmentSource = (typeof schema.APPOINTMENT_SOURCES)[number];
/** The WhatsApp messages a patient can get about a visit. Each has a default text in the translation files. */
export type MessageKey = (typeof MESSAGE_KEYS)[number];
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
  /** What the manage link is rebuilt from when a message needs it. */
  manageNonce?: string;
  /** The booking page's own hold on this time, released as the visit is written. */
  holdToken?: string;
  rescheduledFromId?: string;
  /** The channel tag of the shared link the patient came from. */
  sourceTag?: string;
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
        patientConfirmedAt: appointment.patientConfirmedAt,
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
        manageNonce: input.manageNonce,
        manageTokenExpiresAt: input.manageTokenHash ? new Date(end) : null,
        rescheduledFromId: input.rescheduledFromId,
        sourceTag: input.sourceTag,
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
            manageNonce: old.manageNonce ?? undefined,
            rescheduledFromId: id,
            sourceTag: old.sourceTag ?? undefined,
            actor,
          },
          [
            db.update(appointment).set({ status: "rescheduled", manageTokenHash: null, manageNonce: null }).where(mine),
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
            patientId: appointment.patientId,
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

      /** The patient's latest answer to the WhatsApp box. */
      const agreed = async (patientId: string) =>
        !!(
          await db
            .select({ optedIn: whatsappConsent.optedIn })
            .from(whatsappConsent)
            .where(and(eq(whatsappConsent.patientId, patientId), eq(whatsappConsent.clinicId, clinicId)))
            .orderBy(desc(whatsappConsent.createdAt), desc(sql`rowid`))
            .limit(1)
        )[0]?.optedIn;

      /** Queues one message, only when the patient's latest answer to the WhatsApp box was yes. */
      async function enqueue(appointmentId: string, templateKey: MessageKey, dueAt = new Date()) {
        const v = await visit(appointmentId);
        if (!v) return false;
        const [settings] = await db.select({ switches: schema.clinic.messageSwitches }).from(schema.clinic).where(eq(schema.clinic.id, clinicId));
        if (!isOn(settings?.switches, templateKey)) return false;
        if (!(await agreed(v.patientId))) return false;
        await db
          .insert(notificationMessage)
          .values({ clinicId, appointmentId, patientId: v.patientId, channel: "whatsapp", templateKey, locale: v.locale, sendingMode: "tap_to_send", status: "to_send", idempotencyKey: `${appointmentId}:${templateKey}`, dueAt })
          .onConflictDoNothing();
        return true;
      }
      // A reminder is skipped when its time has already passed: the day before, and two hours
      // before for clinics that turned the second one on.
      async function remind(appointmentId: string, now: number) {
        const v = await visit(appointmentId);
        if (!v) return;
        const start = v.startAt.getTime();
        if (start - DAY > now) await enqueue(appointmentId, "appointment_reminder", new Date(start - DAY));
        if (start - DAY / 12 > now) await enqueue(appointmentId, "appointment_reminder_soon", new Date(start - DAY / 12));
      }
      const dropPending = (appointmentId: string) =>
        db
          .update(notificationMessage)
          .set({ status: "cancelled" })
          .where(and(eq(notificationMessage.appointmentId, appointmentId), eq(notificationMessage.clinicId, clinicId), eq(notificationMessage.status, "to_send")));

      return {
        enqueue,
        agreed,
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
              errorCode: notificationMessage.errorCode,
              appointmentId: appointment.id,
              manageNonce: appointment.manageNonce,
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
        /** Every message about one visit, oldest first, for the appointment page. */
        forAppointment: (appointmentId: string) =>
          db
            .select({ id: notificationMessage.id, templateKey: notificationMessage.templateKey, status: notificationMessage.status, dueAt: notificationMessage.dueAt, sentAt: notificationMessage.sentAt, deliveredAt: notificationMessage.deliveredAt, readAt: notificationMessage.readAt })
            .from(notificationMessage)
            .where(and(eq(notificationMessage.appointmentId, appointmentId), eq(notificationMessage.clinicId, clinicId)))
            .orderBy(notificationMessage.dueAt),
        /** Turns one type of message on or off for the whole clinic. Messages already waiting are not touched. */
        async setSwitch(key: MessageKey, on: boolean) {
          const [row] = await db.select({ switches: schema.clinic.messageSwitches }).from(schema.clinic).where(eq(schema.clinic.id, clinicId));
          await db.update(schema.clinic).set({ messageSwitches: { ...row?.switches, [key]: on } }).where(eq(schema.clinic.id, clinicId));
        },
      };
    })(),

    settings: {
      update: (fields: Partial<Pick<typeof schema.clinic.$inferInsert, "name" | "address" | "phone" | "defaultLocale" | "bookingRules" | "privacyPolicy">>) =>
        db.update(schema.clinic).set(fields).where(eq(schema.clinic.id, clinicId)),

      /** Everything the clinic holds, for the owner to keep or move elsewhere. Secrets stay out:
       * manage-link hashes, WhatsApp credentials and the unused encrypted note column. */
      async exportAll() {
        const mine = eq(schema.clinic.id, clinicId);
        const [[clinicRow], practitioners, services, hours, daysOff, patients, consents, appointments, history, messages, replies, texts] = await Promise.all([
          db.select().from(schema.clinic).where(mine),
          db.select().from(practitioner).where(eq(practitioner.clinicId, clinicId)),
          db.select().from(service).where(eq(service.clinicId, clinicId)),
          db.select().from(weeklyHours).where(eq(weeklyHours.clinicId, clinicId)),
          db.select().from(timeOff).where(eq(timeOff.clinicId, clinicId)),
          db.select().from(patient).where(eq(patient.clinicId, clinicId)),
          db.select().from(whatsappConsent).where(eq(whatsappConsent.clinicId, clinicId)),
          db.select().from(appointment).where(eq(appointment.clinicId, clinicId)),
          db.select().from(appointmentEvent).where(eq(appointmentEvent.clinicId, clinicId)),
          db.select().from(notificationMessage).where(eq(notificationMessage.clinicId, clinicId)),
          db.select().from(inboundMessage).where(eq(inboundMessage.clinicId, clinicId)),
          db.select().from(notificationTemplate).where(eq(notificationTemplate.clinicId, clinicId)),
        ]);
        return {
          clinic: clinicRow,
          practitioners, services, weeklyHours: hours, timeOff: daysOff,
          patients: patients.map(({ privateNoteEnc: _, ...p }) => p),
          whatsappConsents: consents,
          appointments: appointments.map(({ manageTokenHash: _h, manageNonce: _n, ...a }) => a),
          appointmentHistory: history,
          messages, replies, messageTexts: texts,
        };
      },
    },

    branding: (() => {
      const read = async () => (await db.select({ now: schema.clinic.branding, before: schema.clinic.brandingPrevious }).from(schema.clinic).where(eq(schema.clinic.id, clinicId)))[0];
      const write = (next: Branding, before: Branding) => db.update(schema.clinic).set({ branding: next, brandingPrevious: before }).where(eq(schema.clinic.id, clinicId));
      return {
        get: async () => brandingOf((await read())?.now),
        /** Saves a new brand and keeps the one it replaces, for one-click undo. */
        async save(next: Branding) {
          await write(brandingSchema.parse(next), brandingOf((await read())?.now));
        },
        /** Swaps the brand with the one before it, so a second undo brings the change back. Only one file
         * per image is kept, so the current logo and cover stay whatever the undo. */
        async undo() {
          const row = await read();
          if (!row?.before) return;
          const now = brandingOf(row.now);
          await write({ ...brandingOf(row.before), logo: now.logo, cover: now.cover }, now);
        },
        /** Replaces the logo or the cover. */
        async putImage(kind: BrandImage, contentType: string, data: Buffer) {
          const version = Date.now();
          await db.insert(schema.clinicImage).values({ clinicId, kind, contentType, data }).onConflictDoUpdate({ target: [schema.clinicImage.clinicId, schema.clinicImage.kind], set: { contentType, data, createdAt: new Date(version) } });
          await this.save({ ...(await this.get()), [kind]: version });
        },
        image: async (kind: BrandImage) => (await db.select().from(schema.clinicImage).where(and(eq(schema.clinicImage.clinicId, clinicId), eq(schema.clinicImage.kind, kind))))[0],
      };
    })(),

    whatsapp: {
      session: async () => (await db.select().from(whatsappSession).where(eq(whatsappSession.clinicId, clinicId)))[0],
      /** The owner accepted the risk and asked to link a number. The gateway picks this up on its next round. */
      requestLink: (userId: string, now = new Date()) =>
        db
          .insert(whatsappSession)
          .values({ clinicId, connectionStatus: "linking", riskAcknowledgedAt: now, riskAcknowledgedBy: userId })
          .onConflictDoUpdate({ target: whatsappSession.clinicId, set: { connectionStatus: "linking", linkQr: null, riskAcknowledgedAt: now, riskAcknowledgedBy: userId } }),
      /** Back to tap to send. The gateway logs the number out on its next round. */
      unlink: () =>
        db.update(whatsappSession).set({ connectionStatus: "unlinked", sendingMode: "tap_to_send", linkQr: null, linkedNumber: null }).where(eq(whatsappSession.clinicId, clinicId)),
    },

    /** Patient replies on WhatsApp that need a person. */
    inbox: {
      // shortcut: 100 at most, add paging if a clinic lets replies pile up
      list: () =>
        db
          .select({ id: inboundMessage.id, body: inboundMessage.body, phone: inboundMessage.senderPhone, createdAt: inboundMessage.createdAt, appointmentId: inboundMessage.appointmentId, patient: patient.fullName })
          .from(inboundMessage)
          .innerJoin(patient, eq(patient.id, inboundMessage.patientId))
          .where(and(eq(inboundMessage.clinicId, clinicId), eq(inboundMessage.handledAs, "inbox"), isNull(inboundMessage.resolvedAt)))
          .orderBy(desc(inboundMessage.createdAt))
          .limit(100),
      /** Staff dealt with the reply. True when a waiting reply of this clinic was changed. */
      async resolve(id: string, now = new Date()) {
        const changed = await db
          .update(inboundMessage)
          .set({ resolvedAt: now })
          .where(and(eq(inboundMessage.id, id), eq(inboundMessage.clinicId, clinicId), isNull(inboundMessage.resolvedAt)))
          .returning({ id: inboundMessage.id });
        return changed.length > 0;
      },
    },

    /** A clinic's own wording for its WhatsApp messages. Where it has none, the default text is used. */
    templates: {
      list: () =>
        db
          .select({ key: notificationTemplate.key, locale: notificationTemplate.locale, body: notificationTemplate.body })
          .from(notificationTemplate)
          .where(and(eq(notificationTemplate.clinicId, clinicId), eq(notificationTemplate.channel, "whatsapp"))),
      save: (key: MessageKey, locale: "fr" | "ar" | "en", body: string) =>
        db
          .insert(notificationTemplate)
          .values({ clinicId, key, locale, channel: "whatsapp", body })
          .onConflictDoUpdate({ target: [notificationTemplate.clinicId, notificationTemplate.key, notificationTemplate.locale, notificationTemplate.channel], set: { body } }),
      /** Back to the default text. */
      reset: (key: MessageKey, locale: "fr" | "ar" | "en") =>
        db
          .delete(notificationTemplate)
          .where(and(eq(notificationTemplate.clinicId, clinicId), eq(notificationTemplate.key, key), eq(notificationTemplate.locale, locale), eq(notificationTemplate.channel, "whatsapp"))),
    },

    /**
     * The raw rows behind the Analytics screen, for visits between `start` and `end`.
     * shortcut: read live on each page view instead of from nightly rollup tables, fine for a
     * clinic's few thousand visits a year; add rollups when the page takes more than a second.
     */
    async analytics(start: Date, end: Date) {
      const inClinic = eq(appointment.clinicId, clinicId);
      const cancelled = db
        .select({ appointmentId: appointmentEvent.appointmentId, at: sql<number>`max(${appointmentEvent.createdAt})`.as("at") })
        .from(appointmentEvent)
        .where(and(eq(appointmentEvent.clinicId, clinicId), inArray(appointmentEvent.toStatus, ["cancelled_by_patient", "cancelled_by_clinic"])))
        .groupBy(appointmentEvent.appointmentId)
        .as("cancelled");
      const [visits, firsts, messages, replies, funnel, hours, off] = await Promise.all([
        db
          .select({
            startAt: appointment.startAt,
            endAt: appointment.endAt,
            createdAt: appointment.createdAt,
            status: appointment.status,
            source: appointment.source,
            sourceTag: appointment.sourceTag,
            serviceId: appointment.serviceId,
            practitionerId: appointment.practitionerId,
            patientId: appointment.patientId,
            priceMinor: appointment.priceMinorSnapshot,
            patientConfirmedAt: appointment.patientConfirmedAt,
            cancelledAt: cancelled.at,
          })
          .from(appointment)
          .leftJoin(cancelled, eq(cancelled.appointmentId, appointment.id))
          .where(and(inClinic, gte(appointment.startAt, start), lt(appointment.startAt, end))),
        db
          .select({ patientId: appointment.patientId, first: sql<number>`min(${appointment.startAt})` })
          .from(appointment)
          .where(and(inClinic, sql`${appointment.status} <> 'rescheduled'`))
          .groupBy(appointment.patientId),
        db
          .select({
            templateKey: notificationMessage.templateKey,
            status: notificationMessage.status,
            sendingMode: notificationMessage.sendingMode,
            errorCode: notificationMessage.errorCode,
            dueAt: notificationMessage.dueAt,
            serviceId: appointment.serviceId,
            practitionerId: appointment.practitionerId,
          })
          .from(notificationMessage)
          .innerJoin(appointment, eq(appointment.id, notificationMessage.appointmentId))
          .where(and(eq(notificationMessage.clinicId, clinicId), gte(notificationMessage.dueAt, start), lt(notificationMessage.dueAt, end))),
        db
          .select({ handledAs: inboundMessage.handledAs, createdAt: inboundMessage.createdAt })
          .from(inboundMessage)
          .where(and(eq(inboundMessage.clinicId, clinicId), gte(inboundMessage.createdAt, start), lt(inboundMessage.createdAt, end))),
        db
          .select({ step: schema.funnelEvent.step, sessionHash: schema.funnelEvent.sessionHash, createdAt: schema.funnelEvent.createdAt })
          .from(schema.funnelEvent)
          .where(and(eq(schema.funnelEvent.clinicId, clinicId), gte(schema.funnelEvent.createdAt, start), lt(schema.funnelEvent.createdAt, end))),
        db
          .select({ practitionerId: weeklyHours.practitionerId, weekday: weeklyHours.weekday, startMinute: weeklyHours.startMinute, endMinute: weeklyHours.endMinute })
          .from(weeklyHours)
          .where(eq(weeklyHours.clinicId, clinicId)),
        db.select({ practitionerId: timeOff.practitionerId, startDate: timeOff.startDate, endDate: timeOff.endDate }).from(timeOff).where(eq(timeOff.clinicId, clinicId)),
      ]);
      return {
        visits: visits.map((v) => ({ ...v, cancelledAt: v.cancelledAt == null ? null : new Date(v.cancelledAt) })),
        firstVisit: new Map(firsts.map((f) => [f.patientId, new Date(f.first)])),
        messages,
        replies,
        funnel,
        hours,
        timeOff: off,
      };
    },

    /** Patients who missed two visits or more, ever. */
    repeatNoShows: () =>
      db
        .select({ id: patient.id, name: patient.fullName, missed: count() })
        .from(appointment)
        .innerJoin(patient, eq(patient.id, appointment.patientId))
        .where(and(eq(appointment.clinicId, clinicId), eq(appointment.status, "no_show")))
        .groupBy(patient.id)
        .having(sql`count(*) >= 2`)
        .orderBy(desc(count())),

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

export type GatewayReport = { clinicId: string; status: "starting" | "linking" | "connected" | "disconnected" | "banned"; qr?: string; number?: string };
export type GatewayInbound = { clinicId: string; id: string; phone: string; text: string };
export type GatewayReceipt = { clinicId: string; id: string; status: "delivered" | "read" };
// One word, alone in the message, in the three languages of the app.
const STOP_WORDS = new Set(["stop", "arret", "arrêt", "arreter", "arrêter", "unsubscribe", "توقف", "إيقاف", "ايقاف", "قف"]);
export type GatewayResult = { id: string; clinicId: string; ok: boolean; gatewayMessageId?: string; error?: "not_on_whatsapp" | "send_failed" };

/**
 * For the WhatsApp gateway only. It serves every clinic, so this is the one place where queries
 * are not limited to a single clinic. Nothing a signed-in person does may call it.
 */
export function gatewayDb(db: Db) {
  const MINUTE = 60_000;
  const linked = whatsappSession.connectionStatus;
  return {
    /** Stores what the gateway saw. Returns the clinics whose working link just ended. */
    async report(sessions: GatewayReport[], now = new Date()) {
      const lost: string[] = [];
      for (const s of sessions) {
        const [row] = await db.select({ status: linked }).from(whatsappSession).where(eq(whatsappSession.clinicId, s.clinicId));
        if (!row || (row.status !== "linking" && row.status !== "connected")) continue; // nobody asked for this link
        const set = (values: Partial<typeof whatsappSession.$inferInsert>) =>
          db.update(whatsappSession).set({ lastSeenAt: now, ...values }).where(eq(whatsappSession.clinicId, s.clinicId));
        if (s.status === "connected") await set({ connectionStatus: "connected", sendingMode: "linked", linkedNumber: s.number ?? null, linkQr: null });
        else if (s.status === "starting") await set({});
        else if (row.status === "linking") await set(s.status === "linking" ? { linkQr: s.qr ?? null } : { connectionStatus: "unlinked", linkQr: null });
        else {
          // A working link ended (logout, ban) or asks for a new scan: the clinic is back to tap to send.
          await set({ connectionStatus: s.status === "banned" ? "banned" : "disconnected", sendingMode: "tap_to_send", linkQr: null });
          lost.push(s.clinicId);
        }
      }
      return lost;
    },

    /** The clinics the gateway should keep a session for. A code nobody scanned for 10 minutes is dropped. */
    async wanted(now = new Date()) {
      await db
        .update(whatsappSession)
        .set({ connectionStatus: "unlinked", linkQr: null })
        .where(and(eq(linked, "linking"), lt(whatsappSession.riskAcknowledgedAt, new Date(now.getTime() - 10 * MINUTE))));
      return (await db.select({ clinicId: whatsappSession.clinicId }).from(whatsappSession).where(inArray(linked, ["linking", "connected"]))).map((r) => r.clinicId);
    },

    /** After a gateway restart, what it was holding goes back to the queue. */
    release: () => db.update(notificationMessage).set({ status: "to_send" }).where(eq(notificationMessage.status, "sending")),

    /**
     * Hands the gateway at most one due message per connected clinic, so a clinic never sends two
     * at once. Holds reminders during quiet hours (21:00 to 08:00, clinic time), stops at the
     * clinic's daily limit, and drops a message when the patient has withdrawn consent since.
     */
    async claim(clinicIds: string[], now = new Date()) {
      // shortcut: 80 clinics per round (D1 allows 100 values per query), page through them when a gateway serves more
      const ids = clinicIds.slice(0, 80);
      if (!ids.length) return [];
      const busy = alias(notificationMessage, "busy");
      const rows = await db
        .select({
          id: notificationMessage.id,
          clinicId: notificationMessage.clinicId,
          patientId: appointment.patientId,
          templateKey: notificationMessage.templateKey,
          locale: notificationMessage.locale,
          startAt: appointment.startAt,
          manageNonce: appointment.manageNonce,
          patient: patient.fullName,
          phone: patient.phone,
          practitioner: practitioner.displayName,
          clinic: schema.clinic.name,
          slug: schema.clinic.slug,
          address: schema.clinic.address,
          timezone: schema.clinic.timezone,
          dailyLimit: whatsappSession.dailyLimit,
          sentToday: whatsappSession.sentToday,
          sentTodayDate: whatsappSession.sentTodayDate,
        })
        .from(notificationMessage)
        .innerJoin(appointment, eq(appointment.id, notificationMessage.appointmentId))
        .innerJoin(patient, eq(patient.id, appointment.patientId))
        .innerJoin(practitioner, eq(practitioner.id, appointment.practitionerId))
        .innerJoin(schema.clinic, eq(schema.clinic.id, notificationMessage.clinicId))
        .innerJoin(whatsappSession, eq(whatsappSession.clinicId, notificationMessage.clinicId))
        .where(
          and(
            inArray(notificationMessage.clinicId, ids),
            eq(linked, "connected"),
            eq(notificationMessage.channel, "whatsapp"),
            eq(notificationMessage.status, "to_send"),
            lt(notificationMessage.attempts, 3),
            lt(notificationMessage.dueAt, new Date(now.getTime() + 1)),
            notExists(db.select({ id: busy.id }).from(busy).where(and(eq(busy.clinicId, notificationMessage.clinicId), eq(busy.status, "sending")))),
          ),
        )
        .orderBy(notificationMessage.dueAt)
        .limit(80);

      const claimed: typeof rows = [];
      const served = new Set<string>();
      for (const m of rows) {
        if (served.has(m.clinicId)) continue;
        const hour = new TZDate(now.getTime(), m.timezone).getHours();
        const mine = and(eq(notificationMessage.id, m.id), eq(notificationMessage.status, "to_send"));
        if (m.templateKey.startsWith("appointment_reminder")) {
          // A reminder that waited past the visit (quiet hours, a link that was down) is of no use.
          if (m.startAt <= now) {
            await db.update(notificationMessage).set({ status: "cancelled" }).where(mine);
            continue;
          }
          if (hour >= 21 || hour < 8) continue;
        }
        if (m.sentTodayDate === localDate(now.getTime(), m.timezone) && m.sentToday >= m.dailyLimit) continue;
        const [consent] = await db
          .select({ optedIn: whatsappConsent.optedIn })
          .from(whatsappConsent)
          .where(and(eq(whatsappConsent.patientId, m.patientId), eq(whatsappConsent.clinicId, m.clinicId)))
          .orderBy(desc(whatsappConsent.createdAt), desc(sql`rowid`))
          .limit(1);
        if (!consent?.optedIn) {
          await db.update(notificationMessage).set({ status: "cancelled" }).where(mine);
          continue;
        }
        const taken = await db.update(notificationMessage).set({ status: "sending", attempts: sql`${notificationMessage.attempts} + 1` }).where(mine).returning({ id: notificationMessage.id });
        if (taken.length) claimed.push(m);
        served.add(m.clinicId);
      }
      return claimed;
    },

    /**
     * What happened to a message the gateway was given. A failed one goes back to the "To send"
     * screen: a number without WhatsApp at once and for good, any other failure after two more
     * automatic tries, 5 and 10 minutes later.
     */
    async settle(r: GatewayResult, now = new Date()) {
      const mine = and(eq(notificationMessage.id, r.id), eq(notificationMessage.clinicId, r.clinicId), eq(notificationMessage.status, "sending"));
      if (!r.ok) {
        const [row] = await db.select({ attempts: notificationMessage.attempts }).from(notificationMessage).where(mine);
        if (!row) return;
        const final = r.error === "not_on_whatsapp";
        await db
          .update(notificationMessage)
          .set({ status: "to_send", errorCode: r.error ?? "send_failed", attempts: final ? 3 : row.attempts, ...(final ? {} : { dueAt: new Date(now.getTime() + row.attempts * 5 * MINUTE) }) })
          .where(mine);
        return;
      }
      const sent = await db
        .update(notificationMessage)
        .set({ status: "sent", sendingMode: "linked", sentAt: now, gatewayMessageId: r.gatewayMessageId ?? null, errorCode: null })
        .where(mine)
        .returning({ id: notificationMessage.id });
      if (!sent.length) return;
      const [{ timezone }] = await db.select({ timezone: schema.clinic.timezone }).from(schema.clinic).where(eq(schema.clinic.id, r.clinicId));
      const today = localDate(now.getTime(), timezone);
      await db
        .update(whatsappSession)
        .set({ sentToday: sql`case when ${whatsappSession.sentTodayDate} = ${today} then ${whatsappSession.sentToday} + 1 else 1 end`, sentTodayDate: today })
        .where(eq(whatsappSession.clinicId, r.clinicId));
    },

    /** WhatsApp says a message we sent reached the phone, or was read. A status never goes backwards. */
    receipt: (r: GatewayReceipt, now = new Date()) =>
      db
        .update(notificationMessage)
        .set(r.status === "read" ? { status: "read", readAt: now, deliveredAt: sql`coalesce(${notificationMessage.deliveredAt}, ${now.getTime()})` } : { status: "delivered", deliveredAt: now })
        .where(and(eq(notificationMessage.clinicId, r.clinicId), eq(notificationMessage.gatewayMessageId, r.id), inArray(notificationMessage.status, r.status === "read" ? ["sent", "delivered"] : ["sent"]))),

    /**
     * A WhatsApp text the clinic's number received. From anyone who is not a patient of that
     * clinic it is dropped and never stored. A stop word ends all messages to the patient, 1
     * confirms their next visit, 2 cancels it when the clinic's cancellation rule allows, and
     * anything else goes to the staff inbox. Handling the same message twice changes nothing.
     */
    async inbound(m: GatewayInbound, now = new Date()) {
      const [who] = await db.select({ id: patient.id }).from(patient).where(and(eq(patient.clinicId, m.clinicId), eq(patient.phone, m.phone)));
      if (!who) return;
      const [next] = await db
        .select({ id: appointment.id, startAt: appointment.startAt, rules: schema.clinic.bookingRules })
        .from(appointment)
        .innerJoin(schema.clinic, eq(schema.clinic.id, appointment.clinicId))
        .where(and(eq(appointment.clinicId, m.clinicId), eq(appointment.patientId, who.id), inArray(appointment.status, ["pending", "confirmed"]), gt(appointment.startAt, now)))
        .orderBy(appointment.startAt)
        .limit(1);

      // The opening message a patient sends from the booking page, so that our number is not a stranger: nothing to do.
      if (/\bRDV-[0-9A-F]{6}\b/i.test(m.text)) return;
      const word = m.text.trim().toLowerCase().replace(/[.!?؟]+$/, "");
      let kind: "opt_out" | "confirm" | "cancel" | "inbox" = STOP_WORDS.has(word) ? "opt_out" : word === "1" ? "confirm" : word === "2" ? "cancel" : "inbox";
      const tooLate = next && next.startAt.getTime() - now.getTime() < next.rules.cancelCutoffMinutes * MINUTE;
      if ((kind === "confirm" || kind === "cancel") && (!next || (kind === "cancel" && tooLate))) kind = "inbox";

      const stored = await db
        .insert(inboundMessage)
        // The text is kept only when a person has to read it.
        .values({ id: `${m.clinicId}:${m.id}`, clinicId: m.clinicId, patientId: who.id, appointmentId: next?.id ?? null, senderPhone: m.phone, body: kind === "inbox" ? m.text : null, handledAs: kind, resolvedAt: kind === "inbox" ? null : now })
        .onConflictDoNothing()
        .returning({ id: inboundMessage.id });
      if (!stored.length) return;

      const scoped = clinicDb(db, m.clinicId);
      if (kind === "opt_out") {
        await db.insert(whatsappConsent).values({ clinicId: m.clinicId, patientId: who.id, optedIn: false, source: "opt_out_reply" });
        await db
          .update(notificationMessage)
          .set({ status: "cancelled" })
          .where(and(eq(notificationMessage.clinicId, m.clinicId), eq(notificationMessage.patientId, who.id), eq(notificationMessage.status, "to_send")));
      } else if (kind === "confirm" && next) {
        await db.update(appointment).set({ patientConfirmedAt: now }).where(eq(appointment.id, next.id));
      } else if (kind === "cancel" && next) {
        await scoped.appointments.setStatus(next.id, "cancelled_by_patient", { type: "patient" });
        await scoped.notifications.cancelled(next.id);
      }
    },

    /** The reworded texts of the clinics the gateway is about to send for. */
    templates: (clinicIds: string[]) =>
      clinicIds.length
        ? db
            .select({ clinicId: notificationTemplate.clinicId, key: notificationTemplate.key, locale: notificationTemplate.locale, body: notificationTemplate.body })
            .from(notificationTemplate)
            .where(and(inArray(notificationTemplate.clinicId, clinicIds.slice(0, 80)), eq(notificationTemplate.channel, "whatsapp")))
        : [],

    /** Who to warn when a clinic's link ends. */
    ownerEmails: async (clinicId: string) =>
      (
        await db
          .select({ email: schema.user.email })
          .from(schema.member)
          .innerJoin(schema.user, eq(schema.user.id, schema.member.userId))
          .where(and(eq(schema.member.organizationId, clinicId), eq(schema.member.role, "owner")))
      ).map((r) => r.email),
  };
}
