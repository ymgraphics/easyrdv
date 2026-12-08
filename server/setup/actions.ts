"use server";

import { getLocale } from "next-intl/server";
import { z } from "zod";
import { MESSAGE_KEYS, unknownVariables } from "@/lib/messages";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { clinicDb } from "../db/scoped";

// "error" is a key under "setup.errors" in the translation files.
export type SetupResult = { ok: true } | { ok: false; error: string };
const fail = (error: string): SetupResult => ({ ok: false, error });
const done: SetupResult = { ok: true };

/** The signed-in member's clinic, or nothing when their role may not change the clinic's setup. */
async function editor() {
  const locale = (await getLocale()) as "fr" | "ar" | "en";
  const { clinic, role } = await requireClinic(locale);
  // shortcut: owners and staff edit everything here, give practitioners their own hours when the Team screen lands
  if (role !== "owner" && role !== "staff") return;
  return { locale, scoped: clinicDb(db, clinic.id) };
}

// shortcut: the first active practitioner owns the week, same limit as the booking page
const firstPractitioner = async (scoped: ReturnType<typeof clinicDb>) => (await scoped.practitioners.list()).find((p) => p.active);

const fiveMinutes = z.coerce.number().int().multipleOf(5);
const idOnly = z.object({ id: z.string().uuid() });
const serviceSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(60),
  durationMinutes: fiveMinutes.min(5).max(480),
  bufferAfterMinutes: fiveMinutes.min(0).max(120),
  price: z.union([z.literal(""), z.coerce.number().min(0).max(1_000_000)]),
  bookableOnline: z.literal("on").optional(),
});

export async function saveService(form: FormData): Promise<SetupResult> {
  const who = await editor();
  if (!who) return fail("forbidden");
  const input = serviceSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidService");
  const { id, name, price, bookableOnline, ...rest } = input.data;

  // The name typed here is the name in the language the dashboard is shown in; other languages are kept.
  const existing = id ? (await who.scoped.services.list()).find((s) => s.id === id) : undefined;
  if (id && !existing) return fail("notFound");
  const values = {
    ...rest,
    name: { ...existing?.name, [who.locale]: name },
    priceMinor: price === "" ? null : Math.round(price * 100),
    bookableOnline: !!bookableOnline,
  };
  if (id) await who.scoped.services.update(id, values);
  else await who.scoped.services.create(values);
  return done;
}

export async function removeService(form: FormData): Promise<SetupResult> {
  const who = await editor();
  if (!who) return fail("forbidden");
  const input = idOnly.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("notFound");
  const result = await who.scoped.services.remove(input.data.id);
  return result === "removed" ? done : fail(result === "in_use" ? "serviceInUse" : "notFound");
}

const clock = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Reads the week form: for each weekday up to two ranges, named d<weekday>_<0|1>_start and _end. */
export async function saveHours(form: FormData): Promise<SetupResult> {
  const who = await editor();
  if (!who) return fail("forbidden");
  const rows: { weekday: number; startMinute: number; endMinute: number }[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    let previousEnd = 0;
    for (const part of [0, 1]) {
      const [start, end] = ["start", "end"].map((edge) => String(form.get(`d${weekday}_${part}_${edge}`) ?? ""));
      if (!start && !end) continue;
      const [from, to] = [start, end].map((value) => {
        const m = clock.exec(value);
        return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
      });
      if (!(from < to) || from % 5 || to % 5 || from < previousEnd) return fail("invalidHours");
      rows.push({ weekday, startMinute: from, endMinute: to });
      previousEnd = to;
    }
  }
  const doctor = await firstPractitioner(who.scoped);
  if (!doctor) return fail("notFound");
  await who.scoped.hours.replace(doctor.id, rows);
  return done;
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)));
const timeOffSchema = z
  .object({ startDate: date, endDate: date, reason: z.string().trim().max(80) })
  .refine((v) => v.startDate <= v.endDate);

export async function addTimeOff(form: FormData): Promise<SetupResult> {
  const who = await editor();
  if (!who) return fail("forbidden");
  const input = timeOffSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidDates");
  await who.scoped.timeOff.add({ ...input.data, reason: input.data.reason || undefined });
  return done;
}

export async function removeTimeOff(form: FormData): Promise<SetupResult> {
  const who = await editor();
  if (!who) return fail("forbidden");
  const input = idOnly.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("notFound");
  await who.scoped.timeOff.remove(input.data.id);
  return done;
}

const templateSchema = z.object({ key: z.enum(MESSAGE_KEYS), locale: z.enum(["fr", "ar", "en"]), body: z.string().trim().min(10).max(600) });

/** The clinic's own wording for one WhatsApp message in one language. */
export async function saveTemplate(form: FormData): Promise<SetupResult> {
  const who = await editor();
  if (!who) return fail("notAllowed");
  const input = templateSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidText");
  // A mistyped placeholder would reach patients as "{nom}".
  if (unknownVariables(input.data.body).length) return fail("unknownVariable");
  await who.scoped.templates.save(input.data.key, input.data.locale, input.data.body);
  return done;
}

export async function resetTemplate(form: FormData): Promise<SetupResult> {
  const who = await editor();
  if (!who) return fail("notAllowed");
  const input = templateSchema.omit({ body: true }).safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidText");
  await who.scoped.templates.reset(input.data.key, input.data.locale);
  return done;
}

/** Turns one type of WhatsApp message on or off for the clinic. */
export async function setMessageSwitch(form: FormData): Promise<SetupResult> {
  const who = await editor();
  if (!who) return fail("notAllowed");
  const input = z.object({ key: z.enum(MESSAGE_KEYS), on: z.enum(["0", "1"]) }).safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidText");
  await who.scoped.notifications.setSwitch(input.data.key, input.data.on === "1");
  return done;
}
