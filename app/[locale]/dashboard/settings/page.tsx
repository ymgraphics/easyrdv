import { getTranslations, setRequestLocale } from "next-intl/server";
import { Input } from "@/components/arc/input/input";
import { ActionForm } from "@/components/dashboard/action-form";
import styles from "@/components/dashboard/setup.module.css";
import { requireClinic } from "@/server/auth/session";
import { LOCALES } from "@/server/db/schema";
import { deleteClinic, saveBookingRules, saveClinicDetails, savePrivacyPolicy } from "@/server/settings/actions";

export const dynamic = "force-dynamic";

const hours = (minutes: number) => Math.round(minutes / 60);

export default async function SettingsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic, role } = await requireClinic(locale);
  const t = await getTranslations("settings");
  const tl = await getTranslations("language");
  const header = (lead: string) => (
    <header className={styles.head}>
      <h1 className={styles.title}>{t("title")}</h1>
      <p className={styles.lead}>{lead}</p>
    </header>
  );
  if (role !== "owner") return header(t("ownerOnly"));
  const r = clinic.bookingRules;
  const policy = clinic.privacyPolicy ?? {};

  return (
    <>
      {header(t("lead"))}
      <div className={styles.stack}>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("details.title")}</h2>
          <ActionForm action={saveClinicDetails} submitLabel={t("save")}>
            <div className={styles.fields}>
              <Input name="name" required minLength={2} maxLength={80} defaultValue={clinic.name} label={t("details.name")} />
              <Input name="phone" type="tel" dir="ltr" maxLength={30} defaultValue={clinic.phone ?? ""} label={t("details.phone")} />
              <div className={styles.wide}>
                <Input name="address" maxLength={200} defaultValue={clinic.address ?? ""} label={t("details.address")} description={t("details.addressHint")} />
              </div>
              <label className={styles.select}>
                {t("details.language")}
                <select name="defaultLocale" defaultValue={clinic.defaultLocale}>
                  {LOCALES.map((l) => (
                    <option key={l} value={l}>
                      {tl(l)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className={styles.muted}>{t("details.slug", { slug: clinic.slug })}</p>
          </ActionForm>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("rules.title")}</h2>
          <p className={styles.muted}>{t("rules.text")}</p>
          <ActionForm action={saveBookingRules} submitLabel={t("save")}>
            <div className={styles.fields}>
              <Input name="slotStepMinutes" type="number" inputMode="numeric" required min={5} max={240} step={5} defaultValue={r.slotStepMinutes} label={t("rules.step")} description={t("rules.stepHint")} />
              <Input name="minNoticeHours" type="number" inputMode="numeric" required min={0} max={720} defaultValue={hours(r.minNoticeMinutes)} label={t("rules.notice")} description={t("rules.noticeHint")} />
              <Input name="maxAdvanceDays" type="number" inputMode="numeric" required min={1} max={365} defaultValue={r.maxAdvanceDays} label={t("rules.advance")} />
              <Input name="maxPerDay" type="number" inputMode="numeric" min={1} max={200} defaultValue={r.maxPerDay ?? ""} label={t("rules.perDay")} description={t("rules.perDayHint")} />
              <Input name="maxActivePerPatient" type="number" inputMode="numeric" required min={1} max={20} defaultValue={r.maxActivePerPatient} label={t("rules.perPatient")} />
              <Input name="cancelCutoffHours" type="number" inputMode="numeric" required min={0} max={720} defaultValue={hours(r.cancelCutoffMinutes)} label={t("rules.cancel")} />
              <Input name="rescheduleCutoffHours" type="number" inputMode="numeric" required min={0} max={720} defaultValue={hours(r.rescheduleCutoffMinutes)} label={t("rules.reschedule")} />
            </div>
            <label className={styles.check}>
              <input type="checkbox" name="autoConfirm" defaultChecked={r.autoConfirm} />
              {t("rules.autoConfirm")}
            </label>
          </ActionForm>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("privacy.title")}</h2>
          <p className={styles.muted}>{t("privacy.text")}</p>
          <ActionForm action={savePrivacyPolicy} submitLabel={t("save")}>
            {LOCALES.map((l) => (
              <label key={l} className={styles.textLabel}>
                {t("privacy.label", { language: tl(l) })}
                <textarea name={l} className={styles.textarea} rows={6} maxLength={10_000} lang={l} dir={l === "ar" ? "rtl" : "ltr"} defaultValue={policy[l] ?? ""} />
              </label>
            ))}
          </ActionForm>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("data.title")}</h2>
          <p className={styles.muted}>{t("data.text")}</p>
          <div className={styles.moves}>
            <a className={styles.whatsapp} href="/api/export" download>
              {t("data.export")}
            </a>
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("delete.title")}</h2>
          <p className={styles.warning}>{t("delete.text")}</p>
          <ActionForm action={deleteClinic} submitLabel={t("delete.button")} variant="danger" confirmText={t("delete.question", { clinic: clinic.name })}>
            <Input name="confirm" required autoComplete="off" dir="ltr" label={t("delete.confirm", { slug: clinic.slug })} />
          </ActionForm>
        </section>
      </div>
    </>
  );
}
