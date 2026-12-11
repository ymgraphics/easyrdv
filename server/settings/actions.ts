"use server";

import { eq } from "drizzle-orm";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { LOCALES, organization } from "../db/schema";
import { clinicDb } from "../db/scoped";
import type { SetupResult } from "../setup/actions";

const fail = (error: string): SetupResult => ({ ok: false, error });
const done: SetupResult = { ok: true };

/** Settings are the owner's alone, as part 2 of the spec says. */
async function owner() {
  const locale = await getLocale();
  const { clinic, role } = await requireClinic(locale);
  return role === "owner" ? { locale, clinic, scoped: clinicDb(db, clinic.id) } : undefined;
}

const detailsSchema = z.object({
  name: z.string().trim().min(2).max(80),
  address: z.string().trim().max(200),
  phone: z.string().trim().max(30).regex(/^[+0-9 ().-]*$/),
  defaultLocale: z.enum(LOCALES),
});

export async function saveClinicDetails(form: FormData): Promise<SetupResult> {
  const who = await owner();
  if (!who) return fail("notAllowed");
  const input = detailsSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidDetails");
  const { address, phone, ...rest } = input.data;
  await who.scoped.settings.update({ ...rest, address: address || null, phone: phone || null });
  return done;
}

const whole = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const rulesSchema = z.object({
  slotStepMinutes: whole(5, 240).multipleOf(5),
  minNoticeHours: whole(0, 720),
  maxAdvanceDays: whole(1, 365),
  maxPerDay: z.union([z.literal(""), whole(1, 200)]),
  maxActivePerPatient: whole(1, 20),
  cancelCutoffHours: whole(0, 720),
  rescheduleCutoffHours: whole(0, 720),
  autoConfirm: z.literal("on").optional(),
});

export async function saveBookingRules(form: FormData): Promise<SetupResult> {
  const who = await owner();
  if (!who) return fail("notAllowed");
  const input = rulesSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidRules");
  const r = input.data;
  await who.scoped.settings.update({
    bookingRules: {
      slotStepMinutes: r.slotStepMinutes,
      minNoticeMinutes: r.minNoticeHours * 60,
      maxAdvanceDays: r.maxAdvanceDays,
      maxPerDay: r.maxPerDay === "" ? null : r.maxPerDay,
      maxActivePerPatient: r.maxActivePerPatient,
      autoConfirm: !!r.autoConfirm,
      cancelCutoffMinutes: r.cancelCutoffHours * 60,
      rescheduleCutoffMinutes: r.rescheduleCutoffHours * 60,
    },
  });
  return done;
}

const policy = z.string().trim().max(10_000);
export async function savePrivacyPolicy(form: FormData): Promise<SetupResult> {
  const who = await owner();
  if (!who) return fail("notAllowed");
  const input = z.object({ fr: policy, ar: policy, en: policy }).safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidPolicy");
  // Plain text only: shown escaped, with line breaks kept.
  const kept = Object.fromEntries(Object.entries(input.data).filter(([, text]) => text));
  await who.scoped.settings.update({ privacyPolicy: Object.keys(kept).length ? kept : null });
  return done;
}

/**
 * Deletes the clinic and everything in it: patients, appointments, messages, team access.
 * The owner must type the clinic's address (its slug) so it never happens by a slip.
 */
export async function deleteClinic(form: FormData): Promise<SetupResult> {
  const who = await owner();
  if (!who) return fail("notAllowed");
  if (String(form.get("confirm") ?? "").trim().toLowerCase() !== who.clinic.slug) return fail("confirmSlug");
  // The clinic, and every table holding its data, hang off the organization with ON DELETE CASCADE.
  await db.delete(organization).where(eq(organization.id, who.clinic.id));
  return redirect({ href: "/new-clinic", locale: who.locale });
}
