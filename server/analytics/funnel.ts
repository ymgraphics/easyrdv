// The booking funnel: how many visitors reach each step of the booking page. No cookie is set and
// no IP address is stored. A visitor is a hash of the day, the IP address, the browser and the
// clinic, keyed with a server secret, so it changes every day and cannot be traced back.
import { env } from "cloudflare:workers";
import { headers } from "next/headers";
import { hashToken } from "../booking/queries";
import { db } from "../db/client";
import { funnelEvent } from "../db/schema";

export const FUNNEL_STEPS = ["page_view", "service_chosen", "slot_chosen", "details_entered", "booked"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/** A channel tag from a shared link (?src=instagram). Anything else is dropped. */
export const sourceTagOf = (value: unknown) => (typeof value === "string" && /^[a-z0-9_-]{1,32}$/.test(value) ? value : undefined);

/** The Share screen's QR code and widget links carry ?src=qr, poster or widget: they set the source too. */
export function channelOf(tag?: string) {
  if (tag === "qr") return { source: "qr_code" as const, sourceTag: undefined };
  if (tag === "poster") return { source: "qr_code" as const, sourceTag: tag };
  if (tag === "widget") return { source: "widget" as const, sourceTag: undefined };
  return { source: "public_link" as const, sourceTag: tag };
}

export async function visitorHash(clinicId: string, now = new Date()) {
  const h = await headers();
  const ip = h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  return hashToken(`${env.BETTER_AUTH_SECRET}:${now.toISOString().slice(0, 10)}:${ip}:${h.get("user-agent") ?? ""}:${clinicId}`);
}

/** Counts one step for this visitor. A second visit of the same step on the same day changes nothing. */
export async function recordStep(clinicId: string, step: FunnelStep, sourceTag?: string) {
  await db
    .insert(funnelEvent)
    .values({ clinicId, step, sessionHash: await visitorHash(clinicId), ...channelOf(sourceTag) })
    .onConflictDoNothing()
    .catch(() => {}); // counting must never stop a booking
}
