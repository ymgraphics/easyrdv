import { env } from "cloudflare:workers";
import { z } from "zod";
import { hashToken } from "@/server/booking/queries";
import { db } from "@/server/db/client";
import { gatewayDb } from "@/server/db/scoped";
import { sendEmail } from "@/server/email";
import { messageBody } from "@/server/notifications/render";

const id = z.string().min(1).max(64);
const body = z.object({
  boot: z.boolean().optional(),
  sessions: z
    .array(z.object({ clinicId: id, status: z.enum(["starting", "linking", "connected", "disconnected", "banned"]), qr: z.string().max(1000).optional(), number: z.string().regex(/^\+\d{6,15}$/).optional() }))
    .max(500),
  results: z.array(z.object({ id, clinicId: id, ok: z.boolean(), gatewayMessageId: z.string().max(128).optional(), error: z.enum(["not_on_whatsapp", "send_failed"]).optional() })).max(500),
  inbound: z.array(z.object({ clinicId: id, id: z.string().min(1).max(128), phone: z.string().regex(/^\+\d{6,15}$/), text: z.string().min(1).max(500) })).max(500).default([]),
  receipts: z.array(z.object({ clinicId: id, id: z.string().min(1).max(128), status: z.enum(["delivered", "read"]) })).max(500).default([]),
});

/**
 * The WhatsApp gateway calls this every few seconds: it reports the state of each clinic's link
 * and what it sent, and receives which links to keep and the next messages to send. The gateway
 * proves itself with GATEWAY_SECRET; while that setting is empty this address does not exist.
 */
export async function POST(request: Request) {
  const secret = env.GATEWAY_SECRET;
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  // Hashes are compared so the time taken says nothing about the secret.
  if (!secret || (await hashToken(given)) !== (await hashToken(secret))) return new Response(null, { status: 404 });
  const input = body.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400 });

  const gateway = gatewayDb(db);
  if (input.data.boot) await gateway.release();
  for (const result of input.data.results) await gateway.settle(result);
  for (const receipt of input.data.receipts) await gateway.receipt(receipt);
  for (const reply of input.data.inbound) await gateway.inbound(reply);
  for (const clinicId of await gateway.report(input.data.sessions)) {
    for (const to of await gateway.ownerEmails(clinicId)) await sendEmail({ to, template: "whatsappDown", url: "/dashboard/whatsapp" });
  }

  const connected = input.data.sessions.filter((s) => s.status === "connected").map((s) => s.clinicId);
  const claimed = await gateway.claim(connected);
  const custom = await gateway.templates([...new Set(claimed.map((m) => m.clinicId))]);
  const messages = await Promise.all(
    claimed.map(async (m) => ({
      id: m.id,
      clinicId: m.clinicId,
      phone: m.phone,
      text: await messageBody(m, { name: m.clinic, timezone: m.timezone, slug: m.slug, address: m.address }, custom.filter((c) => c.clinicId === m.clinicId), true),
    })),
  );
  return Response.json({ want: await gateway.wanted(), messages }, { headers: { "cache-control": "no-store" } });
}
