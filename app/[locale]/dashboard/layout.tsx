import { NextIntlClientProvider } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { Sidebar } from "@/components/dashboard/sidebar";
import styles from "@/components/dashboard/shell.module.css";
import { requireClinic } from "@/server/auth/session";

export const dynamic = "force-dynamic";

type Props = { children: React.ReactNode; params: Promise<{ locale: string }> };

export default async function DashboardLayout({ children, params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic, role } = await requireClinic(locale);
  return (
    // Dates and times across the dashboard are shown in the clinic's own timezone.
    <NextIntlClientProvider timeZone={clinic.timezone}>
      <div className={styles.shell}>
        <Sidebar clinicName={clinic.name} owner={role === "owner"} />
        <main className={styles.main}>{children}</main>
      </div>
    </NextIntlClientProvider>
  );
}
