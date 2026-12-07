"use server";

import { getLocale } from "next-intl/server";
import { z } from "zod";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { clinicDb } from "../db/scoped";

// The only status changes the Today screen may ask for.
const statusChange = z.object({ id: z.string().uuid(), status: z.enum(["checked_in", "completed", "no_show"]) });

export async function setAppointmentStatus(id: string, status: string) {
  const { user, clinic } = await requireClinic(await getLocale());
  const input = statusChange.safeParse({ id, status });
  if (!input.success) return { ok: false };
  // shortcut: every clinic role may do this, restrict practitioners to their own visits when the Team screen lands
  const ok = await clinicDb(db, clinic.id).appointments.setStatus(input.data.id, input.data.status, { type: "user", userId: user.id });
  return { ok };
}

/** Development only: fills an empty clinic with example patients and a day of appointments. */
export async function addSampleData() {
  if (!import.meta.env.DEV) return;
  const { user, clinic } = await requireClinic(await getLocale());
  const scoped = clinicDb(db, clinic.id);
  if ((await scoped.appointments.recent()).length) return;

  const [doctor] = await scoped.practitioners.list();
  const services = await Promise.all([
    scoped.services.create({ name: { fr: "Consultation", ar: "استشارة", en: "Consultation" }, durationMinutes: 30, priceMinor: 30000 }),
    scoped.services.create({ name: { fr: "Suivi", ar: "متابعة", en: "Follow-up" }, durationMinutes: 30, priceMinor: 20000 }),
  ]);
  const people = ["Youssef El Amrani", "Salma Bennani", "Hamza Tazi", "Nadia Chraibi", "Omar Lahlou", "Imane Fassi", "Karim Idrissi", "Zineb Alaoui"];
  const patients = await Promise.all(
    people.map((fullName, i) =>
      scoped.patients.create({ fullName, phone: `+2126610000${10 + i}`, whatsappConsent: i % 4 === 3 ? undefined : { wording: "sample" } }),
    ),
  );

  const halfHour = 30 * 60_000;
  const base = Math.floor(Date.now() / halfHour) * halfHour;
  const plan = [
    [-4, "completed"],
    [-3, "completed"],
    [-2, "no_show"],
    [-1, "checked_in"],
    [0, "confirmed"],
    [1, "confirmed"],
    [2, "pending"],
    [3, "confirmed"],
  ] as const;
  const actor = { type: "user", userId: user.id } as const;
  for (const [i, [steps, status]] of plan.entries()) {
    const id = await scoped.appointments.book({
      practitionerId: doctor.id,
      serviceId: services[i % services.length],
      patientId: patients[i],
      startAt: new Date(base + steps * halfHour),
      status: status === "pending" ? "pending" : "confirmed",
      source: i % 3 === 0 ? "staff" : "public_link",
      firstVisit: i % 3 === 0,
      actor,
    });
    if (status !== "pending" && status !== "confirmed") await scoped.appointments.setStatus(id, status, actor);
  }
}
