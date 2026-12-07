"use server";

import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import { daySlots, localDate } from "@/lib/slots";
import { BookingError } from "../db/scoped";
import type { LOCALES } from "../db/schema";
import { bookingContext, canCancel, hashToken, managedAppointment, newToken } from "./queries";

// Each value is a key under "booking.errors" in the translation files.
export type BookingState = { error: string; values: Record<string, string> } | undefined;

const bookingSchema = z.object({
  slug: z.string().max(40),
  serviceId: z.string().uuid(),
  startAt: z.coerce.number().int().positive(),
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(1).max(24),
  firstVisit: z.literal("on").optional(),
  privacy: z.literal("on"),
  whatsapp: z.literal("on").optional(),
  // Honeypot: hidden from people, so only a script fills it.
  website: z.string().max(0).optional(),
});

export async function bookAppointment(_: BookingState, form: FormData): Promise<BookingState> {
  const locale = (await getLocale()) as (typeof LOCALES)[number];
  // The typed values go back with an error, so the patient does not type them again.
  const values = Object.fromEntries(["name", "phone", "firstVisit", "privacy", "whatsapp"].map((k) => [k, String(form.get(k) ?? "").slice(0, 80)]));
  const fail = (error: string): BookingState => ({ error, values });
  const input = bookingSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalid");

  const ctx = await bookingContext(input.data.slug);
  const service = ctx?.services.find((s) => s.id === input.data.serviceId);
  if (!ctx || !service || !ctx.practitioner) return fail("failed");
  const { clinic, scoped, practitioner } = ctx;

  // shortcut: numbers typed without a country code are read as Moroccan, add a country picker
  // (and a clinic country setting) when a clinic outside Morocco signs up
  const phone = parsePhoneNumberFromString(input.data.phone, "MA");
  if (!phone?.isValid()) return fail("invalidPhone");

  // Never trust the time the browser sends: it must still be one of the free slots.
  const start = input.data.startAt;
  const availability = await scoped.availability(practitioner.id, new Date(start), new Date(start));
  const free = daySlots(localDate(start, clinic.timezone), clinic.timezone, availability, service, clinic.bookingRules, Date.now());
  if (!free.includes(start)) return fail("slotTaken");

  const patient = await scoped.patients.byPhone({ fullName: input.data.name, phone: phone.number, locale });
  if (patient.blocked) return fail("blocked");
  if ((await scoped.patients.activeCount(patient.id)) >= clinic.bookingRules.maxActivePerPatient) return fail("tooMany");

  const token = newToken();
  try {
    await scoped.appointments.book({
      practitionerId: practitioner.id,
      serviceId: service.id,
      patientId: patient.id,
      startAt: new Date(start),
      status: clinic.bookingRules.autoConfirm && !service.needsApproval ? "confirmed" : "pending",
      source: "public_link",
      firstVisit: !!input.data.firstVisit,
      manageTokenHash: await hashToken(token),
      actor: { type: "patient" },
    });
  } catch (e) {
    return fail(e instanceof BookingError && e.code === "slot_taken" ? "slotTaken" : "failed");
  }
  const t = await getTranslations("booking");
  await scoped.patients.recordConsent(patient.id, !!input.data.whatsapp, t("consent.whatsapp"));
  return redirect({ href: `/${clinic.slug}/manage/${token}`, locale });
}

export async function cancelAppointment(slug: string, token: string) {
  const found = await managedAppointment(String(slug), String(token));
  if (!found) notFound();
  if (canCancel(found.appointment, found.clinic.bookingRules, Date.now())) {
    await found.scoped.appointments.setStatus(found.appointment.id, "cancelled_by_patient", { type: "patient" });
  }
  return redirect({ href: `/${found.clinic.slug}/manage/${token}`, locale: await getLocale() });
}
