// Demo data for the dashboard screens until sign-in and the database are connected.
// shortcut: in-memory sample rows, delete this file when the screens read from D1
import type { APPOINTMENT_SOURCES, APPOINTMENT_STATUSES } from "@/server/db/schema";

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

export type DemoAppointment = {
  id: string;
  startAt: number; // UTC milliseconds
  patient: string;
  phone: string;
  service: string;
  practitioner: string;
  status: AppointmentStatus;
  source: AppointmentSource;
  firstVisit: boolean;
};

export type DemoPatient = {
  id: string;
  name: string;
  phone: string;
  visits: number;
  noShows: number;
  whatsappConsent: boolean;
  lastVisitAt: number | null;
};

export const DEMO_CLINIC = { name: "Cabinet Dr Amina Berrada", freeSlotsToday: 6 };

const HALF_HOUR = 30 * 60_000;
const DAY = 48 * HALF_HOUR;
const DOCTOR = "Dr Amina Berrada";

const PEOPLE = [
  ["Youssef El Amrani", "+212661204518"],
  ["Salma Bennani", "+212662873340"],
  ["Hamza Tazi", "+212670119826"],
  ["Nadia Chraibi", "+212663450972"],
  ["Omar Lahlou", "+212668732205"],
  ["Imane Fassi", "+212661987413"],
  ["Karim Idrissi", "+212677302164"],
  ["Zineb Alaoui", "+212664518830"],
  ["Mehdi Skalli", "+212669240571"],
  ["Hajar Ouazzani", "+212662705396"],
] as const;

const SERVICES = ["Consultation", "Suivi", "Vaccination", "Certificat médical"];

// [half-hours from now, status, source]
const TODAY: [number, AppointmentStatus, AppointmentSource][] = [
  [-4, "completed", "public_link"],
  [-3, "completed", "staff"],
  [-2, "no_show", "qr_code"],
  [-1, "checked_in", "public_link"],
  [0, "confirmed", "walk_in"],
  [1, "confirmed", "public_link"],
  [2, "pending", "widget"],
  [4, "confirmed", "public_link"],
  [5, "cancelled_by_patient", "public_link"],
  [6, "confirmed", "staff"],
];

const OTHER_DAYS: [number, AppointmentStatus, AppointmentSource][] = [
  [-3 * DAY, "completed", "public_link"],
  [-2 * DAY, "completed", "qr_code"],
  [-2 * DAY + 2 * HALF_HOUR, "cancelled_by_clinic", "staff"],
  [-DAY, "completed", "widget"],
  [-DAY + 3 * HALF_HOUR, "no_show", "public_link"],
  [DAY, "confirmed", "public_link"],
  [DAY + 2 * HALF_HOUR, "pending", "widget"],
  [2 * DAY, "confirmed", "staff"],
];

function build(start: number, i: number, status: AppointmentStatus, source: AppointmentSource): DemoAppointment {
  const [patient, phone] = PEOPLE[i % PEOPLE.length];
  return {
    id: `demo-${start}-${i}`,
    startAt: start,
    patient,
    phone,
    service: SERVICES[i % SERVICES.length],
    practitioner: DOCTOR,
    status,
    source,
    firstVisit: i % 3 === 0,
  };
}

export function getDemoData(now: number) {
  const base = Math.floor(now / HALF_HOUR) * HALF_HOUR;
  const today = TODAY.map(([steps, status, source], i) => build(base + steps * HALF_HOUR, i, status, source));
  const others = OTHER_DAYS.map(([offset, status, source], i) => build(base + offset, i + 3, status, source));
  const patients: DemoPatient[] = PEOPLE.map(([name, phone], i) => ({
    id: `demo-patient-${i}`,
    name,
    phone,
    visits: 1 + ((i * 3) % 7),
    noShows: i % 4 === 2 ? 1 + (i % 2) : 0,
    whatsappConsent: i % 5 !== 3,
    lastVisitAt: i === 7 ? null : base - (i + 1) * 4 * DAY,
  }));
  return { today, all: [...others, ...today].sort((a, b) => a.startAt - b.startAt), patients };
}
