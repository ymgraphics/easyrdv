import { env } from "cloudflare:workers";
import { getLocale, getTranslations } from "next-intl/server";
import { getPathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

export type Mail = { to: string; template: "verify" | "invite" | "reset" | "whatsappDown"; url: string };

// Sends through Cloudflare Email Service, in the language of the page the person is on.
export async function sendEmail({ to, template, url }: Mail) {
  // Outside a translated page (the /api/auth routes) there is no locale to read.
  const locale = await getLocale().catch(() => routing.defaultLocale);
  const t = await getTranslations({ locale, namespace: `email.${template}` });
  // Our own pages get the language prefix; Better Auth links are already complete.
  const link = new URL(url.startsWith("/") ? getPathname({ href: url, locale }) : url, env.APP_URL).href;
  const text = t("body", { url: link });

  // Local development has no mailbox: the link is printed so sign-up can be finished.
  if (import.meta.env.DEV) console.log(`[email] ${template} to=${to}\n${link}`);
  if (!env.EMAIL_FROM) {
    if (!import.meta.env.DEV) console.error("[email] not sent: EMAIL_FROM is not set");
    return;
  }
  try {
    await env.EMAIL.send({ from: { email: env.EMAIL_FROM, name: "easyrdv" }, to, subject: t("subject"), text });
  } catch (e) {
    // Sign-in sends the link again, so a failed send must not break sign-up. No address in the log.
    console.error(`[email] ${template} not sent: ${e instanceof Error ? e.message : "unknown error"}`);
  }
}
