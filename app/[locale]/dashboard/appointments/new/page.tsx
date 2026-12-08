import { getTranslations, setRequestLocale } from "next-intl/server";
import { Input } from "@/components/arc/input/input";
import { ActionForm } from "@/components/dashboard/action-form";
import styles from "@/components/dashboard/setup.module.css";
import { Link } from "@/i18n/navigation";
import { localDate } from "@/lib/slots";
import { requireClinic } from "@/server/auth/session";
import { createAppointment } from "@/server/dashboard/actions";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";

export const dynamic = "force-dynamic";

export default async function NewAppointmentPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const scoped = clinicDb(db, clinic.id);
  const [services, patients] = await Promise.all([scoped.services.list(), scoped.patients.list()]);
  const t = await getTranslations("newAppointment");

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t("lead", { timezone: clinic.timezone })}</p>
      </header>
      <div className={styles.stack}>
        <section className={styles.card}>
          {services.length ? (
            <ActionForm action={createAppointment} submitLabel={t("submit")}>
              <div className={styles.fields}>
                <label className={`${styles.select} ${styles.wide}`}>
                  {t("fields.service")}
                  <select name="serviceId" required>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name[locale as "fr"] ?? Object.values(s.name)[0]} · {t("minutes", { minutes: s.durationMinutes })}
                      </option>
                    ))}
                  </select>
                </label>
                <Input name="date" type="date" required defaultValue={localDate(Date.now(), clinic.timezone)} label={t("fields.date")} />
                <Input name="time" type="time" required step={300} label={t("fields.time")} description={t("hints.time")} />
                {/* Typing a name or a number suggests known patients; choosing one fills the number. */}
                <Input name="phone" type="tel" required maxLength={24} dir="ltr" autoComplete="off" list="known-patients" label={t("fields.phone")} description={t("hints.phone")} />
                <datalist id="known-patients">
                  {patients.map((p) => (
                    <option key={p.id} value={p.phone} label={p.name} />
                  ))}
                </datalist>
                <Input name="name" maxLength={80} autoComplete="off" label={t("fields.name")} description={t("hints.name")} />
                <label className={`${styles.check} ${styles.wide}`}>
                  <input type="checkbox" name="walkIn" />
                  {t("fields.walkIn")}
                </label>
              </div>
            </ActionForm>
          ) : (
            <p className={styles.muted}>
              {t("noServices")} <Link href="/dashboard/services">{t("addService")}</Link>
            </p>
          )}
        </section>
      </div>
    </>
  );
}
