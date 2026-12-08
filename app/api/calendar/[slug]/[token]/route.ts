import { managedAppointment } from "@/server/booking/queries";

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
// RFC 5545 text: backslash, semicolon, comma and line breaks are escaped.
const text = (s: string) => s.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

/** The appointment behind a manage link as a calendar file. Times are UTC, so every calendar app places them right. */
export async function GET(_: Request, { params }: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await params;
  const found = await managedAppointment(slug, token);
  if (!found) return new Response(null, { status: 404 });
  const { clinic, appointment } = found;
  const service = appointment.service[clinic.defaultLocale] ?? Object.values(appointment.service)[0] ?? "";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//easyrdv//EN",
    "BEGIN:VEVENT",
    `UID:${appointment.id}@easyrdv`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(appointment.startAt)}`,
    `DTEND:${stamp(appointment.endAt)}`,
    `SUMMARY:${text(`${service} – ${clinic.name}`)}`,
    ...(clinic.address ? [`LOCATION:${text(clinic.address)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return new Response(lines.join("\r\n"), {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="appointment.ics"', "cache-control": "no-store" },
  });
}
