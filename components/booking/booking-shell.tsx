import { getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { brandingOf, brandStyle, imageUrl } from "@/lib/branding";
import styles from "./booking.module.css";

type Props = {
  clinic: { id: string; name: string; branding: unknown };
  href: { pathname: string; query?: Record<string, string> };
  children: React.ReactNode;
};

/** The frame every public page shares: the clinic's brand, the language choice, one card. */
export async function BookingShell({ clinic, href, children }: Props) {
  const t = await getTranslations();
  const locale = await getLocale();
  const brand = brandingOf(clinic.branding);
  return (
    <main className={styles.page} style={brandStyle(brand)}>
      <div className={styles.column}>
        <div className={styles.top}>
          <span className={styles.brand}>
            {brand.logo ? <img className={styles.logo} src={imageUrl(clinic.id, "logo", brand.logo)} alt="" width={36} height={36} /> : null}
            {clinic.name}
          </span>
          <nav aria-label={t("language.label")} className={styles.langs}>
            {routing.locales.map((l) => (
              <Link key={l} href={href} locale={l} lang={l} className={styles.lang} aria-current={l === locale ? "true" : undefined}>
                {t(`language.${l}`)}
              </Link>
            ))}
          </nav>
        </div>
        {brand.cover ? <img className={styles.cover} src={imageUrl(clinic.id, "cover", brand.cover)} alt="" width={1200} height={630} /> : null}
        <div className={styles.card}>{children}</div>
        {brand.hideCredit ? null : (
          <p className={styles.credit}>
            {t.rich("booking.credit", { app: (chunks) => <a href="https://github.com/ymgraphics/easyrdv">{chunks}</a> })}
          </p>
        )}
      </div>
    </main>
  );
}
