import { toCsv, type Report } from "@/lib/analytics";
import { analyticsFor, type AnalyticsView } from "@/server/analytics/report";

type Row = (string | number | null)[];
const pct = (x: number | null) => (x === null ? null : Math.round(x * 1000) / 10);

// One table per section of the Analytics screen. Columns are plain English names, so a file
// opens the same way in any spreadsheet whatever the clinic's language; rates are percentages.
const TABLES: Record<string, (r: Report, v: AnalyticsView) => Row[]> = {
  volume: (r) => [["period", "booked", "completed", "cancelled", "missed"], ...r.volume.series.map((s) => [s.bucket, s.booked, s.completed, s.cancelled, s.missed])],
  reliability: (r) => [
    ["metric", "value"],
    ["no_show_rate_pct", pct(r.reliability.noShowRate)],
    ["cancelled_by_patient_pct", pct(r.reliability.cancelledByPatientRate)],
    ["cancelled_by_clinic_pct", pct(r.reliability.cancelledByClinicRate)],
    ["late_cancellations", r.reliability.lateCancellations],
    ["rescheduled_pct", pct(r.reliability.rescheduleRate)],
  ],
  patients: (r, v) => [
    ["metric", "value"],
    ["active", r.patients.active],
    ["new", r.patients.new],
    ["returning", r.patients.returning],
    ["repeat_visit_pct", pct(r.patients.repeatRate)],
    ...v.repeatNoShows.map((p) => [`repeated_no_shows:${p.name}`, p.missed]),
  ],
  demand: (r, v) => [
    ["weekday", ...Array.from({ length: 24 }, (_, h) => `h${String(h).padStart(2, "0")}`)],
    ...["sun", "mon", "tue", "wed", "thu", "fri", "sat"].map((day, w) => [day, ...r.demand.heatmap[w]]),
    [],
    ["service", "visits"],
    ...r.demand.services.map((s) => [Object.values(v.services.find((x) => x.id === s.id)?.name ?? {})[0] ?? s.id, s.visits]),
    [],
    ["average_lead_days", r.demand.leadDays === null ? null : Math.round(r.demand.leadDays * 10) / 10],
  ],
  capacity: (r, v) => [
    ["group", "available_minutes", "booked_minutes", "utilisation_pct"],
    ...r.capacity.byPractitioner.map((p) => [v.practitioners.find((x) => x.id === p.id)?.displayName ?? p.id, p.available, p.booked, pct(p.available ? p.booked / p.available : null)]),
    ...r.capacity.byWeekday.map((w) => [["sun", "mon", "tue", "wed", "thu", "fri", "sat"][w.weekday], w.available, w.booked, pct(w.available ? w.booked / w.available : null)]),
    ["total", r.capacity.available, r.capacity.booked, pct(r.capacity.available ? r.capacity.booked / r.capacity.available : null)],
  ],
  channels: (r) => [["kind", "name", "bookings"], ...Object.entries(r.channels.bySource).map(([k, n]) => ["source", k, n]), ...Object.entries(r.channels.byTag).map(([k, n]) => ["link_tag", k, n])],
  funnel: (r) => [["step", "visitors"], ...r.funnel.map((s) => [s.step, s.visitors])],
  whatsapp: (r) => [
    ["metric", "value"],
    ...(["sent", "delivered", "read", "failed", "automatic", "tapToSend", "remindersSent"] as const).map((k) => [k, r.whatsapp[k]]),
    ["confirmed_by_reply_pct", pct(r.whatsapp.confirmedByReply)],
    ["cancelled_by_reply_pct", pct(r.whatsapp.cancelledByReply)],
    ["no_show_after_confirmed_pct", pct(r.whatsapp.noShowConfirmed.rate)],
    ["no_show_without_confirmation_pct", pct(r.whatsapp.noShowUnconfirmed.rate)],
  ],
};

/** The CSV file of one section, for the same period and filters as the screen. Owner only. */
export async function GET(request: Request, { params }: { params: Promise<{ chart: string }> }) {
  const { chart } = await params;
  const table = TABLES[chart];
  if (!table) return new Response(null, { status: 404 });
  const url = new URL(request.url);
  const view = await analyticsFor("fr", Object.fromEntries(url.searchParams));
  if (!view) return new Response(null, { status: 404 });
  const name = `${view.clinic.slug}-${chart}-${view.range.from}-${view.range.to}.csv`;
  return new Response(toCsv(table(view.now, view)), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" },
  });
}
