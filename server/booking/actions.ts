"use server";

import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import { daySlots, localDate } from "@/lib/slots";
import { recordStep, sourceTagOf } from "../analytics/funnel";
import { BookingError } from "../db/scoped";
import type { LOCALES } from "../db/schema";
import { env } from "cloudflare:workers";
import { headers } from "next/headers";
import { db } from "../db/client";
import { allow } from "../db/limit";
import { bookingContext, canCancel, canReschedule, hashToken, managedAppointment, newManageLink } from "./queries";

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
  holdToken: z.union([z.literal(""), z.string().uuid()]).optional(),
  src: z.string().max(32).optional(),
});

export async function bookAppointment(_: BookingState, form: FormData): Promise<BookingState> {
  const locale = (await getLocale()) as (typeof LOCALES)[number];
  // The typed values go back with an error, so the patient does not type them again.
  const values = Object.fromEntries(["name", "phone", "firstVisit", "privacy", "whatsapp"].map((k) => [k, String(form.get(k) ?? "").slice(0, 80)]));
  const fail = (error: string): BookingState => ({ error, values });
  const input = bookingSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalid");
  if (!(await withinLimit("book", 10))) return fail("tooFast");

  const ctx = await bookingContext(input.data.slug);
  const service = ctx?.services.find((s) => s.id === input.data.serviceId);
  if (!ctx || !service || !ctx.practitioner) return fail("failed");
  const { clinic, scoped, practitioner } = ctx;
  const sourceTag = sourceTagOf(input.data.src);
  await recordStep(clinic.id, "details_entered", sourceTag);

  // shortcut: numbers typed without a country code are read as Moroccan, add a country picker
  // (and a clinic country setting) when a clinic outside Morocco signs up
  const phone = parsePhoneNumberFromString(input.data.phone, "MA");
  if (!phone?.isValid()) return fail("invalidPhone");

  // Never trust the time the browser sends: it must still be one of the free slots.
  const start = input.data.startAt;
  const holdToken = input.data.holdToken || undefined;
  const availability = await scoped.availability(practitioner.id, new Date(start), new Date(start), { holdToken });
  const free = daySlots(localDate(start, clinic.timezone), clinic.timezone, availability, service, clinic.bookingRules, Date.now());
  if (!free.includes(start)) return fail("slotTaken");

  const patient = await scoped.patients.byPhone({ fullName: input.data.name, phone: phone.number, locale });
  if (patient.blocked) return fail("blocked");
  if ((await scoped.patients.activeCount(patient.id)) >= clinic.bookingRules.maxActivePerPatient) return fail("tooMany");

  const { token, stored } = await newManageLink();
  let booked: string;
  try {
    booked = await scoped.appointments.book({
      practitionerId: practitioner.id,
      serviceId: service.id,
      patientId: patient.id,
      startAt: new Date(start),
      status: clinic.bookingRules.autoConfirm && !service.needsApproval ? "confirmed" : "pending",
      source: "public_link",
      sourceTag,
      firstVisit: !!input.data.firstVisit,
      ...stored,
      holdToken,
      actor: { type: "patient" },
    });
  } catch (e) {
    return fail(e instanceof BookingError && e.code === "slot_taken" ? "slotTaken" : "failed");
  }
  const t = await getTranslations("booking");
  await scoped.patients.recordConsent(patient.id, !!input.data.whatsapp, t("consent.whatsapp"));
  await recordStep(clinic.id, "booked", sourceTag);
  await scoped.notifications.booked(booked);
  return redirect({ href: `/${clinic.slug}/manage/${token}`, locale });
}

export async function cancelAppointment(slug: string, token: string) {
  const found = await managedAppointment(String(slug), String(token));
  if (!found) notFound();
  if (canCancel(found.appointment, found.clinic.bookingRules, Date.now()) && (await withinLimit("manage", 20))) {
    await found.scoped.appointments.setStatus(found.appointment.id, "cancelled_by_patient", { type: "patient" });
    await found.scoped.notifications.cancelled(found.appointment.id);
  }
  return redirect({ href: `/${found.clinic.slug}/manage/${token}`, locale: await getLocale() });
}

/**
 * Counts this call against the visitor's address, in 10-minute windows. The address is stored
 * only as a salted hash. Without a Cloudflare address (local development) everyone shares one bucket.
 */
async function withinLimit(kind: "book" | "hold" | "manage", max: number) {
  const ip = (await headers()).get("cf-connecting-ip") ?? "local";
  return allow(db, `booking:${kind}:${await hashToken(`${env.BETTER_AUTH_SECRET}:${ip}`)}`, max, 10 * 60_000);
}

const holdSchema = z.object({
  slug: z.string().max(40),
  serviceId: z.string().uuid(),
  startAt: z.number().int().positive(),
  previous: z.string().uuid().optional(),
});

/**
 * Keeps a time for 5 minutes while the patient types their details. "previous" is the hold this
 * browser already placed, for example before a reload; it is released first.
 */
export async function holdSlot(slug: string, serviceId: string, startAt: number, previous?: string): Promise<{ token?: string }> {
  const input = holdSchema.safeParse({ slug, serviceId, startAt, previous });
  if (!input.success || !(await withinLimit("hold", 40))) return {};
  const ctx = await bookingContext(input.data.slug);
  const service = ctx?.services.find((s) => s.id === input.data.serviceId);
  if (!ctx || !service || !ctx.practitioner) return {};
  const { clinic, scoped, practitioner } = ctx;
  if (input.data.previous) await scoped.holds.release(input.data.previous);

  // Only a time the page really offers can be held.
  const at = new Date(input.data.startAt);
  const free = daySlots(localDate(input.data.startAt, clinic.timezone), clinic.timezone, await scoped.availability(practitioner.id, at, at), service, clinic.bookingRules, Date.now());
  if (!free.includes(input.data.startAt)) return {};
  return { token: await scoped.holds.place(practitioner.id, service.id, at) };
}

export async function rescheduleAppointment(slug: string, token: string, startAt: number) {
  const found = await managedAppointment(String(slug), String(token));
  if (!found) notFound();
  const { clinic, scoped, appointment } = found;
  const back = { pathname: `/${clinic.slug}`, query: { reschedule: token, taken: "1" } };
  const locale = await getLocale();
  const start = Number(startAt);
  const service = (await scoped.services.list()).find((s) => s.id === appointment.serviceId);
  if (!service || !Number.isSafeInteger(start) || !canReschedule(appointment, clinic.bookingRules, Date.now()) || !(await withinLimit("manage", 20))) {
    return redirect({ href: back, locale });
  }
  const availability = await scoped.availability(appointment.practitionerId, new Date(start), new Date(start), { appointmentId: appointment.id });
  const free = daySlots(localDate(start, clinic.timezone), clinic.timezone, availability, service, clinic.bookingRules, Date.now());
  if (!free.includes(start)) return redirect({ href: back, locale });
  try {
    const moved = await scoped.appointments.reschedule(appointment.id, new Date(start), { type: "patient" });
    await scoped.notifications.rescheduled(appointment.id, moved);
  } catch {
    return redirect({ href: back, locale });
  }
  return redirect({ href: `/${clinic.slug}/manage/${token}`, locale });
}
