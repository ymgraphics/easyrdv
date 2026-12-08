import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Input } from "@/components/arc/input/input";
import { ActionForm } from "@/components/dashboard/action-form";
import styles from "@/components/dashboard/setup.module.css";
import { requireClinic } from "@/server/auth/session";
import { cancelInvitation, inviteMember, removeMember } from "@/server/team/actions";
import { clinicMembers, pendingInvitations } from "@/server/team/queries";

export const dynamic = "force-dynamic";

const ROLES = ["owner", "staff", "practitioner"] as const;
type Role = (typeof ROLES)[number];
const known = (role: string | null): Role => (ROLES.includes(role as Role) ? (role as Role) : "staff");

export default async function TeamPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { clinic, role, user } = await requireClinic(locale);
  const isOwner = role === "owner";
  // Only the owner sees who was invited: an invitation shows a private email address.
  const [members, invitations] = await Promise.all([clinicMembers(clinic.id), isOwner ? pendingInvitations(clinic.id) : []]);
  const t = await getTranslations("team");
  const format = await getFormatter();

  return (
    <>
      <header className={styles.head}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lead}>{t(isOwner ? "lead" : "ownerOnly")}</p>
      </header>
      <div className={styles.stack}>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("members")}</h2>
          <ul className={styles.people}>
            {members.map((m) => (
              <li key={m.id}>
                <div>
                  <strong>{m.userId === user.id ? t("you", { name: m.name }) : m.name}</strong>
                  <span dir="ltr">{m.email}</span>
                  <span>{t(`roles.${known(m.role)}`)}</span>
                </div>
                {isOwner && m.role !== "owner" ? (
                  <ActionForm action={removeMember} submitLabel={t("remove")} variant="ghost" confirmText={t("removeQuestion", { name: m.name })}>
                    <input type="hidden" name="id" value={m.id} />
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
        {isOwner ? (
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("invite.title")}</h2>
            <p className={styles.muted}>{t("invite.hint")}</p>
            <ActionForm action={inviteMember} submitLabel={t("invite.submit")} resetOnSuccess>
              <div className={styles.fields}>
                <Input name="email" type="email" required maxLength={254} dir="ltr" autoComplete="off" label={t("invite.email")} />
                <label className={styles.select}>
                  {t("invite.role")}
                  <select name="role" required>
                    <option value="staff">{t("roles.staff")}</option>
                    <option value="practitioner">{t("roles.practitioner")}</option>
                  </select>
                </label>
              </div>
            </ActionForm>
            {invitations.length ? (
              <>
                <h3 className={styles.cardTitle}>{t("pending.title")}</h3>
                <ul className={styles.people}>
                  {invitations.map((i) => (
                    <li key={i.id}>
                      <div>
                        <strong dir="ltr">{i.email}</strong>
                        <span>{t(`roles.${known(i.role)}`)}</span>
                        <span>{t("pending.expires", { date: format.dateTime(i.expiresAt, { dateStyle: "medium", timeStyle: "short" }) })}</span>
                      </div>
                      <ActionForm action={cancelInvitation} submitLabel={t("pending.cancel")} variant="ghost">
                        <input type="hidden" name="id" value={i.id} />
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        ) : null}
      </div>
    </>
  );
}
