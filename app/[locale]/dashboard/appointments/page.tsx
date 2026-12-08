import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppointmentsTable } from "@/components/dashboard/appointments-table";
import styles from "@/components/dashboard/calendar.module.css";
import { Link } from "@/i18n/navigation";
import { requireClinic } from "@/server/auth/session";
import { recentAppointments } from "@/server/dashboard/queries";

export const dynamic = "force-dynamic";

export default async function AppointmentsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const t = await getTranslations("newAppointment");
  return (
    <>
      <AppointmentsTable appointments={await recentAppointments(clinic.id, locale)} />
      <Link className={styles.link} href="/dashboard/appointments/new">
        {t("open")}
      </Link>
    </>
  );
}
