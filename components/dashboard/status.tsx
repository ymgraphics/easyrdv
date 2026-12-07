import { useTranslations } from "next-intl";
import { Badge, type BadgeTone } from "@/components/arc/badge/badge";
import type { AppointmentStatus } from "@/lib/demo-data";

const TONES: Record<AppointmentStatus, BadgeTone> = {
  pending: "warning",
  confirmed: "info",
  checked_in: "success",
  completed: "neutral",
  cancelled_by_patient: "danger",
  cancelled_by_clinic: "danger",
  no_show: "danger",
  rescheduled: "neutral",
};

export function StatusBadge({ status }: { status: AppointmentStatus }) {
  const t = useTranslations("status");
  return (
    <Badge tone={TONES[status]} dot>
      {t(status)}
    </Badge>
  );
}
