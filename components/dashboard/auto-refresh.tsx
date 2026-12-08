"use client";

import { useEffect } from "react";
import { useRouter } from "@/i18n/navigation";

/** Reloads the page's data every few seconds, for screens that wait on something outside the browser. */
export function AutoRefresh({ seconds = 4 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
