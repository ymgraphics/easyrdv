// Only for `npm run auth:schema`: lets the Better Auth CLI read our options in plain Node.
import { createClient } from "@libsql/client";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/libsql";
import { authOptions } from "./options";

export const auth = betterAuth({
  ...authOptions(async () => {}),
  database: drizzleAdapter(drizzle(createClient({ url: ":memory:" })), { provider: "sqlite" }),
});
