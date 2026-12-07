import { setRequestLocale } from "next-intl/server";
import { TodayBoard } from "@/components/dashboard/today-board";
import { DEMO_CLINIC, getDemoData } from "@/lib/demo-data";

export const dynamic = "force-dynamic";

export default async function TodayPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const now = Date.now();
  return <TodayBoard appointments={getDemoData(now).today} freeSlots={DEMO_CLINIC.freeSlotsToday} now={now} />;
}
