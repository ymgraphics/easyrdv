"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/arc/button/button";
import { useCopyFeedback } from "@/components/arc/lib/use-copy-feedback";
import styles from "./share.module.css";

/** A read-only field with a Copy button: a link or a code snippet. */
export function CopyField({ label, value, code = false }: { label: string; value: string; code?: boolean }) {
  const t = useTranslations("share");
  const id = useId();
  const { copy, state } = useCopyFeedback();
  const Field = code ? "textarea" : "input";
  return (
    <div className={styles.copy}>
      <label htmlFor={id}>{label}</label>
      <div className={styles.copyRow}>
        <Field id={id} readOnly value={value} dir="ltr" rows={code ? 3 : undefined} className={code ? styles.code : undefined} onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="secondary" onClick={() => copy(value)}>
          {state === "copied" ? t("copied") : t("copy")}
        </Button>
      </div>
      <span role="status" className="visually-hidden">{state === "copied" ? t("copied") : ""}</span>
    </div>
  );
}

/** Draws the QR code's SVG on a canvas and downloads it as a PNG big enough to print. */
export function PngDownload({ svg, filename }: { svg: string; filename: string }) {
  const t = useTranslations("share");
  const download = () => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1024;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 1024, 1024);
      ctx.drawImage(image, 0, 0, 1024, 1024);
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/png");
      a.download = filename;
      a.click();
    };
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  };
  return (
    <Button type="button" variant="secondary" onClick={download}>
      {t("qr.png")}
    </Button>
  );
}

export function PrintButton() {
  const t = useTranslations("share");
  return (
    <Button type="button" onClick={() => window.print()}>
      {t("poster.print")}
    </Button>
  );
}
