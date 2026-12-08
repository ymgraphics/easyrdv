import { TZDate } from "@date-fns/tz";
import { addDays, startOfDay } from "date-fns";
import type { AppointmentView, PatientView } from "@/lib/views";
import { db } from "../db/client";
import { clinicDb, type ClinicDb } from "../db/scoped";

type Row = Awaited<ReturnType<ClinicDb["appointments"]["recent"]>>[number];

const toView = (locale: string) => (r: Row): AppointmentView => ({
  ...r,
  startAt: r.startAt.getTime(),
  firstVisit: !!r.firstVisit,
  service: r.service[locale as "fr"] ?? Object.values(r.service)[0] ?? "",
});

/** Today's appointments, where "today" is the calendar day in the clinic's own timezone. */
export async function todayAppointments(clinic: { id: string; timezone: string }, locale: string, now = new Date()) {
  const dayStart = startOfDay(new TZDate(now.getTime(), clinic.timezone));
  const rows = await clinicDb(db, clinic.id).appointments.between(dayStart, addDays(dayStart, 1));
  return rows.map(toView(locale));
}

export async function recentAppointments(clinicId: string, locale: string) {
  return (await clinicDb(db, clinicId).appointments.recent()).map(toView(locale));
}

export async function patientList(clinicId: string): Promise<PatientView[]> {
  return (await clinicDb(db, clinicId).patients.list()).map((p) => ({ ...p, whatsappConsent: !!p.whatsappConsent }));
}

/** Seven days of appointments starting at `monday` (YYYY-MM-DD), in the clinic's own timezone. */
export async function weekAppointments(clinic: { id: string; timezone: string }, locale: string, monday: string) {
  const [y, m, d] = monday.split("-").map(Number);
  const from = new TZDate(y, m - 1, d, clinic.timezone);
  return (await clinicDb(db, clinic.id).appointments.between(from, addDays(from, 7))).map(toView(locale));
}
