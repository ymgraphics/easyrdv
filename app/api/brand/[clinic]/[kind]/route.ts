import { z } from "zod";
import { BRAND_IMAGES } from "@/lib/branding";
import { db } from "@/server/db/client";
import { clinicDb } from "@/server/db/scoped";

const params = z.object({ clinic: z.string().regex(/^[A-Za-z0-9-]{8,64}$/), kind: z.enum(BRAND_IMAGES) });

/** A clinic's logo or cover, public like its booking page. Its address changes on every upload. */
export async function GET(_: Request, { params: raw }: { params: Promise<Record<string, string>> }) {
  const input = params.safeParse(await raw);
  if (!input.success) return new Response(null, { status: 404 });
  const image = await clinicDb(db, input.data.clinic).branding.image(input.data.kind);
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image.data), {
    headers: {
      "content-type": image.contentType,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    },
  });
}
