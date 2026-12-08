"use server";

import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import { auth } from "../auth";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { invitation, member } from "../db/schema";
import type { SetupResult } from "../setup/actions";

const fail = (error: string): SetupResult => ({ ok: false, error });
const done: SetupResult = { ok: true };

/** The signed-in owner's clinic. Only the owner manages who has a login. */
async function owner() {
  const { clinic, role, user } = await requireClinic(await getLocale());
  return role === "owner" ? { clinic, user } : undefined;
}

const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254), role: z.enum(["staff", "practitioner"]) });
const idOnly = z.object({ id: z.string().min(1).max(64) });

export async function inviteMember(form: FormData): Promise<SetupResult> {
  const who = await owner();
  if (!who) return fail("forbidden");
  const input = inviteSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidInvite");
  try {
    // "resend" sends the email again when this address already has an open invitation.
    await auth.api.createInvitation({ body: { ...input.data, organizationId: who.clinic.id, resend: true }, headers: await headers() });
  } catch {
    return fail("inviteFailed");
  }
  return done;
}

export async function cancelInvitation(form: FormData): Promise<SetupResult> {
  const who = await owner();
  if (!who) return fail("forbidden");
  const input = idOnly.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("notFound");
  // The invitation must belong to the owner's own clinic.
  const [mine] = await db.select({ id: invitation.id }).from(invitation).where(and(eq(invitation.id, input.data.id), eq(invitation.organizationId, who.clinic.id)));
  if (!mine) return fail("notFound");
  try {
    await auth.api.cancelInvitation({ body: { invitationId: mine.id }, headers: await headers() });
  } catch {
    return fail("notFound");
  }
  return done;
}

export async function removeMember(form: FormData): Promise<SetupResult> {
  const who = await owner();
  if (!who) return fail("forbidden");
  const input = idOnly.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("notFound");
  const [target] = await db.select().from(member).where(and(eq(member.id, input.data.id), eq(member.organizationId, who.clinic.id)));
  // The owner cannot be removed here: a clinic must always keep one.
  if (!target || target.role === "owner") return fail("notFound");
  try {
    await auth.api.removeMember({ body: { memberIdOrEmail: target.id, organizationId: who.clinic.id }, headers: await headers() });
  } catch {
    return fail("notFound");
  }
  return done;
}

/** Joins the clinic. Better Auth checks that the invitation was sent to the signed-in address. */
export async function acceptInvitation(id: string) {
  const locale = await getLocale();
  const input = idOnly.safeParse({ id });
  try {
    if (!input.success) throw new Error("invalid");
    await auth.api.acceptInvitation({ body: { invitationId: input.data.id }, headers: await headers() });
  } catch {
    return redirect({ href: { pathname: `/accept-invitation/${input.success ? input.data.id : "0"}`, query: { failed: "1" } }, locale });
  }
  return redirect({ href: "/dashboard", locale });
}
