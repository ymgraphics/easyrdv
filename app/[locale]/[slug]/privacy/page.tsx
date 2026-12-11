import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { BookingShell } from "@/components/booking/booking-shell";
import styles from "@/components/booking/booking.module.css";
import { Link } from "@/i18n/navigation";
import { bookingContext } from "@/server/booking/queries";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const ctx = await bookingContext(slug);
  const t = await getTranslations({ locale, namespace: "privacyPage" });
  return ctx ? { title: `${t("title")} · ${ctx.clinic.name}` } : {};
}

/** The clinic's own privacy policy in the patient's language, or a plain default that says what the app does. */
export default async function PrivacyPage({ params }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const ctx = await bookingContext(slug);
  if (!ctx) notFound();
  const { clinic } = ctx;
  const t = await getTranslations("privacyPage");
  const policies = clinic.privacyPolicy ?? {};
  const text = policies[locale as "fr"] ?? Object.values(policies).find(Boolean);
  return (
    <BookingShell clinic={clinic} href={{ pathname: `/${slug}/privacy` }}>
      <h1 className={styles.title}>{t("title")}</h1>
      {/* Plain text the owner wrote: React escapes it, and line breaks are kept by CSS. */}
      <p className={styles.welcome}>{text ?? t("default", { clinic: clinic.name })}</p>
      <Link href={`/${slug}`} className={styles.link}>
        {t("back")}
      </Link>
    </BookingShell>
  );
}
