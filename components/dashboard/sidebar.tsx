"use client";

import { BarChart3, CalendarDays, CalendarRange, ClipboardList, Clock, ListChecks, Inbox, LogOut, MessageCircle, Palette, PenLine, Send, Settings, Share2, UserCog, Users } from "lucide-react";
import { signOut } from "@/server/auth/actions";
import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import styles from "./shell.module.css";

const ITEMS = [
  { href: "/dashboard", key: "today", icon: CalendarDays },
  { href: "/dashboard/calendar", key: "calendar", icon: CalendarRange },
  { href: "/dashboard/to-send", key: "toSend", icon: Send },
  { href: "/dashboard/inbox", key: "inbox", icon: Inbox },
  { href: "/dashboard/appointments", key: "appointments", icon: ListChecks },
  { href: "/dashboard/patients", key: "patients", icon: Users },
  { href: "/dashboard/services", key: "services", icon: ClipboardList },
  { href: "/dashboard/availability", key: "availability", icon: Clock },
  { href: "/dashboard/team", key: "team", icon: UserCog },
  { href: "/dashboard/messages", key: "messages", icon: PenLine },
  { href: "/dashboard/whatsapp", key: "whatsapp", icon: MessageCircle },
  { href: "/dashboard/branding", key: "branding", icon: Palette, owner: true },
  { href: "/dashboard/share", key: "share", icon: Share2 },
  { href: "/dashboard/analytics", key: "analytics", icon: BarChart3, owner: true },
  { href: "/dashboard/settings", key: "settings", icon: Settings, owner: true },
] as const;

export function Sidebar({ clinicName, owner }: { clinicName: string; owner: boolean }) {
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
          {ITEMS.filter((item) => owner || !("owner" in item)).map(({ href, key, icon: Icon }) => (
            <li key={href}>
              <Link href={href} className={styles.link} aria-current={pathname === href ? "page" : undefined}>
                <Icon size={18} aria-hidden="true" />
                {t(`nav.${key}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className={styles.footer}>
        <form action={signOut}>
          <button type="submit" className={styles.link}>
            <LogOut size={18} aria-hidden="true" />
            {t("nav.signOut")}
          </button>
        </form>
        <nav aria-label={t("language.label")} className={styles.langs}>
          {routing.locales.map((l) => (
            <Link key={l} href={pathname} locale={l} lang={l} className={styles.lang} aria-current={l === locale ? "true" : undefined}>
              {t(`language.${l}`)}
            </Link>
          ))}
        </nav>
      </div>
    </aside>
  );
}
