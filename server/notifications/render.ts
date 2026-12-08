import { env } from "cloudflare:workers";
import { createFormatter } from "next-intl";
import { getTranslations } from "next-intl/server";
import { getPathname } from "@/i18n/navigation";
import { fill, type Variables } from "@/lib/messages";
import { manageToken } from "../booking/queries";
import type { MessageKey } from "../db/scoped";

type Message = { templateKey: string; locale: "fr" | "ar" | "en"; patient: string; practitioner: string; startAt: Date; manageNonce: string | null };
type Clinic = { name: string; timezone: string; slug: string; address: string | null };
type Custom = { key: string; locale: string; body: string };

/**
 * The text of one WhatsApp message, in the patient's own language and the clinic's time. The
 * clinic's own wording is used when it has one. With `replies`, a reminder also says how to
 * answer: only a linked number can read the answer.
 */
export async function messageBody(m: Message, clinic: Clinic, custom: Custom[] = [], replies = false) {
  const text = await getTranslations({ locale: m.locale, namespace: "whatsapp.templates" });
  const format = createFormatter({ locale: m.locale, timeZone: clinic.timezone });
  // Visits booked before links were kept get the clinic's booking page instead.
  const path = m.manageNonce ? `/${clinic.slug}/manage/${await manageToken(m.manageNonce)}` : `/${clinic.slug}`;
  const values: Variables = {
    name: m.patient.split(" ")[0],
    clinic: clinic.name,
    practitioner: m.practitioner,
    date: format.dateTime(m.startAt, { weekday: "long", day: "numeric", month: "long" }),
    time: format.dateTime(m.startAt, { hour: "2-digit", minute: "2-digit" }),
    link: new URL(getPathname({ href: path, locale: m.locale }), env.APP_URL).href,
    address: clinic.address ?? "",
  };
  const own = custom.find((c) => c.key === m.templateKey && c.locale === m.locale);
  const hint = replies && m.templateKey === "appointment_reminder" ? `\n\n${text("reply_hint")}` : "";
  return (own ? fill(own.body, values) : text(m.templateKey as MessageKey, values)) + hint;
}
