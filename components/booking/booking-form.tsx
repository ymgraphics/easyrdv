"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Link } from "@/i18n/navigation";
import { bookAppointment, holdSlot } from "@/server/booking/actions";
import styles from "./booking.module.css";

export function BookingForm({ slug, serviceId, startAt, sourceTag }: { slug: string; serviceId: string; startAt: number; sourceTag?: string }) {
  const t = useTranslations("booking");
  const [state, submit, pending] = useActionState(bookAppointment, undefined);

  // Hold the time while the patient types. The token is remembered for this tab, so a reload
  // swaps the browser's own hold instead of being refused by it.
  const [hold, setHold] = useState<{ token?: string }>();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    const key = `hold:${slug}:${serviceId}:${startAt}`;
    holdSlot(slug, serviceId, startAt, sessionStorage.getItem(key) ?? undefined)
      .then((result) => {
        if (result.token) sessionStorage.setItem(key, result.token);
        else sessionStorage.removeItem(key);
        setHold(result);
      })
      .catch(() => setHold({ token: undefined }));
  }, [slug, serviceId, startAt]);

  return (
    <form action={submit} className={styles.form}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="serviceId" value={serviceId} />
      <input type="hidden" name="startAt" value={startAt} />
      <input type="hidden" name="holdToken" value={hold?.token ?? ""} />
      {sourceTag ? <input type="hidden" name="src" value={sourceTag} /> : null}
      {state?.error ? <Alert tone="danger" title={t(`errors.${state.error}`)} /> : null}
      <p className={styles.muted} role="status">
        {hold?.token ? t("held") : hold ? t("notHeld") : null}
      </p>
      <Input name="name" defaultValue={state?.values.name} autoComplete="name" required minLength={2} maxLength={80} label={t("fields.name")} />
      <Input name="phone" defaultValue={state?.values.phone} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" required maxLength={24} label={t("fields.phone")} description={t("hints.phone")} />
      <label className={styles.check}>
        <input type="checkbox" name="firstVisit" defaultChecked={!!state?.values.firstVisit} />
        {t("fields.firstVisit")}
      </label>
      <label className={styles.check}>
        <input type="checkbox" name="privacy" required defaultChecked={!!state?.values.privacy} />
        <span>
          {t("consent.privacy")}{" "}
          {/* A new tab, so the patient does not lose what they typed. */}
          <Link href={`/${slug}/privacy`} target="_blank" className={styles.inlineLink}>
            {t("consent.readPolicy")}
          </Link>
        </span>
      </label>
      <label className={styles.check}>
        <input type="checkbox" name="whatsapp" defaultChecked={!!state?.values.whatsapp} />
        {t("consent.whatsapp")}
      </label>
      <div className={styles.trap} aria-hidden="true">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <Button type="submit" loading={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}
