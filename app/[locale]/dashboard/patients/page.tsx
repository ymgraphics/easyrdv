import { setRequestLocale } from "next-intl/server";
import { PatientsTable } from "@/components/dashboard/patients-table";
import { requireClinic } from "@/server/auth/session";
import { patientList } from "@/server/dashboard/queries";

export const dynamic = "force-dynamic";

export default async function PatientsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  return <PatientsTable patients={await patientList(clinic, locale)} />;
}
