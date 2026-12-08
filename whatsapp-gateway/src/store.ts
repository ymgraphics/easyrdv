// A clinic's WhatsApp credentials, kept in one encrypted file. Whoever reads these credentials
// controls the clinic's WhatsApp account, so they never touch the disk in plain text.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { BufferJSON, initAuthCreds, proto, type AuthenticationState, type SignalDataSet, type SignalDataTypeMap } from "baileys";

const keyOf = (secret: string) => createHash("sha256").update(secret).digest();

export function encrypt(text: string, secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyOf(secret), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** Throws when the key is wrong or the file was changed. */
export function decrypt(data: Buffer, secret: string) {
  const decipher = createDecipheriv("aes-256-gcm", keyOf(secret), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

type Saved = { creds: string; keys: Record<string, Record<string, string>> };

export async function authState(file: string, secret: string) {
  let saved: Saved = { creds: JSON.stringify(initAuthCreds(), BufferJSON.replacer), keys: {} };
  try {
    saved = JSON.parse(decrypt(await readFile(file), secret));
  } catch (e) {
    // A missing file is a new link. An unreadable one must not be replaced silently.
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const creds = JSON.parse(saved.creds, BufferJSON.reviver);

  // shortcut: the whole file is rewritten on every change, move to Baileys' SQLite store if a clinic's file passes a few MB
  let writing = Promise.resolve();
  const save = () =>
    (writing = writing.then(async () => {
      saved.creds = JSON.stringify(creds, BufferJSON.replacer);
      await writeFile(`${file}.tmp`, encrypt(JSON.stringify(saved), secret), { mode: 0o600 });
      await rename(`${file}.tmp`, file); // a crash mid-write leaves the previous file intact
    }));

  const state: AuthenticationState = {
    creds,
    keys: {
      get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
        const found: { [id: string]: SignalDataTypeMap[T] } = {};
        for (const id of ids) {
          const text = saved.keys[type]?.[id];
          if (!text) continue;
          const value = JSON.parse(text, BufferJSON.reviver);
          // Same step as Baileys' own file store: this type is a protobuf object, not plain JSON.
          found[id] = type === "app-state-sync-key" ? proto.Message.AppStateSyncKeyData.fromObject(value) : value;
        }
        return found;
      },
      async set(data: SignalDataSet) {
        for (const [type, entries] of Object.entries(data)) {
          const bucket = (saved.keys[type] ??= {});
          for (const [id, value] of Object.entries(entries ?? {})) {
            if (value) bucket[id] = JSON.stringify(value, BufferJSON.replacer);
            else delete bucket[id];
          }
        }
        await save();
      },
    },
  };
  return { state, save, remove: () => writing.then(() => rm(file, { force: true })) };
}
