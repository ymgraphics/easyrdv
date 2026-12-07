# Decisions

Choices made where the build prompt was ambiguous or was changed. Newest last.

1. **Fully on Cloudflare** (owner's decision, 7 Dec 2026). Replaces Docker Compose, Caddy, PostgreSQL, pg-boss and MinIO with Workers, D1, a scheduled trigger and R2.
2. **D1 instead of PostgreSQL.** There is no row-level security, so tenant isolation rests on one scoped data-access layer and its tests.
3. **Double booking** is blocked by the `appointment_slot` table: one row per 5-minute unit per practitioner, with a primary key that rejects overlaps. Durations, buffers and slot steps are therefore multiples of 5 minutes.
4. **Slot holds** are rows in the same table with an expiry, so a hold and a booking can never collide.
5. **Drizzle instead of Prisma.** Prisma's migration tool for D1 is still early access.
6. **vinext instead of stock Next.js.** It is Cloudflare's recommended path for new Next.js apps. next-intl works with one Vite alias (`next-intl/config`, see `vite.config.ts`).
7. **npm, with `legacy-peer-deps`.** next-intl lists `next` as a peer dependency, which vinext replaces.
8. **A clinic is a Better Auth organization.** `clinic.id` equals `organization.id`; roles live on the membership.
9. **Breaks** are the gaps between a practitioner's weekly-hours rows, not a separate table.
10. **Default notification texts** live in the translation files. The database stores only a clinic's edits.
12. **Arc (uiarc.dev) instead of shadcn/ui and Tailwind** (owner's decision). Free Arc components are vendored into `components/arc/` from its public registry. Arc styles with CSS modules and tokens, so Tailwind is not used. The app shell is our own, because Arc's sidebar blocks are Pro.
13. **Two small edits to vendored Arc files**: the table and search field take translated accessibility labels, and the table aligns text with `start`/`end` so it mirrors in Arabic. Re-apply them if those components are reinstalled.
14. **Fonts:** Hanken Grotesk for Latin script and IBM Plex Sans Arabic for Arabic, both self-hosted through Fontsource packages.
15. **Dashboard screens were built before sign-in and the database** (owner's request) and read from `lib/demo-data.ts` until those are connected.
11. **The default language has no URL prefix**, so a clinic link stays `/dr-amina`. Arabic and English use `/ar/…` and `/en/…`.
16. **Passwords use Better Auth's default hash (scrypt), not Argon2id.** Argon2 needs a native or WASM module that is costly on Workers; scrypt is memory-hard and built in. Revisit if a Workers-friendly Argon2id becomes standard.
17. **Emails are printed to the server log for now** (`server/email.ts`). Sending through Cloudflare Email Service is required before the first deploy; until then nobody can verify an account in production.
18. **Local database id is a placeholder** (`00000000-0000-4000-8000-000000000001`), because `cf d1 migrations apply` only accepts an id. A deploy sets `D1_DATABASE_ID`.
19. **`APP_URL` is read by `cloudflare.config.ts`**, not `.dev.vars`, because it is not a secret. It builds the links inside emails.
20. **Not built yet in the sign-in step:** two-factor sign-in, staff invitations (the server side exists, the screens do not), password reset, and audit-log writes.
21. **"Add sample appointments" exists only in development builds** and only on an empty Today screen. It replaces the earlier demo data file.
