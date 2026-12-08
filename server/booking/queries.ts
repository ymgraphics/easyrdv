// Reads for the public booking page. The only place a clinic is found by its slug rather than
// through a signed-in member; everything after that goes through the clinic-scoped layer.
import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { clinicDb } from "../db/scoped";
import { clinic, type BookingRules } from "../db/schema";

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

export const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const TOKEN_SHAPE = /^[0-9a-f]{64}$/;
// Only this hash is stored, so a copy of the database cannot open anyone's manage link.
export const hashToken = async (token: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));

export async function bookingContext(slug: string) {
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return;
  const [row] = await db.select().from(clinic).where(and(eq(clinic.slug, slug), eq(clinic.status, "active")));
  if (!row) return;
  const scoped = clinicDb(db, row.id);
  const [services, practitioners] = await Promise.all([scoped.services.list(), scoped.practitioners.list()]);
  return {
    clinic: row,
    scoped,
    services: services.filter((s) => s.bookableOnline),
    // shortcut: the first active practitioner takes every online booking, add the "choose a
    // practitioner" step when the Team screen lets a clinic have more than one
    practitioner: practitioners.find((p) => p.active),
  };
}

/** The appointment behind a manage link, or nothing when the link is wrong, expired or for another clinic. */
export async function managedAppointment(slug: string, token: string) {
  if (!TOKEN_SHAPE.test(token)) return;
  const ctx = await bookingContext(slug);
  const appointment = ctx && (await ctx.scoped.appointments.byManageToken(await hashToken(token)));
  return appointment ? { ...ctx, appointment } : undefined;
}

/** A patient may cancel a visit that has not started its day at the clinic, up to the clinic's cut-off. */
export function canCancel(a: { status: string; startAt: Date }, rules: BookingRules, now: number) {
  return (a.status === "pending" || a.status === "confirmed") && a.startAt.getTime() - now >= rules.cancelCutoffMinutes * 60_000;
}

export function canReschedule(a: { status: string; startAt: Date }, rules: BookingRules, now: number) {
  return (a.status === "pending" || a.status === "confirmed") && a.startAt.getTime() - now >= rules.rescheduleCutoffMinutes * 60_000;
}

const bytes = (text: string) => new TextEncoder().encode(text);

/**
 * The manage-link token of a visit, rebuilt from the visit's stored nonce and a server secret. A
 * message written days later can carry the link, and a copy of the database still cannot open it.
 */
export async function manageToken(nonce: string) {
  const key = await crypto.subtle.importKey("raw", bytes(env.BETTER_AUTH_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(`manage:${nonce}`))));
}

/** A new manage link: the token for the address, and what the appointment row keeps of it. */
export async function newManageLink() {
  const manageNonce = newToken();
  const token = await manageToken(manageNonce);
  return { token, stored: { manageNonce, manageTokenHash: await hashToken(token) } };
}
