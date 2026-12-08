import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { authState, decrypt, encrypt } from "./store.ts";

test("credentials are unreadable without the key, and a changed file is refused", () => {
  const box = encrypt("secret text", "key-1");
  assert.equal(decrypt(box, "key-1"), "secret text");
  assert.ok(!box.includes("secret text"));
  assert.throws(() => decrypt(box, "key-2"));
  box[box.length - 1] ^= 1;
  assert.throws(() => decrypt(box, "key-1"));
});

test("credentials survive a restart and stay encrypted on disk", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "gw-")), "clinic.enc");
  const first = await authState(file, "key");
  await first.state.keys.set({ "pre-key": { "7": { private: Buffer.from("priv"), public: Buffer.from("pub") } } });
  assert.ok(!(await readFile(file)).includes("registrationId"));

  const second = await authState(file, "key");
  assert.deepEqual(second.state.creds.noiseKey, first.state.creds.noiseKey);
  const keys = await second.state.keys.get("pre-key", ["7", "8"]);
  assert.deepEqual(Object.keys(keys), ["7"]);
  assert.ok(Buffer.from("priv").equals(keys["7"].private));

  await second.state.keys.set({ "pre-key": { "7": null } });
  assert.deepEqual(await (await authState(file, "key")).state.keys.get("pre-key", ["7"]), {});
  await assert.rejects(authState(file, "other key"));
});
