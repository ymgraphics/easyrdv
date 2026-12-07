// Plain shapes the dashboard screens receive from the server. Timestamps are UTC milliseconds.
import type { APPOINTMENT_SOURCES, APPOINTMENT_STATUSES } from "@/server/db/schema";

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

export type AppointmentView = {
  id: string;
  startAt: number;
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
};
