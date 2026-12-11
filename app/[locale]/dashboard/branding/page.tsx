import { getTranslations, setRequestLocale } from "next-intl/server";
import { BrandingEditor } from "@/components/dashboard/branding-editor";
import setup from "@/components/dashboard/setup.module.css";
import { requireClinic } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";

export const dynamic = "force-dynamic";

export default async function BrandingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic, role } = await requireClinic(locale);
  const t = await getTranslations("branding");
  const header = (lead: string) => (
    <header className={setup.head}>
      <h1 className={setup.title}>{t("title")}</h1>
      <p className={setup.lead}>{lead}</p>
    </header>
  );
  if (role !== "owner") return header(t("ownerOnly"));
  const brand = await clinicDb(db, clinic.id).branding.get();
  return (
    <>
      {header(t("lead"))}
      {/* A new key after an upload, an undo or a reset shows the saved values again. */}
      <BrandingEditor key={JSON.stringify(brand)} clinic={{ id: clinic.id, name: clinic.name }} brand={brand} canUndo={clinic.brandingPrevious != null} />
    </>
  );
}
