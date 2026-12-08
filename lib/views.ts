// Plain shapes the dashboard screens receive from the server. Timestamps are UTC milliseconds.
import type { APPOINTMENT_SOURCES, APPOINTMENT_STATUSES } from "@/server/db/schema";

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

export type AppointmentView = {
  id: string;
  startAt: number;
  /** The start, already written in the clinic's timezone and the reader's language. */
  time: string;
  when: string;
  patient: string;
  phone: string;
  service: string;
  practitioner: string;
  status: AppointmentStatus;
  source: AppointmentSource;
  firstVisit: boolean;
};

export type PatientView = {
  id: string;
  name: string;
  phone: string;
  visits: number;
  noShows: number;
  whatsappConsent: boolean;
  lastVisitAt: number | null;
  lastVisit: string | null;
};

/** The status changes the clinic may make by hand. Anything else is refused on the server. */
export const STAFF_MOVES: Partial<Record<AppointmentStatus, AppointmentStatus[]>> = {
  pending: ["confirmed", "checked_in", "no_show", "cancelled_by_clinic"],
  confirmed: ["checked_in", "no_show", "cancelled_by_clinic"],
  checked_in: ["completed"],
};
