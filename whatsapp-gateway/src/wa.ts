// The only file that talks to Baileys. WhatsApp changes its protocol without notice: when sending
// breaks, update the pinned `baileys` version and fix this file. Nothing else knows the library.
import makeWASocket, { DisconnectReason, type SocketConfig } from "baileys";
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
  // Not awaited: this promise settles only once a phone is linked. Failures arrive as "close" above.
  void sock.connect().catch(() => {});
  return session;
}

export type Session = Awaited<ReturnType<typeof openSession>>;
