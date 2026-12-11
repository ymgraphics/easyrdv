"use server";

import { getLocale } from "next-intl/server";
import { z } from "zod";
import { BRAND_IMAGES, MAX_IMAGE_BYTES, imageType } from "@/lib/branding";
import { requireClinic } from "../auth/session";
import { db } from "../db/client";
import { clinicDb } from "../db/scoped";
import type { SetupResult } from "../setup/actions";

const fail = (error: string): SetupResult => ({ ok: false, error });
const done: SetupResult = { ok: true };

/** Branding is the owner's alone, as part 2 of the spec says. */
async function owner() {
  const { clinic, role } = await requireClinic(await getLocale());
  return role === "owner" ? clinicDb(db, clinic.id).branding : undefined;
}

const text = z.string().trim().max(300);
const brandForm = z.object({
  color: z.union([z.literal(""), z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/)]),
  welcome_fr: text,
  welcome_ar: text,
  welcome_en: text,
  credit: z.literal("on").optional(),
});

export async function saveBranding(form: FormData): Promise<SetupResult> {
  const brand = await owner();
  if (!brand) return fail("notAllowed");
  const input = brandForm.safeParse(Object.fromEntries(form));
  if (!input.success) return fail("invalidBrand");
  const { color, welcome_fr: fr, welcome_ar: ar, welcome_en: en, credit } = input.data;
  const { logo, cover } = await brand.get();
  await brand.save({ logo, cover, color: color || undefined, welcome: { fr, ar, en }, hideCredit: !credit || undefined });
  return done;
}

export async function uploadBrandImage(form: FormData): Promise<SetupResult> {
  const brand = await owner();
  if (!brand) return fail("notAllowed");
  const kind = z.enum(BRAND_IMAGES).safeParse(form.get("kind"));
  const file = form.get("file");
  if (!kind.success || !(file instanceof Blob) || file.size === 0 || file.size > MAX_IMAGE_BYTES) return fail("invalidImage");
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Trust the bytes, not the name or the type the browser claims.
  const type = imageType(bytes);
  if (!type) return fail("invalidImage");
  await brand.putImage(kind.data, type, Buffer.from(bytes));
  return done;
}

export async function removeBrandImage(form: FormData): Promise<SetupResult> {
  const brand = await owner();
  if (!brand) return fail("notAllowed");
  const kind = z.enum(BRAND_IMAGES).safeParse(form.get("kind"));
  if (!kind.success) return fail("invalidImage");
  await brand.save({ ...(await brand.get()), [kind.data]: undefined });
  return done;
}

export async function undoBranding(): Promise<SetupResult> {
  const brand = await owner();
  if (!brand) return fail("notAllowed");
  await brand.undo();
  return done;
}

export async function resetBranding(): Promise<SetupResult> {
  const brand = await owner();
  if (!brand) return fail("notAllowed");
  await brand.save({});
  return done;
}
