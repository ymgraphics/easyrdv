"use client";

import { useState } from "react";
import { fill, unknownVariables, type Variables } from "@/lib/messages";
import { resetTemplate, saveTemplate } from "@/server/setup/actions";
import { ActionForm } from "./action-form";
import styles from "./setup.module.css";

type Props = {
  messageKey: string;
  locale: string;
  language: string;
  /** The clinic's own text, or the default one. */
  body: string;
  isCustom: boolean;
  sample: Variables;
  labels: { text: string; preview: string; save: string; reset: string; resetQuestion: string; unknown: string };
};

/** One message in one language: the text on top, and below it what a patient would receive. */
export function TemplateEditor({ messageKey, locale, language, body, isCustom, sample, labels }: Props) {
  const [value, setValue] = useState(body);
  const unknown = unknownVariables(value);
  const fields = (
    <>
      <input type="hidden" name="key" value={messageKey} />
      <input type="hidden" name="locale" value={locale} />
    </>
  );
  return (
    <div className={styles.template}>
      <ActionForm action={saveTemplate} submitLabel={labels.save} variant="secondary">
        {fields}
        <label className={styles.textLabel}>
          {labels.text} ({language})
          <textarea className={styles.textarea} name="body" lang={locale} dir="auto" rows={4} minLength={10} maxLength={600} required value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        {unknown.length ? <p className={styles.warning}>{labels.unknown.replace("{list}", unknown.map((k) => `{${k}}`).join(" "))}</p> : null}
        <div>
          <p className={styles.muted}>{labels.preview}</p>
          <p className={styles.message} lang={locale} dir="auto" aria-live="polite">
            {fill(value, sample)}
          </p>
        </div>
      </ActionForm>
      {isCustom ? (
        <ActionForm action={resetTemplate} submitLabel={labels.reset} variant="ghost" confirmText={labels.resetQuestion}>
          {fields}
        </ActionForm>
      ) : null}
    </div>
  );
}
