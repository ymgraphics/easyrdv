import { z } from "zod";
import { FUNNEL_STEPS, recordStep, sourceTagOf, visitorHash } from "@/server/analytics/funnel";
import { bookingContext } from "@/server/booking/queries";
import { db } from "@/server/db/client";
import { allow } from "@/server/db/limit";

// Only the first three steps come from the browser; the server counts the other two itself.
const body = z.object({ slug: z.string().max(40), reached: z.number().int().min(1).max(3), src: z.string().max(32).optional() });

/**
 * The booking page tells us how far a visitor got. Sent by the browser, so a link prefetch never
 * counts. Reaching a step counts the steps before it too, so the funnel never widens.
 */
export async function POST(request: Request) {
  const input = body.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400 });
  const ctx = await bookingContext(input.data.slug);
  if (ctx && (await allow(db, `funnel:${await visitorHash(ctx.clinic.id)}`, 60, 10 * 60_000))) {
    for (const step of FUNNEL_STEPS.slice(0, input.data.reached)) await recordStep(ctx.clinic.id, step, sourceTagOf(input.data.src));
  }
  return new Response(null, { status: 204 });
}
