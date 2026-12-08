import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import type { FormState } from "@/server/auth/actions";
import { AuthForm } from "./auth-form";
import styles from "./auth.module.css";

type Props = {
  kind: "signUp" | "signIn" | "newClinic" | "forgot" | "reset";
  action: (state: FormState, form: FormData) => Promise<FormState>;
  alternative?: { href: string; kind: "signUp" | "signIn" };
};

export async function AuthPage({ kind, action, alternative }: Props) {
  const t = await getTranslations();
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <header className={styles.head}>
          <span className={styles.brand}>{t("app.name")}</span>
          <h1 className={styles.title}>{t(`auth.${kind}.title`)}</h1>
          <p className={styles.lead}>{t(`auth.${kind}.lead`)}</p>
        </header>
        <AuthForm kind={kind} action={action} />
        {kind === "signIn" ? (
          <p className={styles.foot}>
            <Link href="/forgot-password">{t("auth.signIn.forgot")}</Link>
          </p>
        ) : null}
        {alternative ? (
          <p className={styles.foot}>
            {t(`auth.${kind}.alternative`)} <Link href={alternative.href}>{t(`auth.${alternative.kind}.title`)}</Link>
          </p>
        ) : null}
      </div>
    </main>
  );
}
