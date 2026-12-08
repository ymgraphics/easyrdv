// A small fixed-window counter for the public pages, kept in the rate_limit table that
// Better Auth already uses for sign-in. Keys here start with "booking:".
import { eq, sql } from "drizzle-orm";
import { rateLimit } from "./schema";
import type { Db } from "./scoped";

/**
 * True when `key` has made fewer than `max` calls in the current window; counts this call.
 * shortcut: two calls in the same millisecond can both pass at the limit, move to Cloudflare's
 * rate limiting binding if the booking page comes under real attack
 */
export async function allow(db: Db, key: string, max: number, windowMs: number, now = Date.now()) {
  const [row] = await db.select().from(rateLimit).where(eq(rateLimit.key, key));
  if (!row || now - row.lastRequest >= windowMs) {
    await db
      .insert(rateLimit)
      .values({ id: crypto.randomUUID(), key, count: 1, lastRequest: now })
      .onConflictDoUpdate({ target: rateLimit.key, set: { count: 1, lastRequest: now } });
    return true;
  }
  if (row.count >= max) return false;
  await db.update(rateLimit).set({ count: sql`${rateLimit.count} + 1` }).where(eq(rateLimit.key, key));
  return true;
}
