// Shared by the Analytics screen and its CSV downloads: reads the filters, checks the role, loads
// the rows and computes the figures for the chosen period and the one before it.
import { z } from "zod";
import { addDaysTo, localDate } from "@/lib/slots";
import { dayStart, days, previous, report } from "@/lib/analytics";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { clinicDb } from "../db/scoped";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const filters = z.object({
  from: z.string().regex(DATE).optional(),
  to: z.string().regex(DATE).optional(),
  practitioner: z.string().max(64).optional(),
  service: z.string().max(64).optional(),
  by: z.enum(["day", "week", "month"]).optional(),
});
export type Filters = z.infer<typeof filters>;

/** The figures, or nothing when the signed-in person is not the clinic's owner. */
export async function analyticsFor(locale: string, query: Record<string, unknown>) {
  const { clinic, role } = await requireClinic(locale);
  if (role !== "owner") return;
  const input = filters.safeParse(Object.fromEntries(Object.entries(query).filter(([, v]) => typeof v === "string" && v)));
  const asked = input.success ? input.data : {};

  // The last 30 days by default. At most 366 days, and never backwards.
  const today = localDate(Date.now(), clinic.timezone);
  const to = asked.to ?? today;
  let from = asked.from && asked.from <= to ? asked.from : addDaysTo(to, -29);
  if (days({ from, to }).length > 366) from = addDaysTo(to, -365);
  const range = { from, to };
  const before = previous(range);
  const by = asked.by ?? (days(range).length > 120 ? "month" : days(range).length > 31 ? "week" : "day");

  const scoped = clinicDb(db, clinic.id);
  const [data, services, practitioners, repeatNoShows] = await Promise.all([
    scoped.analytics(dayStart(before.from, clinic.timezone), dayStart(addDaysTo(to, 1), clinic.timezone)),
    scoped.services.list(),
    scoped.practitioners.list(),
    scoped.repeatNoShows(),
  ]);
  const filter = {
    practitionerId: practitioners.some((p) => p.id === asked.practitioner) ? asked.practitioner : undefined,
    serviceId: services.some((s) => s.id === asked.service) ? asked.service : undefined,
  };
  return {
    clinic,
    range,
    before,
    by,
    filter,
    services,
    practitioners,
    repeatNoShows,
    now: report(data, range, clinic.timezone, filter, by),
    then: report(data, before, clinic.timezone, filter, by),
  };
}

export type AnalyticsView = NonNullable<Awaited<ReturnType<typeof analyticsFor>>>;
