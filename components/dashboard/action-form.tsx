"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/arc/alert/alert";
import { Button, type ButtonVariant } from "@/components/arc/button/button";
import { useRouter } from "@/i18n/navigation";
import type { SetupResult } from "@/server/setup/actions";
import styles from "./setup.module.css";

type Props = {
  action: (form: FormData) => Promise<SetupResult>;
  submitLabel: string;
  variant?: ButtonVariant;
  /** Asked before sending, for actions that cannot be undone. */
  confirmText?: string;
  /** Empties the fields after a success: for "add" forms. */
  resetOnSuccess?: boolean;
  className?: string;
  children?: React.ReactNode;
};

/** A settings form. Unlike a plain form action it keeps what was typed when the server refuses it. */
export function ActionForm({ action, submitLabel, variant = "primary", confirmText, resetOnSuccess, className, children }: Props) {
  const t = useTranslations("setup");
  const router = useRouter();
  const [result, setResult] = useState<SetupResult>();
  const [pending, start] = useTransition();
  return (
    <form
      className={[styles.form, className].filter(Boolean).join(" ")}
      onChange={() => setResult(undefined)}
      onSubmit={(event) => {
        event.preventDefault();
        if (confirmText && !window.confirm(confirmText)) return;
        const form = event.currentTarget;
        start(async () => {
          const next = await action(new FormData(form));
          setResult(next);
          if (!next.ok) return;
          if (resetOnSuccess) form.reset();
          router.refresh();
        });
      }}
    >
      {children}
      {result && !result.ok ? <Alert tone="danger" title={t(`errors.${result.error}`)} /> : null}
      <div className={styles.submit}>
        <Button type="submit" variant={variant} loading={pending}>
          {submitLabel}
        </Button>
        <span role="status" className={styles.saved}>
          {result?.ok && !resetOnSuccess ? t("saved") : null}
        </span>
      </div>
    </form>
  );
}
