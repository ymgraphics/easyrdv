import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="text-2xl font-semibold">{t("app.name")}</h1>
      <p className="mt-2">{t("app.tagline")}</p>
      <nav aria-label={t("language.label")} className="mt-6 flex gap-4">
        {routing.locales.map((l) => (
          <Link key={l} href="/" locale={l} className="underline ps-0 pe-2 py-3">
            {t(`language.${l}`)}
          </Link>
        ))}
      </nav>
    </main>
  );
}
