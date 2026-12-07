import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  return {
    locale,
    // shortcut: one timezone for every clinic, replace with the clinic's own when clinics load from the database
    timeZone: "Africa/Casablanca",
    messages: (await import(`../messages/${locale}.json`)).default,
  };
});
