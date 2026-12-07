import { setRequestLocale } from "next-intl/server";
import { Sidebar } from "@/components/dashboard/sidebar";
import styles from "@/components/dashboard/shell.module.css";
import { DEMO_CLINIC } from "@/lib/demo-data";

type Props = { children: React.ReactNode; params: Promise<{ locale: string }> };

export default async function DashboardLayout({ children, params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <div className={styles.shell}>
      <Sidebar clinicName={DEMO_CLINIC.name} />
      <main className={styles.main}>{children}</main>
    </div>
  );
}
