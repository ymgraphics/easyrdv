import { hasLocale } from "next-intl";
import type { GetRequestConfigParams, RequestConfig } from "next-intl/server";
import { routing } from "./routing";

// Not wrapped in next-intl's `getRequestConfig`: that helper only returns its argument, and
// importing it here makes a loop (next-intl loads this file while it is itself still loading),
// which broke the dev server on reloads. A type-only import leaves nothing to load.
export default async function requestConfig({ requestLocale }: GetRequestConfigParams): Promise<RequestConfig> {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  return {
    locale,
    // shortcut: one timezone for every clinic, replace with the clinic's own when clinics load from the database
    timeZone: "Africa/Casablanca",
    messages: (await import(`../messages/${locale}.json`)).default,
  };
}
