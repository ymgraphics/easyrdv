"use server";

import { TZDate } from "@date-fns/tz";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import { STAFF_MOVES } from "@/lib/views";
import { requireClinic } from "../auth/session";
import { newManageLink } from "../booking/queries";
import { db } from "../db/client";
import { BookingError, clinicDb } from "../db/scoped";
import type { SetupResult } from "../setup/actions";

// The only status changes the Today screen may ask for.
const statusChange = z.object({ id: z.string().uuid(), status: z.enum(["confirmed", "checked_in", "completed", "no_show", "cancelled_by_clinic"]) });

export async function setAppointmentStatus(id: string, status: string) {
  const { user, clinic } = await requireClinic(await getLocale());
  const input = statusChange.safeParse({ id, status });
  if (!input.success) return { ok: false };
  // shortcut: every clinic role may do this, restrict practitioners to their own visits when the Team screen lands
  const scoped = clinicDb(db, clinic.id);
  const current = await scoped.appointments.byId(input.data.id);
  // Only the next steps of a visit are allowed: a cancelled visit cannot be checked in, and so on.
  if (!current || !STAFF_MOVES[current.status]?.includes(input.data.status)) return { ok: false };
  const ok = await scoped.appointments.setStatus(input.data.id, input.data.status, { type: "user", userId: user.id });
  if (ok && input.data.status === "cancelled_by_clinic") await scoped.notifications.cancelled(input.data.id);
  if (ok && input.data.status === "confirmed") await scoped.notifications.enqueue(input.data.id, "appointment_confirmed");
  return { ok };
}

/** The same change, for the forms on the appointment's own page. */
export async function changeStatus(form: FormData): Promise<SetupResult> {
  const { ok } = await setAppointmentStatus(String(form.get("id")), String(form.get("status")));
  return ok ? { ok: true } : { ok: false, error: "statusRefused" };
}

/** Development only: fills an empty clinic with example patients and a day of appointments. */
export async function addSampleData() {
  if (!import.meta.env.DEV) return;
  const { user, clinic } = await requireClinic(await getLocale());
  const scoped = clinicDb(db, clinic.id);
  if ((await scoped.appointments.recent()).length) return;

  const [doctor] = await scoped.practitioners.list();
  const services = await Promise.all([
    scoped.services.create({ name: { fr: "Consultation", ar: "استشارة", en: "Consultation" }, durationMinutes: 30, priceMinor: 30000 }),
    scoped.services.create({ name: { fr: "Suivi", ar: "متابعة", en: "Follow-up" }, durationMinutes: 30, priceMinor: 20000 }),
  ]);
  const people = ["Youssef El Amrani", "Salma Bennani", "Hamza Tazi", "Nadia Chraibi", "Omar Lahlou", "Imane Fassi", "Karim Idrissi", "Zineb Alaoui"];
  const patients = await Promise.all(
    people.map((fullName, i) =>
      scoped.patients.create({ fullName, phone: `+2126610000${10 + i}`, whatsappConsent: i % 4 === 3 ? undefined : { wording: "sample" } }),
    ),
  );

  const halfHour = 30 * 60_000;
  const base = Math.floor(Date.now() / halfHour) * halfHour;
  const plan = [
    [-4, "completed"],
    [-3, "completed"],
    [-2, "no_show"],
    [-1, "checked_in"],
    [0, "confirmed"],
    [1, "confirmed"],
    [2, "pending"],
    [3, "confirmed"],
  ] as const;
  const actor = { type: "user", userId: user.id } as const;
  for (const [i, [steps, status]] of plan.entries()) {
    const id = await scoped.appointments.book({
      practitionerId: doctor.id,
      serviceId: services[i % services.length],
      patientId: patients[i],
      startAt: new Date(base + steps * halfHour),
      status: status === "pending" ? "pending" : "confirmed",
      source: i % 3 === 0 ? "staff" : "public_link",
      firstVisit: i % 3 === 0,
      actor,
    });
    if (status !== "pending" && status !== "confirmed") await scoped.appointments.setStatus(id, status, actor);
  }
}

const fail = (error: string): SetupResult => ({ ok: false, error });

const appointmentSchema = z.object({
  serviceId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5][05]$/), // 5-minute steps
  name: z.string().trim().max(80),
  phone: z.string().trim().min(1).max(24),
  walkIn: z.literal("on").optional(),
});

/**
 * A booking made by the clinic, for a phone call or a walk-in. Any member may book. The public
 * rules (opening hours, notice, limit per patient) do not apply: the clinic decides. Two visits
 * at the same time are still refused by the database.
 */
export async function createAppointment(form: FormData): Promise<SetupResult> {
  const locale = (await getLocale()) as "fr" | "ar" | "en";
  const { clinic, user } = await requireClinic(locale);
  const input = appointmentSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidAppointment");
  const scoped = clinicDb(db, clinic.id);

  const [y, m, d] = input.data.date.split("-").map(Number);
  const [h, min] = input.data.time.split(":").map(Number);
  const startAt = new TZDate(y, m - 1, d, h, min, clinic.timezone);
  // A walk-in may be entered a little late, but not days after.
  if (Number.isNaN(startAt.getTime()) || startAt.getTime() < Date.now() - 86_400_000) return fail("invalidAppointment");

  // shortcut: read as Moroccan without a country code, same limit as the booking page
  const phone = parsePhoneNumberFromString(input.data.phone, "MA");
  if (!phone?.isValid()) return fail("invalidPhone");

  // shortcut: the first active practitioner, add a picker with the Team screen
  const [services, practitioners, patients] = await Promise.all([scoped.services.list(), scoped.practitioners.list(), scoped.patients.list()]);
  const practitioner = practitioners.find((p) => p.active);
  if (!practitioner || !services.some((s) => s.id === input.data.serviceId)) return fail("invalidAppointment");

  // shortcut: scans the patient list for the number, add a lookup by phone if clinics pass a few thousand patients
  const known = patients.find((p) => p.phone === phone.number);
  if (!known && input.data.name.length < 2) return fail("nameNeeded");
  const patient = await scoped.patients.byPhone({ fullName: known?.name ?? input.data.name, phone: phone.number, locale });

  try {
    const id = await scoped.appointments.book({
      practitionerId: practitioner.id,
      serviceId: input.data.serviceId,
      patientId: patient.id,
      startAt: new Date(startAt.getTime()),
      status: "confirmed",
      source: input.data.walkIn ? "walk_in" : "staff",
      firstVisit: !known,
      ...(await newManageLink()).stored,
      actor: { type: "user", userId: user.id },
    });
    // Only reaches a patient who agreed to WhatsApp messages on an earlier booking.
    await scoped.notifications.booked(id);
  } catch (e) {
    return fail(e instanceof BookingError && e.code === "slot_taken" ? "slotTaken" : "invalidAppointment");
  }
  return redirect({ href: { pathname: "/dashboard/calendar", query: { week: input.data.date } }, locale });
}
