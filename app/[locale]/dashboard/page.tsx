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
  return <TodayBoard appointments={await todayAppointments(clinic, locale, now)} now={now.getTime()} canAddSamples={import.meta.env.DEV} />;
}
