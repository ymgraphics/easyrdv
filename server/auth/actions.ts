"use server";

import { eq } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import { db } from "../db/client";
import { allow } from "../db/limit";
import { hashToken } from "../booking/queries";
import { clinic, organization, practitioner, service, weeklyHours, type BookingRules, LOCALES } from "../db/schema";
import { auth } from "./index";
import { getSession } from "./session";

// Each value is a key under "auth.errors" or "auth.notices" in the translation files.
export type FormState = { error?: string; notice?: string } | undefined;

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(10).max(128);

const signUpSchema = z.object({ name: z.string().trim().min(2).max(80), email, password });
const signInSchema = z.object({ email, password: z.string().min(1).max(128) });

// Slugs that would collide with a route or a language prefix.
const RESERVED = new Set([...LOCALES, "api", "dashboard", "sign-in", "sign-up", "new-clinic", "forgot-password", "reset-password", "admin", "accept-invitation", "healthz"]);
const clinicSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .min(3)
    .max(40)
    .refine((s) => !RESERVED.has(s)),
});

const DEFAULT_RULES: BookingRules = {
  slotStepMinutes: 30,
  minNoticeMinutes: 120,
  maxAdvanceDays: 60,
  maxPerDay: null,
  maxActivePerPatient: 2,
  autoConfirm: true,
  cancelCutoffMinutes: 120,
  rescheduleCutoffMinutes: 120,
};

export async function signUp(_: FormState, form: FormData): Promise<FormState> {
  const input = signUpSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "invalidSignUp" };
  try {
    await auth.api.signUpEmail({ body: { ...input.data, callbackURL: "/dashboard" }, headers: await headers() });
  } catch {
    return { error: "signUpFailed" };
  }
  return { notice: "checkEmail" };
}

export async function signIn(_: FormState, form: FormData): Promise<FormState> {
  const input = signInSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "invalidCredentials" };
  try {
    await auth.api.signInEmail({ body: input.data, headers: await headers() });
  } catch (e) {
    const code = (e as { body?: { code?: string } }).body?.code;
    return { error: code === "EMAIL_NOT_VERIFIED" ? "verifyFirst" : "invalidCredentials" };
  }
  return redirect({ href: "/dashboard", locale: await getLocale() });
}

export async function signOut() {
  await auth.api.signOut({ headers: await headers() });
  return redirect({ href: "/sign-in", locale: await getLocale() });
}

export async function createClinic(_: FormState, form: FormData): Promise<FormState> {
  const locale = (await getLocale()) as (typeof LOCALES)[number];
  const session = await getSession();
  if (!session) return redirect({ href: "/sign-in", locale });

  const input = clinicSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "invalidClinic" };

  let org: { id: string } | null;
  try {
    org = await auth.api.createOrganization({ body: input.data, headers: await headers() });
  } catch {
    return { error: "slugTaken" };
  }
  if (!org) return { error: "clinicFailed" };

  const practitionerId = crypto.randomUUID();
  try {
    // One atomic batch: a clinic never exists without its first practitioner, and its booking
    // page works at once with one service and ordinary hours (Monday to Friday, 9:00 to 12:30
    // and 14:30 to 18:00). Both are meant to be edited on the Services and Availability screens.
    await db.batch([
      db.insert(clinic).values({
        id: org.id,
        ...input.data,
        defaultLocale: locale,
        enabledLocales: [...LOCALES],
        branding: {},
        bookingRules: DEFAULT_RULES,
      }),
      // A doctor working alone is the owner and the only practitioner, with no extra setup.
      db.insert(practitioner).values({ id: practitionerId, clinicId: org.id, userId: session.user.id, displayName: session.user.name }),
      db.insert(service).values({ clinicId: org.id, name: { fr: "Consultation", ar: "استشارة", en: "Consultation" }, durationMinutes: 30 }),
      db.insert(weeklyHours).values(
        [1, 2, 3, 4, 5].flatMap((weekday) => [
          { clinicId: org.id, practitionerId, weekday, startMinute: 9 * 60, endMinute: 12 * 60 + 30 },
          { clinicId: org.id, practitionerId, weekday, startMinute: 14 * 60 + 30, endMinute: 18 * 60 },
        ]),
      ),
    ]);
  } catch {
    await db.delete(organization).where(eq(organization.id, org.id));
    return { error: "clinicFailed" };
  }
  return redirect({ href: "/dashboard", locale });
}

export async function requestPasswordReset(_: FormState, form: FormData): Promise<FormState> {
  const input = email.safeParse(form.get("email"));
  if (!input.success) return { error: "invalidEmail" };
  // Limits how many reset emails one connection can cause, so nobody's inbox can be flooded.
  const ip = (await headers()).get("cf-connecting-ip") ?? "local";
  if (!(await allow(db, `auth:reset:${await hashToken(`${env.BETTER_AUTH_SECRET}:${ip}`)}`, 5, 10 * 60_000))) return { error: "tooFast" };
  try {
    await auth.api.requestPasswordReset({ body: { email: input.data } });
  } catch {
    // Same answer either way: this form must not reveal which addresses have an account.
  }
  return { notice: "resetSent" };
}

export async function resetPassword(token: string, _: FormState, form: FormData): Promise<FormState> {
  const input = password.safeParse(form.get("password"));
  if (!input.success) return { error: "invalidPassword" };
  try {
    await auth.api.resetPassword({ body: { newPassword: input.data, token: z.string().max(200).parse(token) } });
  } catch {
    return { error: "resetExpired" };
  }
  return { notice: "passwordChanged" };
}
