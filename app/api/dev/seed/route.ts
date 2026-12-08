import { TZDate } from "@date-fns/tz";
import { and, eq, sql } from "drizzle-orm";
import { addDaysTo, localDate } from "@/lib/slots";
import { auth } from "@/server/auth/index";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";
import { appointment, appointmentEvent, clinic, funnelEvent, inboundMessage, member, notificationMessage, organization, practitioner, user, weeklyHours, timeOff } from "@/server/db/schema";
import { DEFAULT_RULES } from "@/server/setup/defaults";

// Development only: `npm run seed` while `npm run dev` runs. Creates the "demo" clinic with three
// months of past visits, two weeks ahead, WhatsApp messages, replies and booking-page visitors,
// so every screen and the analytics have something to show. Running it again rebuilds it. Sign in with:
export const DEMO_EMAIL = "demo@example.test";
export const DEMO_PASSWORD = "demo-clinic-2026";

const TZ = "Africa/Casablanca";
const DAY = 86_400_000;

/** The same numbers on every run, so a hand count of the seed data stays valid. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function POST() {
  if (!import.meta.env.DEV) return new Response(null, { status: 404 });
  // Running it again starts the demo clinic over. It touches nothing but the demo clinic and its owner.
  await db.delete(organization).where(eq(organization.slug, "demo"));
  await db.delete(user).where(eq(user.email, DEMO_EMAIL));
  const rnd = random(2026);
  const pick = <T,>(items: T[]) => items[Math.floor(rnd() * items.length)];

  // The owner, who is also the only practitioner.
  await auth.api.signUpEmail({ body: { name: "Dr Salma Demo", email: DEMO_EMAIL, password: DEMO_PASSWORD } });
  const [owner] = await db.update(user).set({ emailVerified: true }).where(eq(user.email, DEMO_EMAIL)).returning({ id: user.id });
  const clinicId = crypto.randomUUID();
  const doctorId = crypto.randomUUID();
  await db.batch([
    db.insert(organization).values({ id: clinicId, name: "Cabinet Demo", slug: "demo", createdAt: new Date() }),
    db.insert(member).values({ id: crypto.randomUUID(), organizationId: clinicId, userId: owner.id, role: "owner", createdAt: new Date() }),
    db.insert(clinic).values({ id: clinicId, name: "Cabinet Demo", slug: "demo", address: "12 rue de la Liberté, Casablanca", enabledLocales: ["fr", "ar", "en"], branding: {}, bookingRules: DEFAULT_RULES }),
    db.insert(practitioner).values({ id: doctorId, clinicId, userId: owner.id, displayName: "Dr Salma Demo" }),
    db.insert(weeklyHours).values(
      [1, 2, 3, 4, 5].flatMap((weekday) => [
        { clinicId, practitionerId: doctorId, weekday, startMinute: 9 * 60, endMinute: 12 * 60 + 30 },
        { clinicId, practitionerId: doctorId, weekday, startMinute: 14 * 60 + 30, endMinute: 18 * 60 },
      ]),
    ),
  ]);
  const scoped = clinicDb(db, clinicId);
  const services = [
    await scoped.services.create({ name: { fr: "Consultation", ar: "استشارة", en: "Consultation" }, durationMinutes: 30, priceMinor: 30000 }),
    await scoped.services.create({ name: { fr: "Suivi", ar: "متابعة", en: "Follow-up" }, durationMinutes: 30, priceMinor: 20000 }),
    await scoped.services.create({ name: { fr: "Vaccination", ar: "تلقيح", en: "Vaccination" }, durationMinutes: 30, priceMinor: 15000 }),
  ];

  const first = ["Youssef", "Salma", "Hamza", "Nadia", "Omar", "Imane", "Karim", "Zineb", "Mehdi", "Sara", "Anas", "Khadija", "Reda", "Meryem", "Ayoub", "Hiba"];
  const last = ["El Amrani", "Bennani", "Tazi", "Chraibi", "Lahlou", "Fassi", "Idrissi", "Alaoui", "Berrada", "Kettani"];
  const patients: { id: string; phone: string; consent: boolean }[] = [];
  for (let i = 0; i < 70; i++) {
    const phone = `+2126620${String(10000 + i).slice(1)}`;
    const consent = rnd() < 0.8;
    const id = await scoped.patients.create({ fullName: `${pick(first)} ${pick(last)}`, phone, locale: pick(["fr", "fr", "ar", "en"]), whatsappConsent: consent ? { wording: "seed" } : undefined });
    patients.push({ id, phone, consent });
  }

  // A week off in the middle of the period.
  const today = localDate(Date.now(), TZ);
  const offStart = addDaysTo(today, -45);
  await db.insert(timeOff).values({ clinicId, startDate: offStart, endDate: addDaysTo(offStart, 4), reason: "Congrès" });

  const now = Date.now();
  const actor = { type: "system" } as const;
  const past: { id: string; start: number; patient: (typeof patients)[number] }[] = [];
  const funnelDays = new Map<string, number>();
  for (let date = addDaysTo(today, -91); date <= addDaysTo(today, 13); date = addDaysTo(date, 1)) {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6 || (date >= offStart && date <= addDaysTo(offStart, 4))) continue;
    const [y, m, d] = date.split("-").map(Number);
    for (const minute of [540, 570, 600, 630, 660, 690, 720, 870, 900, 930, 960, 990, 1020, 1050]) {
      const afternoon = minute >= 780;
      // Mondays are busy, Tuesday afternoons quiet: the analytics should say so.
      const chance = weekday === 1 ? 0.85 : weekday === 2 && afternoon ? 0.2 : 0.6;
      if (rnd() > chance) continue;
      const start = new TZDate(y, m - 1, d, Math.floor(minute / 60), minute % 60, TZ).getTime();
      const patient = patients[Math.floor(Math.pow(rnd(), 1.6) * patients.length)]; // some patients come often
      const roll = rnd();
      const source = roll < 0.65 ? "public_link" : roll < 0.85 ? "staff" : roll < 0.93 ? "walk_in" : "qr_code";
      const id = await scoped.appointments.book({
        practitionerId: doctorId,
        serviceId: services[rnd() < 0.6 ? 0 : rnd() < 0.7 ? 1 : 2],
        patientId: patient.id,
        startAt: new Date(start),
        status: start > now && rnd() < 0.15 ? "pending" : "confirmed",
        source,
        sourceTag: source === "public_link" && rnd() < 0.35 ? pick(["instagram", "facebook", "google", "poster"]) : undefined,
        actor,
      });
      if (source === "public_link") funnelDays.set(date, (funnelDays.get(date) ?? 0) + 1);
      if (start < now) past.push({ id, start, patient });
    }
  }

  // What happened to past visits. A patient who confirmed by reply misses less often.
  const messages: (typeof notificationMessage.$inferInsert)[] = [];
  const replies: (typeof inboundMessage.$inferInsert)[] = [];
  for (const [n, v] of past.entries()) {
    const confirmed = v.patient.consent && rnd() < 0.45;
    const roll = rnd();
    const status = roll < (confirmed ? 0.03 : 0.12) ? "no_show" : roll < 0.2 ? "cancelled_by_patient" : roll < 0.24 ? "cancelled_by_clinic" : "completed";
    await scoped.appointments.setStatus(v.id, status, actor);
    if (confirmed) {
      await db.update(appointment).set({ patientConfirmedAt: new Date(v.start - 20 * 3_600_000) }).where(eq(appointment.id, v.id));
      replies.push({ id: `${clinicId}:seed-${n}`, clinicId, patientId: v.patient.id, appointmentId: v.id, senderPhone: v.patient.phone, handledAs: "confirm", resolvedAt: new Date(v.start - 20 * 3_600_000), createdAt: new Date(v.start - 20 * 3_600_000) });
    }
    if (!v.patient.consent) continue;
    for (const [key, dueAt] of [["appointment_confirmed", v.start - 4 * DAY], ["appointment_reminder", v.start - DAY]] as const) {
      const r = rnd();
      messages.push({
        clinicId,
        appointmentId: v.id,
        patientId: v.patient.id,
        channel: "whatsapp",
        templateKey: key,
        locale: "fr",
        sendingMode: r < 0.7 ? "linked" : "tap_to_send",
        status: r < 0.03 ? "failed" : r < 0.7 ? (confirmed || rnd() < 0.6 ? "read" : "delivered") : "sent",
        idempotencyKey: `${v.id}:${key}`,
        dueAt: new Date(dueAt),
        sentAt: new Date(dueAt),
      });
    }
  }

  // Booking-page visitors: about four page views per online booking, fewer at each step.
  const funnel: (typeof funnelEvent.$inferInsert)[] = [];
  for (const [date, booked] of funnelDays) {
    if (date > today) continue;
    const at = new Date(`${date}T10:00:00Z`);
    const counts = [booked * 4, booked * 2.6, booked * 1.8, booked * 1.2, booked].map(Math.round);
    for (let s = 0; s < counts[0]; s++) {
      const sessionHash = `seed-${date}-${s}`;
      (["page_view", "service_chosen", "slot_chosen", "details_entered", "booked"] as const).forEach((step, i) => {
        if (s < counts[i]) funnel.push({ clinicId, step, sessionHash, source: "public_link", createdAt: at });
      });
    }
  }

  // D1 accepts 100 values per statement: insert in small groups.
  const chunks = <T,>(rows: T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, i * size + size));
  for (const part of chunks(messages, 7)) await db.insert(notificationMessage).values(part);
  for (const part of chunks(replies, 9)) await db.insert(inboundMessage).values(part);
  for (const part of chunks(funnel, 14)) await db.insert(funnelEvent).values(part);

  // Bookings were made a few days ahead (walk-ins on the day), and cancellations before the visit.
  await db.run(sql`update ${appointment} set created_at = min(${now}, case when source = 'walk_in' then start_at else start_at - ((abs(random()) % 12) + 1) * ${DAY} end) where clinic_id = ${clinicId}`);
  await db.run(
    sql`update ${appointmentEvent} set created_at = (select a.start_at from ${appointment} a where a.id = ${appointmentEvent.appointmentId}) - ((abs(random()) % 96) + 2) * 3600000 where ${and(eq(appointmentEvent.clinicId, clinicId), sql`to_status like 'cancelled%'`)}`,
  );

  return Response.json({ ok: true, visits: past.length, messages: messages.length, funnel: funnel.length });
}
