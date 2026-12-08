"use server";

import { getLocale } from "next-intl/server";
import { z } from "zod";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { clinicDb } from "../db/scoped";
import type { SetupResult } from "../setup/actions";

const settleSchema = z.object({ id: z.string().uuid(), outcome: z.enum(["sent", "skipped"]) });

/** Staff sent a waiting WhatsApp message by hand, or chose not to. Any clinic member may. */
export async function settleMessage(form: FormData): Promise<SetupResult> {
  const { clinic } = await requireClinic(await getLocale());
  const input = settleSchema.safeParse(Object.fromEntries(form));
  if (!input.success || !(await clinicDb(db, clinic.id).notifications.settle(input.data.id, input.data.outcome))) return { ok: false, error: "notFound" };
  return { ok: true };
}

/** Staff dealt with a patient's WhatsApp reply. Any clinic member may. */
export async function resolveReply(form: FormData): Promise<SetupResult> {
  const { clinic } = await requireClinic(await getLocale());
  const input = z.object({ id: z.string().min(1).max(200) }).safeParse(Object.fromEntries(form));
  if (!input.success || !(await clinicDb(db, clinic.id).inbox.resolve(input.data.id))) return { ok: false, error: "notFound" };
  return { ok: true };
}
