import { setRequestLocale } from "next-intl/server";
import { TodayBoard } from "@/components/dashboard/today-board";
import { requireClinic } from "@/server/auth/session";
import { todayAppointments } from "@/server/dashboard/queries";

export const dynamic = "force-dynamic";

export default async function TodayPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const now = new Date();
  const { today, appointments } = await todayAppointments(clinic, locale, now);
  return <TodayBoard appointments={appointments} today={today} now={now.getTime()} canAddSamples={import.meta.env.DEV} />;
}
