import { env } from "cloudflare:workers";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { renderSVG } from "uqr";
import { CopyField, PngDownload, PrintButton } from "@/components/dashboard/share-tools";
import share from "@/components/dashboard/share.module.css";
import styles from "@/components/dashboard/setup.module.css";
import { brandingOf, brandStyle, imageUrl } from "@/lib/branding";
import { requireClinic } from "@/server/auth/session";

export const dynamic = "force-dynamic";

const CHANNELS = ["instagram", "facebook", "google"] as const;

// Everything a clinic needs to hand out its booking link. Each variant carries ?src= so the
// Analytics screen can say where bookings come from (see channelOf in server/analytics/funnel.ts).
export default async function SharePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic } = await requireClinic(locale);
  const t = await getTranslations("share");
  const brand = brandingOf(clinic.branding);

  const link = `${env.APP_URL.replace(/\/$/, "")}/${clinic.slug}`;
  const tagged = (src: string) => `${link}?src=${src}`;
  const qr = renderSVG(tagged("qr"));
  const embedTitle = t("widget.frameTitle", { clinic: clinic.name }).replaceAll("\"", "&quot;");
  // shortcut: fixed height, the booking page does not report its size; add a postMessage resize if clinics ask
  const iframe = `<iframe src="${tagged("widget")}" title="${embedTitle}" style="width:100%;max-width:480px;height:760px;border:0" loading="lazy"></iframe>`;
  const script = `<script src="${new URL("/embed.js", env.APP_URL).href}" data-clinic="${clinic.slug}" data-title="${embedTitle}" async></script>`;

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t("lead")}</p>
      </header>
      <div className={styles.stack}>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("link.title")}</h2>
          <CopyField label={t("link.label")} value={link} />
          <div className={styles.moves}>
            <a className={styles.whatsapp} href={`https://wa.me/?text=${encodeURIComponent(t("link.whatsappText", { clinic: clinic.name, link }))}`} target="_blank" rel="noreferrer">
              {t("link.whatsapp")}
            </a>
            <a className={styles.link} href={link} target="_blank" rel="noreferrer">
              {t("link.open")}
            </a>
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("qr.title")}</h2>
          <p className={styles.muted}>{t("qr.text")}</p>
          <div className={styles.qr} role="img" aria-label={t("qr.alt", { clinic: clinic.name })} dangerouslySetInnerHTML={{ __html: qr }} />
          <div className={styles.moves}>
            <PngDownload svg={qr} filename={`${clinic.slug}-qr.png`} />
            <a className={styles.link} href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`} download={`${clinic.slug}-qr.svg`}>
              {t("qr.svg")}
            </a>
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("poster.title")}</h2>
          <p className={styles.muted}>{t("poster.text")}</p>
          <div className={share.poster} style={brandStyle(brand)}>
            {brand.logo ? <img className={share.posterLogo} src={imageUrl(clinic.id, "logo", brand.logo)} alt="" width={96} height={96} /> : null}
            <p className={share.posterName}>{clinic.name}</p>
            <p>{t("poster.headline")}</p>
            <div className={share.posterQr} dangerouslySetInnerHTML={{ __html: renderSVG(tagged("poster")) }} />
            <p>{t("poster.scan")}</p>
            <p className={share.posterLink} dir="ltr">{link.replace(/^https?:\/\//, "")}</p>
            {clinic.address ? <p>{clinic.address}</p> : null}
          </div>
          <div className={styles.moves}>
            <PrintButton />
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("widget.title")}</h2>
          <p className={styles.muted}>{t("widget.text")}</p>
          <CopyField label={t("widget.script")} value={script} code />
          <CopyField label={t("widget.iframe")} value={iframe} code />
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("channels.title")}</h2>
          <p className={styles.muted}>{t("channels.text")}</p>
          <div className={share.channels}>
            {CHANNELS.map((c) => (
              <CopyField key={c} label={t(`channels.${c}`)} value={tagged(c)} />
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
