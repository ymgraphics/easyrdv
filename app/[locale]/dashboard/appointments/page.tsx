import { setRequestLocale } from "next-intl/server";
import { AppointmentsTable } from "@/components/dashboard/appointments-table";
import { getDemoData } from "@/lib/demo-data";

export const dynamic = "force-dynamic";

export default async function AppointmentsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AppointmentsTable appointments={getDemoData(Date.now()).all} />;
}
