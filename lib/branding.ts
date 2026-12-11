// A clinic's brand: one colour, a logo, a cover image, a welcome text per language and the
// "Powered by" line. Stored as JSON on the clinic, checked with this schema on every save and read.
import { z } from "zod";

export const BRAND_IMAGES = ["logo", "cover"] as const;
export type BrandImage = (typeof BRAND_IMAGES)[number];

/** Final sizes, drawn in the browser before upload: re-drawing also drops the photo's metadata. */
export const IMAGE_SIZE = { logo: { width: 256, height: 256, fit: "contain" }, cover: { width: 1200, height: 630, fit: "cover" } } as const;
export const MAX_IMAGE_BYTES = 400_000;

const welcome = z.string().trim().max(300);
export const brandingSchema = z.object({
  color: z.string().regex(/^#[0-9a-f]{6}$/).optional(),
  // The upload time of each image: part of its address, so a new upload is never served from cache.
  logo: z.number().int().positive().optional(),
  cover: z.number().int().positive().optional(),
  welcome: z.object({ fr: welcome, ar: welcome, en: welcome }).partial().optional(),
  hideCredit: z.boolean().optional(),
});
export type Branding = z.infer<typeof brandingSchema>;

/** Whatever is stored, the app only ever sees a valid brand; anything broken falls back to the default. */
export const brandingOf = (value: unknown): Branding => brandingSchema.catch({}).parse(value ?? {});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two #rrggbb colours, from 1 to 21. */
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** White or near-black, whichever reads better on the brand colour. */
export const textOn = (color: string) => (contrast(color, "#ffffff") >= contrast(color, "#111111") ? "#ffffff" : "#111111");

/** Button text on the brand colour stays below WCAG AA (4.5 to 1) whatever text colour is chosen. */
export const lowContrast = (color: string) => contrast(color, textOn(color)) < 4.5;

/** CSS variables for the booking page. Without a colour the page keeps the app's own colours. */
export function brandStyle(b: Branding): Record<string, string> {
  if (!b.color) return {};
  return { "--brand": b.color, "--brand-text": textOn(b.color) };
}

export const imageUrl = (clinicId: string, kind: BrandImage, version: number) => `/api/brand/${clinicId}/${kind}?v=${version}`;

/** The first bytes of a PNG, JPEG or WebP file. The browser sends one of these after re-drawing. */
export function imageType(bytes: Uint8Array) {
  const at = (offset: number, ...values: number[]) => values.every((v, i) => bytes[offset + i] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
}
