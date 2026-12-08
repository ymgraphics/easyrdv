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
22. **A new clinic starts with one service and ordinary hours** (Consultation, 30 minutes; Monday to Friday, 9:00 to 12:30 and 14:30 to 18:00), so its booking page works before the Services and Availability screens exist.
23. **The booking page chooses service, day and time with plain links** (`/dr-amina?service=…&day=…&time=…`). It needs no JavaScript until the details form, which keeps the page light on phones.
24. **The confirmation page is the manage link.** After booking, the patient lands on `/dr-amina/manage/<token>`. Only the SHA-256 of the token is stored, and the link stops working when the visit ends.
25. **Phone numbers without a country code are read as Moroccan** (libphonenumber). A country picker waits for the first clinic outside Morocco.
26. **Left out of the booking page:** Turnstile, suggesting the nearest free times after a conflict, the landing section (address, map, opening hours), email and reason fields, choosing between several practitioners, the "maximum per day" rule, and funnel events. (Entries 32 to 35 cover what was added later.)
27. **Services and Availability screens.** A service's name is edited in the language the dashboard is shown in; the other languages keep their text and patients fall back to whichever exists. A service that has appointments cannot be removed, only hidden from online booking.
28. **Up to two ranges of hours per weekday** in the Availability screen (morning and afternoon). The database allows more; the screen does not need them yet.
29. **Closed days apply to the whole clinic**, and the week belongs to the first active practitioner, until a clinic can have several practitioners (Team screen).
30. **Owners and staff may edit services and hours.** Practitioners may not, until they can be limited to their own week.
31. **Left out of these screens:** buffer before a visit, colour, manual approval per service, ordering services, and the preview of resulting slots (the screens link to the live booking page instead).
32. **The 5-minute hold is placed when the details form opens**, as rows in the same table that prevents double booking, so a held time cannot be booked by someone else. It is best effort: without JavaScript, or when the hold fails, the patient can still try and the database decides.
33. **Rescheduling keeps the old appointment as "Rescheduled" and creates a new one** that takes over the same manage link. It follows the clinic's reschedule cutoff and keeps the same service and practitioner.
34. **Rate limiting reuses the sign-in rate limit table**, keyed by a salted hash of the visitor's IP address, in 10-minute windows: 10 bookings, 40 holds, 20 changes or cancellations. No IP address is stored.
35. **The calendar file is served at `/api/calendar/<clinic>/<token>`** with the service and clinic name only: no patient name or phone number.
36. **Account emails go through Cloudflare Email Service**, as plain text in the language of the page the person signed up on. The sender is the `EMAIL_FROM` setting; while it is empty nothing is sent, and in local development the link is printed in the terminal. A failed send is logged without the address and does not break sign-up, because signing in sends the link again.
37. **Password reset.** The emailed link opens our own page in the reader's language, works once and for 1 hour (Better Auth's default), and changing the password signs the account out everywhere. The request form gives the same answer whether or not the address has an account, and one connection can ask 5 times per 10 minutes.
38. **The Calendar screen starts as a read-only week** for the whole clinic, Monday first, in the clinic's timezone. Cancelled and rescheduled visits are hidden because their time is free again. On screens narrower than 1200px the week reads top to bottom. Left out for now: day and month views, drag to reschedule, click an empty time to create, blocking time from the calendar, and a practitioner filter.
39. **New appointment screen (staff booking).** Any clinic member may book. Opening hours, minimum notice and the limit per patient do not apply, because the clinic decides; two visits at the same time are still refused. The visit is confirmed at once. Typing in the phone field suggests known patients, and a known number keeps its stored name. Left out for now: the "notify the patient" choice (there are no notifications yet), choosing a practitioner, and showing free times while picking.
40. **Team screen and invitations.** Only the owner invites, cancels invitations and removes people; other members see the list of people but not who was invited. An invitation is for Staff or Practitioner, works for 2 days (Better Auth's default) and only for the invited email address. Someone who signs up with an invited address is sent to the invitation instead of "create a clinic". The owner cannot be removed or changed here. Left out for now: changing a member's role, handing over ownership, and giving an invited practitioner their own calendar and hours (every screen still uses the clinic's first practitioner).
41. **Appointment page.** Shows the patient, time, service, source and the history of status changes, with buttons for the next possible steps only (confirm, check in, complete, no-show, cancel). The server refuses any other change, on this page and on Today. Left out for now: messages sent and the WhatsApp button (no notifications yet), the private note, a cancel reason, and moving the time from this page.
