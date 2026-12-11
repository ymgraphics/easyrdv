// Application tables. Better Auth's own tables (user, session, account, verification,
// organization, member, invitation, rate_limit) are generated into ./auth-schema.ts.
// A clinic IS a Better Auth organization: clinic.id equals organization.id, and member.role
// holds owner | practitioner | staff.
//
// Conventions: ids are random UUID strings; every timestamp is UTC milliseconds;
// every clinic-owned table carries clinic_id and is only reached through the scoped data layer.
import { sql } from "drizzle-orm";
import { organization, user } from "./auth-schema";
import { blob, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const id = () => text().primaryKey().$defaultFn(() => crypto.randomUUID());
const ts = () => integer({ mode: "timestamp_ms" });
const createdAt = () => ts().notNull().default(sql`(unixepoch() * 1000)`);
const clinicId = () => text().notNull().references(() => clinic.id, { onDelete: "cascade" });
const json = <T>() => text({ mode: "json" }).$type<T>();

export * from "./auth-schema";

export const LOCALES =["fr", "ar", "en"] as const;
type Locale = (typeof LOCALES)[number];
type PerLocale = Partial<Record<Locale, string>>;

export const APPOINTMENT_STATUSES = [
  "pending", "confirmed", "checked_in", "completed",
  "cancelled_by_patient", "cancelled_by_clinic", "no_show", "rescheduled",
] as const;
// Statuses that occupy the practitioner's time. Only these keep rows in appointment_slot.
export const ACTIVE_STATUSES = ["pending", "confirmed", "checked_in"] as const;
export const APPOINTMENT_SOURCES = ["public_link", "qr_code", "widget", "staff", "walk_in"] as const;
export const CHANNELS = ["whatsapp", "email"] as const;

export type BookingRules = {
  slotStepMinutes: number; // multiple of 5
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  maxPerDay: number | null;
  maxActivePerPatient: number;
  autoConfirm: boolean;
  cancelCutoffMinutes: number;
  rescheduleCutoffMinutes: number;
};

export const clinic = sqliteTable("clinic", {
  id: text().primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  name: text().notNull(),
  slug: text().notNull().unique(),
  timezone: text().notNull().default("Africa/Casablanca"), // IANA
  defaultLocale: text({ enum: LOCALES }).notNull().default("fr"),
  enabledLocales: json<Locale[]>().notNull(),
  currency: text().notNull().default("MAD"),
  address: text(),
  latitude: real(),
  longitude: real(),
  phone: text(),
  branding: json<Record<string, unknown>>().notNull(), // validated with Zod in Phase 6
  brandingPrevious: json<Record<string, unknown>>(), // one-click undo
  bookingRules: json<BookingRules>().notNull(),
  privacyPolicy: json<PerLocale>(),
  messageSwitches: json<Record<string, boolean>>(), // WhatsApp message types turned on or off; missing means the default
  retentionMonths: integer().notNull().default(36),
  customDomain: text().unique(),
  status: text({ enum: ["active", "suspended"] }).notNull().default("active"),
  createdAt: createdAt(),
});

export const practitioner = sqliteTable("practitioner", {
  id: id(),
  clinicId: clinicId(),
  userId: text().references(() => user.id, { onDelete: "set null" }), // optional login for this practitioner
  displayName: text().notNull(),
  title: text(),
  specialty: text(),
  photoKey: text(), // R2 object key
  bio: json<PerLocale>(),
  active: integer({ mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
}, (t) => [index("practitioner_clinic").on(t.clinicId)]);

export const service = sqliteTable("service", {
  id: id(),
  clinicId: clinicId(),
  name: json<PerLocale>().notNull(),
  durationMinutes: integer().notNull(), // multiple of 5
  bufferBeforeMinutes: integer().notNull().default(0),
  bufferAfterMinutes: integer().notNull().default(0),
  priceMinor: integer(), // in the currency's minor unit, null = no price
  colour: text(),
  bookableOnline: integer({ mode: "boolean" }).notNull().default(true),
  needsApproval: integer({ mode: "boolean" }).notNull().default(false),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("service_clinic").on(t.clinicId)]);

// Weekly hours. Several rows per weekday are allowed; the gap between two rows is a break.
export const weeklyHours = sqliteTable("weekly_hours", {
  id: id(),
  clinicId: clinicId(),
  practitionerId: text().notNull().references(() => practitioner.id, { onDelete: "cascade" }),
  weekday: integer().notNull(), // 0 = Sunday
  startMinute: integer().notNull(), // minutes from midnight, clinic local time
  endMinute: integer().notNull(),
}, (t) => [index("weekly_hours_practitioner").on(t.practitionerId, t.weekday)]);

// Time off and holidays as local date ranges. practitionerId null = the whole clinic is closed.
export const timeOff = sqliteTable("time_off", {
  id: id(),
  clinicId: clinicId(),
  practitionerId: text().references(() => practitioner.id, { onDelete: "cascade" }),
  startDate: text().notNull(), // YYYY-MM-DD, clinic local
  endDate: text().notNull(), // inclusive
  reason: text(),
}, (t) => [index("time_off_clinic").on(t.clinicId, t.startDate)]);

export const patient = sqliteTable("patient", {
  id: id(),
  clinicId: clinicId(),
  fullName: text().notNull(),
  phone: text().notNull(), // E.164
  email: text(),
  dateOfBirth: text(), // YYYY-MM-DD
  gender: text({ enum: ["female", "male"] }),
  locale: text({ enum: LOCALES }).notNull().default("fr"),
  tags: json<string[]>(),
  blocked: integer({ mode: "boolean" }).notNull().default(false),
  privateNoteEnc: text(), // AES-GCM, key from the environment
  anonymisedAt: ts(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("patient_clinic_phone").on(t.clinicId, t.phone)]);

// Append-only consent history. The latest row per patient is the current state.
export const whatsappConsent = sqliteTable("whatsapp_consent", {
  id: id(),
  clinicId: clinicId(),
  patientId: text().notNull().references(() => patient.id, { onDelete: "cascade" }),
  optedIn: integer({ mode: "boolean" }).notNull(),
  source: text({ enum: ["booking_form", "staff", "opt_out_reply"] }).notNull(),
  wording: text(), // exact text shown to the patient
  createdAt: createdAt(),
}, (t) => [index("consent_patient").on(t.patientId, t.createdAt)]);

export const appointment = sqliteTable("appointment", {
  id: id(),
  clinicId: clinicId(),
  practitionerId: text().notNull().references(() => practitioner.id),
  serviceId: text().notNull().references(() => service.id),
  patientId: text().notNull().references(() => patient.id, { onDelete: "cascade" }),
  startAt: ts().notNull(),
  endAt: ts().notNull(),
  status: text({ enum: APPOINTMENT_STATUSES }).notNull(),
  source: text({ enum: APPOINTMENT_SOURCES }).notNull(),
  sourceTag: text(), // instagram, facebook, google, poster…
  reason: text(), // optional, short, never sent on WhatsApp
  firstVisit: integer({ mode: "boolean" }),
  priceMinorSnapshot: integer(),
  manageTokenHash: text().unique(), // SHA-256 of the random token in the manage link
  manageTokenExpiresAt: ts(),
  manageNonce: text(), // the manage link is rebuilt from this and a server secret, so messages can carry it
  patientConfirmedAt: ts(), // patient replied 1 to the reminder
  needsCall: integer({ mode: "boolean" }).notNull().default(false), // notification failed for good
  internalNote: text(),
  cancellationReason: text(),
  rescheduledFromId: text(),
  createdAt: createdAt(),
}, (t) => [
  index("appointment_clinic_start").on(t.clinicId, t.startAt),
  index("appointment_practitioner_start").on(t.practitionerId, t.startAt),
  index("appointment_patient").on(t.patientId),
]);

// Makes double booking impossible at the database level (replaces the Postgres exclusion
// constraint). Each active appointment owns one row per 5-minute unit it occupies, buffers
// included. The primary key rejects any overlap, and the rows are written in the same atomic
// batch as the appointment. A 5-minute hold on the booking page is the same rows with
// appointmentId null and holdExpiresAt set.
export const appointmentSlot = sqliteTable("appointment_slot", {
  practitionerId: text().notNull().references(() => practitioner.id, { onDelete: "cascade" }),
  slotStart: ts().notNull(), // aligned to 5 minutes
  clinicId: clinicId(),
  appointmentId: text().references(() => appointment.id, { onDelete: "cascade" }),
  holdToken: text(),
  holdExpiresAt: ts(),
}, (t) => [
  primaryKey({ columns: [t.practitionerId, t.slotStart] }),
  index("slot_appointment").on(t.appointmentId),
  index("slot_hold_expiry").on(t.holdExpiresAt),
]);

export const appointmentEvent = sqliteTable("appointment_event", {
  id: id(),
  clinicId: clinicId(),
  appointmentId: text().notNull().references(() => appointment.id, { onDelete: "cascade" }),
  fromStatus: text({ enum: APPOINTMENT_STATUSES }),
  toStatus: text({ enum: APPOINTMENT_STATUSES }).notNull(),
  actorType: text({ enum: ["user", "patient", "system"] }).notNull(),
  actorUserId: text(),
  createdAt: createdAt(),
}, (t) => [index("event_appointment").on(t.appointmentId, t.createdAt)]);

// Only a clinic's edited texts are stored. Default texts ship in the translation files.
export const notificationTemplate = sqliteTable("notification_template", {
  id: id(),
  clinicId: clinicId(),
  key: text().notNull(), // appointment_confirmed, appointment_reminder…
  locale: text({ enum: LOCALES }).notNull(),
  channel: text({ enum: CHANNELS }).notNull(),
  body: text().notNull(),
  enabled: integer({ mode: "boolean" }).notNull().default(true),
}, (t) => [uniqueIndex("template_unique").on(t.clinicId, t.key, t.locale, t.channel)]);

// The outbox. A row is written in the same batch as the appointment change; the scheduled
// worker sends rows whose dueAt has passed.
export const notificationMessage = sqliteTable("notification_message", {
  id: id(),
  clinicId: clinicId(),
  appointmentId: text().references(() => appointment.id, { onDelete: "cascade" }),
  patientId: text().references(() => patient.id, { onDelete: "cascade" }),
  recipientUserId: text(), // for staff alerts
  channel: text({ enum: CHANNELS }).notNull(),
  templateKey: text().notNull(),
  locale: text({ enum: LOCALES }).notNull(),
  sendingMode: text({ enum: ["linked", "tap_to_send", "email"] }).notNull(),
  status: text({
    enum: ["scheduled", "to_send", "sending", "sent", "delivered", "read", "failed", "cancelled", "skipped"],
  }).notNull(),
  idempotencyKey: text().notNull().unique(),
  dueAt: ts().notNull(),
  attempts: integer().notNull().default(0),
  gatewayMessageId: text(),
  errorCode: text(),
  sentAt: ts(),
  deliveredAt: ts(),
  readAt: ts(),
  createdAt: createdAt(),
}, (t) => [
  index("message_due").on(t.status, t.dueAt),
  index("message_appointment").on(t.appointmentId),
  index("message_clinic").on(t.clinicId, t.createdAt),
]);

export const inboundMessage = sqliteTable("inbound_message", {
  id: id(),
  clinicId: clinicId(),
  patientId: text().references(() => patient.id, { onDelete: "cascade" }),
  appointmentId: text().references(() => appointment.id, { onDelete: "set null" }),
  senderPhone: text().notNull(),
  body: text(),
  handledAs: text({ enum: ["confirm", "cancel", "opt_out", "inbox"] }).notNull(),
  resolvedAt: ts(), // staff marked it done in the inbox
  createdAt: createdAt(),
}, (t) => [index("inbound_clinic").on(t.clinicId, t.createdAt)]);

export const whatsappSession = sqliteTable("whatsapp_session", {
  clinicId: text().primaryKey().references(() => clinic.id, { onDelete: "cascade" }),
  sendingMode: text({ enum: ["tap_to_send", "linked"] }).notNull().default("tap_to_send"),
  linkedNumber: text(),
  connectionStatus: text({ enum: ["unlinked", "linking", "connected", "disconnected", "banned"] })
    .notNull().default("unlinked"),
  credentialsEnc: text(), // unused: the gateway keeps the credentials, encrypted, on its own disk
  linkQr: text(), // the code to scan while linking; it lets a phone link itself to us, nothing more
  riskAcknowledgedAt: ts(),
  riskAcknowledgedBy: text(),
  lastSeenAt: ts(),
  dailyLimit: integer().notNull().default(150),
  sentToday: integer().notNull().default(0),
  sentTodayDate: text(), // clinic local date the counter belongs to
});

// Anonymous booking-page events. No cookies and no IP address: sessionHash rotates daily.
export const funnelEvent = sqliteTable("funnel_event", {
  id: id(),
  clinicId: clinicId(),
  step: text({ enum: ["page_view", "service_chosen", "slot_chosen", "details_entered", "booked"] }).notNull(),
  sessionHash: text().notNull(),
  source: text({ enum: APPOINTMENT_SOURCES }),
  sourceTag: text(),
  createdAt: createdAt(),
}, (t) => [
  index("funnel_clinic").on(t.clinicId, t.createdAt),
  // One row per visitor, step and day: a reload or the back button counts once.
  uniqueIndex("funnel_once").on(t.clinicId, t.sessionHash, t.step),
]);

// A clinic's logo and cover, a few hundred kilobytes at most, already resized by the browser.
// shortcut: kept in D1 next to the rest, move to R2 when practitioner photos or galleries arrive
export const clinicImage = sqliteTable("clinic_image", {
  clinicId: clinicId(),
  kind: text({ enum: ["logo", "cover"] }).notNull(),
  contentType: text().notNull(),
  data: blob({ mode: "buffer" }).notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.clinicId, t.kind] })]);

// clinicId is null for platform-level actions.
export const auditLog = sqliteTable("audit_log", {
  id: id(),
  clinicId: text().references(() => clinic.id, { onDelete: "cascade" }),
  actorUserId: text(),
  action: text().notNull(), // login, export, delete, role_change, patient_view…
  entityType: text(),
  entityId: text(),
  ipAddress: text(),
  createdAt: createdAt(),
}, (t) => [index("audit_clinic").on(t.clinicId, t.createdAt)]);
