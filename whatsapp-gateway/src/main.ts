// The WhatsApp sender. It only makes outgoing calls: every few seconds it tells the app the state
// of each clinic's link and receives what to do. It listens on no port, so nothing on the
// internet can reach it.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { NotOnWhatsApp, openSession, type Session } from "./wa.ts";

const { APP_URL, GATEWAY_SECRET, ENCRYPTION_KEY, DATA_DIR = "./data" } = process.env;
if (!APP_URL || !GATEWAY_SECRET || !ENCRYPTION_KEY) {
  console.error("Set APP_URL, GATEWAY_SECRET and ENCRYPTION_KEY (see .env.example).");
  process.exit(1);
}

type Result = { id: string; clinicId: string; ok: boolean; gatewayMessageId?: string; error?: "not_on_whatsapp" | "send_failed" };
type Orders = { want: string[]; messages: { id: string; clinicId: string; phone: string; text: string }[] };

const sessions = new Map<string, Session | "failed">();
let results: Result[] = [];
let boot = true; // tells the app that anything it handed us before a restart was lost
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const fileOf = (clinicId: string) => join(DATA_DIR, `${clinicId.replace(/[^a-zA-Z0-9-]/g, "")}.enc`);

function deliver(session: Session, m: Orders["messages"][number]) {
  session.queue = session.queue.then(async () => {
    await wait(3000 + Math.random() * 5000); // a human-like gap between two messages
    try {
      results.push({ id: m.id, clinicId: m.clinicId, ok: true, gatewayMessageId: await session.send(m.phone, m.text) });
    } catch (e) {
      results.push({ id: m.id, clinicId: m.clinicId, ok: false, error: e instanceof NotOnWhatsApp ? "not_on_whatsapp" : "send_failed" });
    }
  });
}

async function tick() {
  const reported = [...sessions].map(([clinicId, s]) =>
    s === "failed" ? { clinicId, status: "disconnected" as const } : { clinicId, status: s.status, qr: s.qr, number: s.number },
  );
  const inbound = [...sessions].flatMap(([clinicId, s]) => (s === "failed" ? [] : s.inbox.splice(0).map((m) => ({ clinicId, ...m }))));
  const receipts = [...sessions].flatMap(([clinicId, s]) => (s === "failed" ? [] : s.receipts.splice(0).map((r) => ({ clinicId, ...r }))));
  const sending = results;
  results = [];
  let orders: Orders;
  try {
    const res = await fetch(new URL("/api/gateway/sync", APP_URL), {
      method: "POST",
      headers: { authorization: `Bearer ${GATEWAY_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ boot, sessions: reported, results: sending, inbound, receipts }),
    });
    if (!res.ok) throw new Error(`the app answered ${res.status}`);
    orders = (await res.json()) as Orders;
  } catch (e) {
    results = [...sending, ...results]; // report them on the next round
    for (const { clinicId, ...m } of inbound) {
      const session = sessions.get(clinicId);
      if (session && session !== "failed") session.inbox.unshift(m);
    }
    for (const { clinicId, ...r } of receipts) {
      const session = sessions.get(clinicId);
      if (session && session !== "failed") session.receipts.unshift(r);
    }
    throw e;
  }
  boot = false;

  // Close what the app no longer wants (unlinked, or it just learned the link ended).
  for (const { clinicId } of reported) {
    if (orders.want.includes(clinicId)) continue;
    const session = sessions.get(clinicId);
    sessions.delete(clinicId);
    if (session && session !== "failed") await session.close(true);
    console.log(`[gateway] clinic ${clinicId}: closed`);
  }
  for (const clinicId of orders.want) {
    if (sessions.has(clinicId)) continue;
    console.log(`[gateway] clinic ${clinicId}: opening`);
    // An unreadable credentials file is reported as a lost link; the file is left for a person to look at.
    sessions.set(clinicId, await openSession(fileOf(clinicId), ENCRYPTION_KEY!).catch((e) => (console.error(`[gateway] clinic ${clinicId}: ${e.message}`), "failed" as const)));
  }
  for (const m of orders.messages) {
    const session = sessions.get(m.clinicId);
    if (session && session !== "failed") deliver(session, m);
    else results.push({ id: m.id, clinicId: m.clinicId, ok: false, error: "send_failed" });
  }
}

await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
console.log(`[gateway] started, talking to ${APP_URL}`);
for (;;) {
  await tick().catch((e) => console.error(`[gateway] ${e.message}`));
  await wait(5000);
}
