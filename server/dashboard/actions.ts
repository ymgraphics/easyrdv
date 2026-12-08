"use server";

import { TZDate } from "@date-fns/tz";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { BookingError, clinicDb } from "../db/scoped";
import type { SetupResult } from "../setup/actions";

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
    await scoped.appointments.book({
      practitionerId: practitioner.id,
      serviceId: input.data.serviceId,
      patientId: patient.id,
      startAt: new Date(startAt.getTime()),
      status: "confirmed",
      source: input.data.walkIn ? "walk_in" : "staff",
      firstVisit: !known,
      actor: { type: "user", userId: user.id },
    });
  } catch (e) {
    return fail(e instanceof BookingError && e.code === "slot_taken" ? "slotTaken" : "invalidAppointment");
  }
  return redirect({ href: { pathname: "/dashboard/calendar", query: { week: input.data.date } }, locale });
}
