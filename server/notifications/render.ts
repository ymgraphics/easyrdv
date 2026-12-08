import { createFormatter } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { MessageKey } from "../db/scoped";

type Message = { templateKey: string; locale: "fr" | "ar" | "en"; patient: string; practitioner: string; startAt: Date };

/** The text of one WhatsApp message, in the patient's own language and the clinic's time. */
/** With `replies`, a reminder also says how to answer: only a linked number can read the answer. */
export async function messageBody(m: Message, clinic: { name: string; timezone: string }, replies = false) {
  const text = await getTranslations({ locale: m.locale, namespace: "whatsapp.templates" });
  const format = createFormatter({ locale: m.locale, timeZone: clinic.timezone });
  const hint = replies && m.templateKey === "appointment_reminder" ? `\n\n${text("reply_hint")}` : "";
  return (
    text(m.templateKey as MessageKey, {
    name: m.patient.split(" ")[0],
    clinic: clinic.name,
    practitioner: m.practitioner,
    date: format.dateTime(m.startAt, { weekday: "long", day: "numeric", month: "long" }),
    time: format.dateTime(m.startAt, { hour: "2-digit", minute: "2-digit" }),
    }) + hint
  );
}
