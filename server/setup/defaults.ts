import type { BookingRules } from "../db/schema";

/** The booking rules a new clinic starts with. All of them can be changed later. */
export const DEFAULT_RULES: BookingRules = {
  slotStepMinutes: 30,
  minNoticeMinutes: 120,
  maxAdvanceDays: 60,
  maxPerDay: null,
  maxActivePerPatient: 2,
  autoConfirm: true,
  cancelCutoffMinutes: 120,
  rescheduleCutoffMinutes: 120,
};
