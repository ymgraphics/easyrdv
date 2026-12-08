"use client";

import { useEffect } from "react";

/** Tells the server how far into booking this page is (1 to 3). Runs only in a real visit, never in a prefetch. */
export function FunnelBeacon({ slug, reached, src }: { slug: string; reached: 1 | 2 | 3; src?: string }) {
  useEffect(() => {
    navigator.sendBeacon?.("/api/funnel", new Blob([JSON.stringify({ slug, reached, src })], { type: "application/json" }));
  }, [slug, reached, src]);
  return null;
}
