import { env } from "cloudflare:workers";
import { createFormatter } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import styles from "@/components/dashboard/setup.module.css";
import { TemplateEditor } from "@/components/dashboard/template-editor";
import { ActionForm } from "@/components/dashboard/action-form";
import { isOn, MESSAGE_KEYS, VARIABLES } from "@/lib/messages";
import { requireClinic } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";
import { setMessageSwitch } from "@/server/setup/actions";

export const dynamic = "force-dynamic";

const LANGUAGES = { fr: "Français", ar: "العربية", en: "English" };
const SAMPLE_NAMES = { fr: "Salma", ar: "سلمى", en: "Salma" };

// The clinic's own wording for each WhatsApp message, in each language it offers to patients.
export default async function MessagesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic, role } = await requireClinic(locale);
  const t = await getTranslations("templates");
  const kinds = await getTranslations("toSend.kinds");
  const scoped = clinicDb(db, clinic.id);
  const [custom, practitioners] = await Promise.all([scoped.templates.list(), scoped.practitioners.list()]);
  const canEdit = role === "owner" || role === "staff";
  const tomorrow = new Date(Date.now() + 86_400_000);

  const languages = await Promise.all(
    clinic.enabledLocales.map(async (language) => {
      const format = createFormatter({ locale: language, timeZone: clinic.timezone });
      return {
        language,
        defaults: await getTranslations({ locale: language, namespace: "whatsapp.templates" }),
        sample: {
          name: SAMPLE_NAMES[language],
          clinic: clinic.name,
          practitioner: practitioners[0]?.displayName ?? "",
          date: format.dateTime(tomorrow, { weekday: "long", day: "numeric", month: "long" }),
          time: format.dateTime(new Date(Date.UTC(2026, 0, 1, 10, 30)), { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }),
          link: `${env.APP_URL.replace(/\/$/, "")}/${clinic.slug}/manage/…`,
          address: clinic.address ?? "",
        },
      };
    }),
  );
  const labels = { text: t("text"), preview: t("preview"), save: t("save"), reset: t("reset"), resetQuestion: t("resetQuestion"), unknown: t.raw("unknown") as string };

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t(canEdit ? "lead" : "readOnly")}</p>
        <p className={styles.muted}>
          {t.raw("variables") as string} <span dir="ltr">{VARIABLES.map((v) => `{${v}}`).join("  ")}</span>
        </p>
      </header>
      <div className={styles.stack}>
        {MESSAGE_KEYS.map((key) => (
          <section key={key} className={styles.card}>
            <h2 className={styles.cardTitle}>{kinds(key)}</h2>
            <p className={styles.muted}>{t(isOn(clinic.messageSwitches, key) ? "on" : "off")}</p>
            {canEdit ? (
              <ActionForm action={setMessageSwitch} submitLabel={t(isOn(clinic.messageSwitches, key) ? "turnOff" : "turnOn")} variant="ghost">
                <input type="hidden" name="key" value={key} />
                <input type="hidden" name="on" value={isOn(clinic.messageSwitches, key) ? "0" : "1"} />
              </ActionForm>
            ) : null}
            {languages.map(({ language, defaults, sample }) => {
              const own = custom.find((c) => c.key === key && c.locale === language);
              const body = own?.body ?? (defaults.raw(key) as string);
              return canEdit ? (
                // The key changes when the saved text changes, so "Back to the default text" also resets what is typed.
                <TemplateEditor key={`${language}:${body}`} messageKey={key} locale={language} language={LANGUAGES[language]} body={body} isCustom={!!own} sample={sample} labels={labels} />
              ) : (
                <p key={language} className={styles.message} lang={language} dir="auto">
                  {body}
                </p>
              );
            })}
          </section>
        ))}
      </div>
    </>
  );
}
