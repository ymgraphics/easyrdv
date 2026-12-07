import { setRequestLocale } from "next-intl/server";
import { PatientsTable } from "@/components/dashboard/patients-table";
import { getDemoData } from "@/lib/demo-data";

export const dynamic = "force-dynamic";

export default async function PatientsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <PatientsTable patients={getDemoData(Date.now()).patients} />;
}
