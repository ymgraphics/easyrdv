"use server";

import { getLocale } from "next-intl/server";
import { z } from "zod";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { clinicDb } from "../db/scoped";
import type { SetupResult } from "../setup/actions";

/** Starts linking the clinic's WhatsApp number. Only the owner may, and only after accepting the risk. */
export async function linkWhatsapp(form: FormData): Promise<SetupResult> {
  const { clinic, role, user } = await requireClinic(await getLocale());
  if (role !== "owner") return { ok: false, error: "notAllowed" };
  if (!z.object({ risk: z.literal("on") }).safeParse(Object.fromEntries(form)).success) return { ok: false, error: "riskNeeded" };
  await clinicDb(db, clinic.id).whatsapp.requestLink(user.id);
  return { ok: true };
}

/** Stops automatic sending, or a linking in progress. The clinic is back to tap to send. */
export async function unlinkWhatsapp(_: FormData): Promise<SetupResult> {
  const { clinic, role } = await requireClinic(await getLocale());
  if (role !== "owner") return { ok: false, error: "notAllowed" };
  await clinicDb(db, clinic.id).whatsapp.unlink();
  return { ok: true };
}
