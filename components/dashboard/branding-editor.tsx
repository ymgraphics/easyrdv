"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { useRouter } from "@/i18n/navigation";
import { BRAND_IMAGES, type BrandImage, type Branding, IMAGE_SIZE, MAX_IMAGE_BYTES, brandStyle, imageUrl, lowContrast } from "@/lib/branding";
import { removeBrandImage, resetBranding, saveBranding, undoBranding, uploadBrandImage } from "@/server/branding/actions";
import { ActionForm } from "./action-form";
import styles from "./branding.module.css";
import setup from "./setup.module.css";

const LOCALES = ["fr", "ar", "en"] as const;
const DEFAULT_COLOR = "#111111";

/** Draws the picture at its final size: smaller to upload, and the photo's metadata (place, camera) is gone. */
async function redraw(file: File, kind: BrandImage) {
  const { width, height, fit } = IMAGE_SIZE[kind];
  const bitmap = await createImageBitmap(file);
  const scale = fit === "cover" ? Math.max(width / bitmap.width, height / bitmap.height) : Math.min(width / bitmap.width, height / bitmap.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = fit === "cover" ? width : Math.round(bitmap.width * scale);
  canvas.height = fit === "cover" ? height : Math.round(bitmap.height * scale);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  canvas.getContext("2d")!.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  // A logo keeps its transparent background; a cover is a photo.
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, kind === "logo" ? "image/png" : "image/jpeg", 0.85));
}

type Props = { clinic: { id: string; name: string }; brand: Branding; canUndo: boolean };

export function BrandingEditor({ clinic, brand, canUndo }: Props) {
  const t = useTranslations("branding");
  const tb = useTranslations("booking");
  const router = useRouter();
  const [color, setColor] = useState(brand.color ?? "");
  const [welcome, setWelcome] = useState<Record<string, string>>({ fr: "", ar: "", en: "", ...brand.welcome });
  const [credit, setCredit] = useState(!brand.hideCredit);
  const [previewLocale, setPreviewLocale] = useState<(typeof LOCALES)[number]>("fr");
  const [imageError, setImageError] = useState(false);
  const [uploading, start] = useTransition();

  const upload = (kind: BrandImage, file: File | undefined) => {
    if (!file) return;
    setImageError(false);
    start(async () => {
      const blob = file.type.startsWith("image/") ? await redraw(file, kind).catch(() => null) : null;
      if (!blob || blob.size > MAX_IMAGE_BYTES) return setImageError(true);
      const form = new FormData();
      form.set("kind", kind);
      form.set("file", blob);
      const result = await uploadBrandImage(form);
      if (!result.ok) return setImageError(true);
      router.refresh();
    });
  };

  const live: Branding = { ...brand, color: color || undefined };
  const weak = color && lowContrast(color);

  return (
    <div className={styles.layout}>
      <div className={setup.stack}>
        <section className={setup.card}>
          <h2 className={setup.cardTitle}>{t("images.title")}</h2>
          <p className={setup.muted}>{t("images.text")}</p>
          {BRAND_IMAGES.map((kind) => (
            <div key={kind} className={styles.image}>
              <label className={setup.textLabel}>
                {t(`images.${kind}`)}
                <span className={setup.muted}>{t(`images.${kind}Hint`)}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading} onChange={(e) => upload(kind, e.currentTarget.files?.[0])} />
              </label>
              {brand[kind] ? (
                <ActionForm action={removeBrandImage} submitLabel={t("images.remove")} variant="secondary">
                  <input type="hidden" name="kind" value={kind} />
                </ActionForm>
              ) : null}
            </div>
          ))}
          {uploading ? <p className={setup.muted} role="status">{t("images.uploading")}</p> : null}
          {imageError ? <Alert tone="danger" title={t("images.error")} /> : null}
        </section>

        <section className={setup.card}>
          <h2 className={setup.cardTitle}>{t("style.title")}</h2>
          <ActionForm action={saveBranding} submitLabel={t("save")}>
            <div className={styles.color}>
              <label className={setup.textLabel}>
                {t("style.color")}
                <input type="color" value={color || DEFAULT_COLOR} onChange={(e) => setColor(e.currentTarget.value)} className={styles.swatch} />
              </label>
              <input type="hidden" name="color" value={color} />
              {color ? (
                <Button type="button" variant="ghost" onClick={() => setColor("")}>
                  {t("style.noColor")}
                </Button>
              ) : (
                <span className={setup.muted}>{t("style.defaultColor")}</span>
              )}
            </div>
            {weak ? <p className={setup.warning} role="status">{t("style.lowContrast")}</p> : null}
            {LOCALES.map((l) => (
              <label key={l} className={setup.textLabel}>
                {t("style.welcome", { language: t(`languages.${l}`) })}
                <textarea
                  name={`welcome_${l}`}
                  className={setup.textarea}
                  rows={3}
                  maxLength={300}
                  lang={l}
                  dir={l === "ar" ? "rtl" : "ltr"}
                  value={welcome[l]}
                  onFocus={() => setPreviewLocale(l)}
                  onChange={(e) => setWelcome({ ...welcome, [l]: e.currentTarget.value })}
                />
              </label>
            ))}
            <label className={setup.check}>
              <input type="checkbox" name="credit" checked={credit} onChange={(e) => setCredit(e.currentTarget.checked)} />
              {t("style.credit")}
            </label>
          </ActionForm>
        </section>

        <section className={setup.card}>
          <h2 className={setup.cardTitle}>{t("history.title")}</h2>
          <p className={setup.muted}>{t("history.text")}</p>
          <div className={setup.moves}>
            {canUndo ? <ActionForm action={undoBranding} submitLabel={t("history.undo")} variant="secondary" /> : null}
            <ActionForm action={resetBranding} submitLabel={t("history.reset")} variant="secondary" confirmText={t("history.confirmReset")} />
          </div>
        </section>
      </div>

      <aside className={styles.previewColumn} aria-label={t("preview.label")}>
        <p className={setup.muted}>{t("preview.text")}</p>
        {/* The booking page in miniature, redrawn as you type. Saved changes reach patients at once. */}
        <div className={styles.preview} style={brandStyle(live)} lang={previewLocale} dir={previewLocale === "ar" ? "rtl" : "ltr"}>
          <div className={styles.previewTop}>
            {brand.logo ? <img src={imageUrl(clinic.id, "logo", brand.logo)} alt="" width={28} height={28} /> : null}
            <span>{clinic.name}</span>
          </div>
          {brand.cover ? <img className={styles.previewCover} src={imageUrl(clinic.id, "cover", brand.cover)} alt="" /> : null}
          <div className={styles.previewCard}>
            {welcome[previewLocale] ? <p className={styles.previewWelcome}>{welcome[previewLocale]}</p> : null}
            <span className={styles.previewChip}>09:30</span>
            <span className={styles.previewButton}>{t("preview.button")}</span>
          </div>
          {credit ? <p className={styles.previewCredit}>{tb.rich("credit", { app: (chunks) => <span>{chunks}</span> })}</p> : null}
        </div>
      </aside>
    </div>
  );
}

