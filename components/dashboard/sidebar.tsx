"use client";

import { CalendarDays, ListChecks, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import styles from "./shell.module.css";

const ITEMS = [
  { href: "/dashboard", key: "today", icon: CalendarDays },
  { href: "/dashboard/appointments", key: "appointments", icon: ListChecks },
  { href: "/dashboard/patients", key: "patients", icon: Users },
] as const;

export function Sidebar({ clinicName }: { clinicName: string }) {
  const t = useTranslations();
  const pathname = usePathname();
  const locale = useLocale();
  return (
    <aside className={styles.sidebar}>
      <div className={styles.brand}>
        <span className={styles.brandName}>{t("app.name")}</span>
        <span className={styles.clinic}>{clinicName}</span>
      </div>
      <nav aria-label={t("nav.main")}>
        <ul className={styles.list}>
          {ITEMS.map(({ href, key, icon: Icon }) => (
            <li key={href}>
              <Link href={href} className={styles.link} aria-current={pathname === href ? "page" : undefined}>
                <Icon size={18} aria-hidden="true" />
                {t(`nav.${key}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label={t("language.label")} className={styles.langs}>
        {routing.locales.map((l) => (
          <Link key={l} href={pathname} locale={l} lang={l} className={styles.lang} aria-current={l === locale ? "true" : undefined}>
            {t(`language.${l}`)}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
