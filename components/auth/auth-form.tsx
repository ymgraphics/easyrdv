"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import type { FormState } from "@/server/auth/actions";
import styles from "./auth.module.css";

type Field = { name: string; type?: string; autoComplete?: string; described?: boolean; dir?: "ltr" };

const FIELDS = {
  signUp: [
    { name: "name", autoComplete: "name" },
    { name: "email", type: "email", autoComplete: "email", dir: "ltr" },
    { name: "password", type: "password", autoComplete: "new-password", described: true, dir: "ltr" },
  ],
  signIn: [
    { name: "email", type: "email", autoComplete: "email", dir: "ltr" },
    { name: "password", type: "password", autoComplete: "current-password", dir: "ltr" },
  ],
  forgot: [{ name: "email", type: "email", autoComplete: "email", dir: "ltr" }],
  reset: [{ name: "password", type: "password", autoComplete: "new-password", described: true, dir: "ltr" }],
  newClinic: [
    { name: "name", autoComplete: "organization" },
    { name: "slug", described: true, dir: "ltr" },
  ],
} satisfies Record<string, Field[]>;

type Props = { kind: keyof typeof FIELDS; action: (state: FormState, form: FormData) => Promise<FormState> };

export function AuthForm({ kind, action }: Props) {
  const t = useTranslations("auth");
  const [state, submit, pending] = useActionState(action, undefined);

  if (state?.notice) return <Alert tone="success" title={t(`notices.${state.notice}.title`)}>{t(`notices.${state.notice}.body`)}</Alert>;

  return (
    <form action={submit} className={styles.form}>
      {state?.error ? <Alert tone="danger" title={t(`errors.${state.error}`)} /> : null}
      {(FIELDS[kind] as Field[]).map((f) => (
        <Input
          key={f.name}
          name={f.name}
          type={f.type ?? "text"}
          autoComplete={f.autoComplete}
          dir={f.dir}
          required
          label={t(`${kind}.fields.${f.name}`)}
          description={f.described ? t(`${kind}.hints.${f.name}`) : undefined}
        />
      ))}
      <Button type="submit" loading={pending}>
        {t(`${kind}.submit`)}
      </Button>
    </form>
  );
}
