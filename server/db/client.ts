import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

// Only server/auth and server/db/scoped.ts may import this. Everything else goes through
// the scoped data layer, which is what keeps one clinic out of another's rows.
export const db = drizzle(env.DB, { schema, casing: "snake_case" });
