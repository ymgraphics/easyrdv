import { TZDate } from "@date-fns/tz";
import { addDays, startOfDay } from "date-fns";
import { createFormatter } from "next-intl";
import type { AppointmentView, PatientView } from "@/lib/views";
import { db } from "../db/client";
import { clinicDb, type ClinicDb } from "../db/scoped";

type Row = Awaited<ReturnType<ClinicDb["appointments"]["recent"]>>[number];
type Clinic = { id: string; timezone: string };

// Dates and times are written here, on the server. A phone or computer with old timezone data
// would show them an hour off (Morocco changed its clock in September 2026).
const formatter = (clinic: Clinic, locale: string) => createFormatter({ locale, timeZone: clinic.timezone });

const toView = (clinic: Clinic, locale: string) => {
  const format = formatter(clinic, locale);
  return (r: Row): AppointmentView => ({
    ...r,
    startAt: r.startAt.getTime(),
    time: format.dateTime(r.startAt, { hour: "2-digit", minute: "2-digit" }),
    when: format.dateTime(r.startAt, { dateStyle: "medium", timeStyle: "short" }),
    firstVisit: !!r.firstVisit,
    service: r.service[locale as "fr"] ?? Object.values(r.service)[0] ?? "",
  });
};

/** Today's appointments, where "today" is the calendar day in the clinic's own timezone. */
export async function todayAppointments(clinic: Clinic, locale: string, now = new Date()) {
  const dayStart = startOfDay(new TZDate(now.getTime(), clinic.timezone));
  const rows = await clinicDb(db, clinic.id).appointments.between(dayStart, addDays(dayStart, 1));
  return { today: formatter(clinic, locale).dateTime(now, { dateStyle: "full" }), appointments: rows.map(toView(clinic, locale)) };
}

export async function recentAppointments(clinic: Clinic, locale: string) {
  return (await clinicDb(db, clinic.id).appointments.recent()).map(toView(clinic, locale));
}

export async function patientList(clinic: Clinic, locale: string): Promise<PatientView[]> {
  const format = formatter(clinic, locale);
  return (await clinicDb(db, clinic.id).patients.list()).map((p) => ({
    ...p,
    whatsappConsent: !!p.whatsappConsent,
    lastVisit: p.lastVisitAt ? format.dateTime(new Date(p.lastVisitAt), { dateStyle: "medium" }) : null,
  }));
}

/** Seven days of appointments starting at `monday` (YYYY-MM-DD), in the clinic's own timezone. */
export async function weekAppointments(clinic: Clinic, locale: string, monday: string) {
  const [y, m, d] = monday.split("-").map(Number);
  const from = new TZDate(y, m - 1, d, clinic.timezone);
  return (await clinicDb(db, clinic.id).appointments.between(from, addDays(from, 7))).map(toView(clinic, locale));
}
