import { getTranslations, setRequestLocale } from "next-intl/server";
import { Input } from "@/components/arc/input/input";
import { ActionForm } from "@/components/dashboard/action-form";
import styles from "@/components/dashboard/setup.module.css";
import { Link } from "@/i18n/navigation";
import { requireClinic } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";
import { removeService, saveService } from "@/server/setup/actions";

export const dynamic = "force-dynamic";

type Service = Awaited<ReturnType<ReturnType<typeof clinicDb>["services"]["list"]>>[number];

export default async function ServicesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const services = await clinicDb(db, clinic.id).services.list();
  const t = await getTranslations("services");

  const fields = (s?: Service) => (
    <div className={styles.fields}>
      {s ? <input type="hidden" name="id" value={s.id} /> : null}
      <div className={styles.wide}>
        <Input name="name" required minLength={2} maxLength={60} defaultValue={s ? (s.name[locale as "fr"] ?? Object.values(s.name)[0]) : undefined} label={t("fields.name")} />
      </div>
      <Input name="durationMinutes" type="number" inputMode="numeric" required min={5} max={480} step={5} defaultValue={s?.durationMinutes ?? 30} label={t("fields.duration")} />
      <Input name="bufferAfterMinutes" type="number" inputMode="numeric" required min={0} max={120} step={5} defaultValue={s?.bufferAfterMinutes ?? 0} label={t("fields.buffer")} description={t("hints.buffer")} />
      <Input name="price" type="number" inputMode="decimal" min={0} step="0.01" defaultValue={s?.priceMinor == null ? undefined : s.priceMinor / 100} label={t("fields.price", { currency: clinic.currency })} description={t("hints.price")} />
      <label className={`${styles.check} ${styles.wide}`}>
        <input type="checkbox" name="bookableOnline" defaultChecked={s?.bookableOnline ?? true} />
        {t("fields.online")}
      </label>
    </div>
  );

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t("lead")}</p>
        <Link className={styles.link} href={`/${clinic.slug}`} target="_blank">
          {t("openBookingPage")}
        </Link>
      </header>
      <div className={styles.stack}>
        {services.map((s) => (
          <section key={s.id} className={styles.card} aria-label={s.name[locale as "fr"] ?? Object.values(s.name)[0]}>
            <ActionForm action={saveService} submitLabel={t("save")}>
              {fields(s)}
            </ActionForm>
            <ActionForm action={removeService} submitLabel={t("remove")} variant="ghost" confirmText={t("removeQuestion")} className={styles.remove}>
              <input type="hidden" name="id" value={s.id} />
            </ActionForm>
          </section>
        ))}
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("add.title")}</h2>
          <ActionForm action={saveService} submitLabel={t("add.submit")} resetOnSuccess>
            {fields()}
          </ActionForm>
        </section>
      </div>
    </>
  );
}
