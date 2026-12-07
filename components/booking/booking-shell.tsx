import { getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import styles from "./booking.module.css";

type Props = { clinicName: string; href: { pathname: string; query?: Record<string, string> }; children: React.ReactNode };

/** The frame every public page shares: clinic name, language choice, one card. */
export async function BookingShell({ clinicName, href, children }: Props) {
  const t = await getTranslations();
  const locale = await getLocale();
  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <div className={styles.top}>
          <span className={styles.brand}>{clinicName}</span>
          <nav aria-label={t("language.label")} className={styles.langs}>
            {routing.locales.map((l) => (
              <Link key={l} href={href} locale={l} lang={l} className={styles.lang} aria-current={l === locale ? "true" : undefined}>
                {t(`language.${l}`)}
              </Link>
            ))}
          </nav>
        </div>
        <div className={styles.card}>{children}</div>
      </div>
    </main>
  );
}
