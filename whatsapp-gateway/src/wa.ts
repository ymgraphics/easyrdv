// The only file that talks to Baileys. WhatsApp changes its protocol without notice: when sending
// breaks, update the pinned `baileys` version and fix this file. Nothing else knows the library.
import makeWASocket, { DisconnectReason, isLidUser, isPnUser, type SocketConfig } from "baileys";
import { authState } from "./store.ts";

// Baileys logs phone numbers and message contents. None of it may reach our logs.
const silent: SocketConfig["logger"] = { level: "silent", child: () => silent, trace() {}, debug() {}, info() {}, warn() {}, error() {} };

export type Status = "starting" | "linking" | "connected" | "disconnected" | "banned";

export class NotOnWhatsApp extends Error {}

export async function openSession(file: string, secret: string) {
  const auth = await authState(file, secret);
  const sock = makeWASocket({
    auth: auth.state,
    logger: silent,
    // With autoConnect off the socket reconnects by itself after a network drop, and stops for
    // good on a logout, a ban or when nobody scans the QR code. We never retry those ourselves.
    autoConnect: false,
    markOnlineOnConnect: false, // the clinic's phone keeps getting its notifications
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false, // we never read the clinic's chats
  });

  const session = {
    status: "starting" as Status,
    qr: undefined as string | undefined,
    number: undefined as string | undefined,
    /** Messages go out one at a time. */
    queue: Promise.resolve(),
    /** Texts received and not yet passed to the app. */
    inbox: [] as { id: string; phone: string; text: string }[],
    /** "Delivered" and "read" marks for messages we sent, not yet passed to the app. */
    receipts: [] as { id: string; status: "delivered" | "read" }[],

    /** Sends one text. Throws NotOnWhatsApp when the number has no WhatsApp account. */
    async send(phone: string, text: string) {
      const [hit] = (await sock.onWhatsApp(phone.replace(/\D/g, ""))) ?? [];
      if (!hit?.exists) throw new NotOnWhatsApp();
      return (await sock.sendMessage(hit.jid, { text }))?.key.id ?? undefined;
    },
    /** Stops. With `unlink` the phone's "Linked devices" entry and the stored credentials go too. */
    async close(unlink: boolean) {
      if (unlink && session.status === "connected") await sock.logout().catch(() => {});
      await sock.destroy().catch(() => {});
      if (unlink) await auth.remove();
    },
  };

  sock.ev.on("creds.update", () => void auth.save());
  sock.ev.on("connection.update", (update) => {
    if (update.qr) Object.assign(session, { status: "linking", qr: update.qr });
    if (update.connection === "open") {
      Object.assign(session, { status: "connected", qr: undefined, number: `+${sock.user?.id.split(/[:@]/)[0]}` });
    }
    if (update.connection === "close") {
      // Baileys decides at once whether it will reconnect. "closed" means it gave up.
      if (sock.getStatus() !== "closed") return void (session.status = "starting");
      const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      session.status = code === DisconnectReason.forbidden ? "banned" : "disconnected";
      session.qr = undefined;
      // The stored credentials are dead after a logout or a ban.
      if (code === DisconnectReason.loggedOut || code === DisconnectReason.forbidden) void auth.remove();
    }
  });
  // Replies. Only texts from one-to-one chats are passed on; the app drops anyone who is not a patient.
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const m of messages) {
      const text = m.message?.conversation ?? m.message?.extendedTextMessage?.text;
      if (m.key.fromMe || !m.key.id || !text) continue;
      // WhatsApp may hide the sender's number behind an id; the number then comes beside it or from the stored mapping.
      const from = m.key.remoteJid ?? undefined;
      const jid = [from, m.key.remoteJidAlt].find((j) => isPnUser(j)) ?? (isLidUser(from) ? await sock.signalRepository.lidMapping.getPNForLID(from!).catch(() => null) : null);
      if (jid) session.inbox.push({ id: m.key.id, phone: `+${jid.split(/[:@]/)[0]}`, text: text.slice(0, 500) });
    }
  });
  // WhatsApp's marks on our own messages: 3 is delivered to the phone, 4 and above is read.
  sock.ev.on("messages.update", (updates) => {
    for (const { key, update } of updates) {
      if (key.fromMe && key.id && update.status && update.status >= 3) session.receipts.push({ id: key.id, status: update.status >= 4 ? "read" : "delivered" });
    }
  });
  // Not awaited: this promise settles only once a phone is linked. Failures arrive as "close" above.
  void sock.connect().catch(() => {});
  return session;
}

export type Session = Awaited<ReturnType<typeof openSession>>;
