// Watch key backups (keyBackup.ts), with CorosLink's "Must not regress" rules for its `.coroswatchkey`
// (CorosLink/docs/replacement-checklist.md §4: scrypt + AES-256-GCM, mode 0600) and the routes on the Watch page.
import { createCipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Sealer } from "../secrets";
import { encodeWatchKey } from "./engine/accountLogin";
import { parseWatchKey } from "./engine/systemBind";
import { inspectKeyBackup, keyPassphrase, MAX_KEY_BACKUP_BYTES, openKeyBackup, readKeyBackupFile, sealKeyBackup, watchKeyId, writeKeyBackupFile } from "./keyBackup";
import { LocalWatch } from "./service";

const PASSPHRASE = "correct horse battery staple";
const fixture = (name: string) => path.join(__dirname, "fixtures", name);
/** Made by CorosLink's own sealWatchKeyBackup (a throwaway RSA key, account 470158221903216640, runner@example.com). */
const COROSLINK_FILE = readFileSync(fixture("coroslink.coroswatchkey"));
const COROSLINK_DER = readFileSync(fixture("coroslink.coroswatchkey.der"), "utf8").trim();

const newKeyText = (accountUserId = 470158221903216640n) => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return encodeWatchKey({ accountUserId, unit: 1, dataCollectSwitch: 19, privateKeyDER: privateKey.export({ format: "der", type: "pkcs1" }).toString("base64") });
};
const KEY = newKeyText();
/** A backup of any plaintext, sealed by hand in CorosLink's layout. */
const sealFields = (fields: object) => {
  const header = Buffer.concat([Buffer.from("CLWATCHKEY"), Buffer.from([1, 1, 17, 8, 1]), randomBytes(16), randomBytes(12)]);
  const key = scryptSync(PASSPHRASE, header.subarray(15, 31), 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  const cipher = createCipheriv("aes-256-gcm", key, header.subarray(31, 43));
  cipher.setAAD(header);
  return Buffer.concat([header, cipher.update(JSON.stringify(fields)), cipher.final(), cipher.getAuthTag()]);
};
const flip = (data: Buffer, at: number) => { const copy = Buffer.from(data); copy[at] ^= 1; return copy; };

describe("watch key backups", () => {
  it("open a backup CorosLink made, as the key a sign-in gives", async () => {
    const opened = await openKeyBackup(COROSLINK_FILE, PASSPHRASE);
    const key = parseWatchKey(opened.key);
    expect(String(key.accountUserId)).toBe("470158221903216640"); // above 2^53, no digits lost
    expect(key.privateKeyDER).toBe(COROSLINK_DER);
    expect(key).toMatchObject({ unit: 1, dataCollectSwitch: 19 });
    expect(opened.account).toBe("ru•••@example.com");
  });

  it("give the key ID the watch reports, as CorosLink worked it out", async () => {
    // 2D37: CorosLink's corosWatchKeyId for the fixture's key.
    expect(watchKeyId((await openKeyBackup(COROSLINK_FILE, PASSPHRASE)).key)).toBe("2D37");
    expect(watchKeyId(KEY)).toMatch(/^[0-9A-F]{4}$/);
  });

  it("make a file in CorosLink's layout that opens to the same key", async () => {
    const data = await sealKeyBackup(KEY, PASSPHRASE);
    expect(data.subarray(0, 10).toString("latin1")).toBe("CLWATCHKEY");
    expect([...data.subarray(10, 15)]).toEqual([1, 1, 17, 8, 1]); // version 1, scrypt, N = 2^17, r = 8, p = 1
    expect(data.length).toBeLessThan(MAX_KEY_BACKUP_BYTES / 4);
    const opened = await openKeyBackup(data, PASSPHRASE);
    expect(parseWatchKey(opened.key)).toEqual(parseWatchKey(KEY));
    expect(opened.account).toBe("•••• 6640");
    // A new salt and nonce every time.
    const again = await sealKeyBackup(KEY, PASSPHRASE);
    expect(again.subarray(15, 43).equals(data.subarray(15, 43))).toBe(false);
  });

  it("never hold the key, or the passphrase, in the clear", async () => {
    const data = await sealKeyBackup(KEY, PASSPHRASE);
    const der = Buffer.from(parseWatchKey(KEY).privateKeyDER, "base64");
    expect(data.includes(der.subarray(40, 80))).toBe(false);
    expect(data.toString("latin1")).not.toContain(parseWatchKey(KEY).privateKeyDER.slice(100, 140));
    expect(data.toString("latin1")).not.toContain(PASSPHRASE);
    expect(data.toString("latin1")).not.toContain("470158221903216640");
  });

  it("match the passphrase in any Unicode normalisation form", async () => {
    const data = await sealKeyBackup(KEY, "café au lait!");
    expect(parseWatchKey((await openKeyBackup(data, "café au lait!")).key).privateKeyDER).toBe(parseWatchKey(KEY).privateKeyDER);
  });

  it("give one message for a wrong passphrase and for any changed byte", async () => {
    const data = await sealKeyBackup(KEY, PASSPHRASE);
    await expect(openKeyBackup(data, "wrong passphrase!")).rejects.toThrow("Wrong passphrase or damaged file.");
    for (const at of [10 + 1 + 4 + 3, 30, data.length - 40, data.length - 1]) {
      await expect(openKeyBackup(flip(data, at), PASSPHRASE)).rejects.toThrow("Wrong passphrase or damaged file.");
    }
  });

  it("refuse KDF parameters a file chooses for itself", async () => {
    const data = await sealKeyBackup(KEY, PASSPHRASE);
    const cheaper = Buffer.from(data); cheaper[12] = 10; // N = 2^10
    await expect(openKeyBackup(cheaper, PASSPHRASE)).rejects.toThrow("Wrong passphrase or damaged file.");
  });

  it("refuse other files, other versions and oversized files before decrypting", () => {
    expect(() => inspectKeyBackup(Buffer.from("PK\x03\x04 not a backup at all"))).toThrow("isn't a watch key backup");
    const head = Buffer.concat([Buffer.from("CLWATCHKEY"), Buffer.from([2]), Buffer.alloc(80)]);
    expect(() => inspectKeyBackup(head)).toThrow("newer app");
    expect(() => inspectKeyBackup(Buffer.concat([Buffer.from("CLWATCHKEY"), Buffer.alloc(MAX_KEY_BACKUP_BYTES)]))).toThrow("damaged");
    expect(() => inspectKeyBackup(Buffer.from("CLWATCHKEY\x01"))).toThrow("damaged");
  });

  it("refuse a key that fails a sign-in's checks: mismatched halves, unknown fields, a bad account", async () => {
    const der = parseWatchKey(KEY).privateKeyDER;
    const own = createPublicKey(createPrivateKey({ key: Buffer.from(der, "base64"), format: "der", type: "pkcs1" })).export({ format: "der", type: "spki" }).toString("base64");
    const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const good = { accountUserId: "470158221903216640", privateKeyDer: der, publicKeyDer: own, unit: 1, dataCollectSwitch: 19 };
    expect(parseWatchKey((await openKeyBackup(sealFields(good), PASSPHRASE)).key).privateKeyDER).toBe(der);
    for (const bad of [{ ...good, publicKeyDer: stranger }, { ...good, extra: 1 }, { ...good, accountUserId: 470158221903216640 }, { ...good, accountUserId: "0" }, { ...good, unit: 2 }, { ...good, accountEmail: "not an email" }]) {
      await expect(openKeyBackup(sealFields(bad), PASSPHRASE)).rejects.toThrow("Wrong passphrase or damaged file.");
    }
  });

  it("bound the passphrase: 8 to 1,024 characters for a new backup", () => {
    expect(() => keyPassphrase("short", "backup")).toThrow("at least 8");
    expect(() => keyPassphrase("x".repeat(1025), "restore")).toThrow("at most 1024");
    expect(() => keyPassphrase(42, "restore")).toThrow("passphrase");
    expect(keyPassphrase("x".repeat(1024), "backup")).toHaveLength(1024);
    expect(keyPassphrase("short", "restore")).toBe("short");
  });

  describe("on disk", () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "clink-key-backup-")); });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it("write owner-only (0600) with no temporary file left behind", async () => {
      const file = path.join(dir, "key.coroswatchkey");
      await writeKeyBackupFile(file, Buffer.from("sealed"));
      if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(readdirSync(dir)).toEqual(["key.coroswatchkey"]);
    });

    it("refuse a file too large to be a backup without reading it", async () => {
      const file = path.join(dir, "big.coroswatchkey");
      writeFileSync(file, Buffer.alloc(MAX_KEY_BACKUP_BYTES + 1));
      await expect(readKeyBackupFile(file)).rejects.toThrow("damaged");
    });
  });
});

describe("watch key backups on the Watch page", () => {
  let dir: string;
  let picked: { save: string | null; open: string | null };
  const logged: string[] = [];
  const sealer: Sealer = {
    encrypt: async (text) => Buffer.from(`sealed:${Buffer.from(text).toString("base64")}`),
    decrypt: async (data) => ({ text: Buffer.from(data.toString().slice(7), "base64").toString(), stale: false }),
  };
  const make = () => new LocalWatch(dir, {
    store: () => null, sealer, localMode: () => true, engine: null, log: (line) => logged.push(line),
    keyFiles: { save: async () => picked.save, open: async () => picked.open },
  });
  const ask = async (watch: LocalWatch, route: string, json: object = {}) => {
    const answer = await watch.answer(new Request(`clink://app/api/desktop/watch${route}`, { method: "POST", body: JSON.stringify(json) }));
    return { status: answer.status, body: await answer.json() as {
      keySaved: boolean; account: string | null; keyBackup?: string;
      key: { savedAt: string; id: string | null; lastUsed: unknown } | null;
      error?: { message: string; code?: string; saved?: unknown; backup?: unknown };
    } };
  };
  const keyFile = () => path.join(dir, "watch", "key.bin");
  const savedKey = () => Buffer.from(readFileSync(keyFile(), "utf8").slice(7), "base64").toString();

  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "clink-watch-key-")); picked = { save: null, open: null }; logged.length = 0; });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("restore a CorosLink backup without signing in, sealed like a sign-in's key", async () => {
    const watch = make();
    picked.open = fixture("coroslink.coroswatchkey");
    expect((await ask(watch, "/key/choose")).body.keyBackup).toBe("chosen");
    // A wrong passphrase keeps the file chosen, and isn't logged.
    const wrong = await ask(watch, "/key/restore", { passphrase: "not the one" });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error?.message).toBe("Wrong passphrase or damaged file.");
    expect(existsSync(keyFile())).toBe(false);
    const restored = await ask(watch, "/key/restore", { passphrase: PASSPHRASE });
    expect(restored.body).toMatchObject({ keyBackup: "restored", keySaved: true, account: "ru•••@example.com", key: { id: "2D37", lastUsed: null } });
    expect(Date.now() - Date.parse(restored.body.key!.savedAt)).toBeLessThan(60_000);
    expect(readFileSync(keyFile(), "utf8").startsWith("sealed:")).toBe(true);
    expect(parseWatchKey(savedKey()).privateKeyDER).toBe(COROSLINK_DER);
    // The chosen file is dropped once restored.
    expect((await ask(watch, "/key/restore", { passphrase: PASSPHRASE })).body.error?.message).toBe("Choose a watch key backup first.");
    expect(logged.join("\n")).not.toMatch(/passphrase|correct horse|fixtures/);
    watch.stop();
  });

  it("back up the saved key to the place picked, and restore it on another computer", async () => {
    const watch = make();
    expect((await ask(watch, "/key/backup", { passphrase: PASSPHRASE })).body.error?.message).toMatch(/Sign in to COROS/);
    writeFileSync(keyFile(), await sealer.encrypt(KEY));
    expect((await ask(watch, "/key/backup", { passphrase: "short" })).body.error?.message).toMatch(/at least 8/);
    // Cancelled: nothing written.
    expect((await ask(watch, "/key/backup", { passphrase: PASSPHRASE })).body.keyBackup).toBe("cancelled");
    picked.save = path.join(dir, "mine"); // the extension is added
    expect((await ask(watch, "/key/backup", { passphrase: PASSPHRASE })).body.keyBackup).toBe("saved");
    const file = path.join(dir, "mine.coroswatchkey");
    expect(parseWatchKey((await openKeyBackup(readFileSync(file), PASSPHRASE)).key)).toEqual(parseWatchKey(KEY));
    watch.stop();

    // Another computer: nothing saved yet.
    const other = path.join(dir, "other");
    const elsewhere = new LocalWatch(other, { store: () => null, sealer, localMode: () => true, engine: null, log: () => undefined, keyFiles: { save: async () => null, open: async () => file } });
    await elsewhere.answer(new Request("clink://app/api/desktop/watch/key/choose", { method: "POST", body: "{}" }));
    const answer = await elsewhere.answer(new Request("clink://app/api/desktop/watch/key/restore", { method: "POST", body: JSON.stringify({ passphrase: PASSPHRASE }) }));
    expect(await answer.json()).toMatchObject({ keyBackup: "restored", keySaved: true, account: "•••• 6640" });
    elsewhere.stop();
  });

  it("replace a different saved key only when asked, after naming both; say so when it's the same one", async () => {
    const watch = make();
    const backup = path.join(dir, "b.coroswatchkey");
    writeFileSync(backup, await sealKeyBackup(KEY, PASSPHRASE));
    picked.open = backup;
    const other = newKeyText(123456789n);
    writeFileSync(keyFile(), await sealer.encrypt(other));
    await ask(watch, "/key/choose");
    const asked = await ask(watch, "/key/restore", { passphrase: PASSPHRASE });
    expect(asked.status).toBe(409);
    expect(asked.body.error).toMatchObject({ code: "replaceKey", saved: { id: watchKeyId(other), account: null }, backup: { id: watchKeyId(KEY), account: "•••• 6640" } });
    expect(savedKey()).toBe(other);
    // The file stays chosen: saying yes needs no second pick.
    const replaced = await ask(watch, "/key/restore", { passphrase: PASSPHRASE, replace: true });
    expect(replaced.body).toMatchObject({ keyBackup: "restored", account: "•••• 6640", key: { id: watchKeyId(KEY), lastUsed: null } });
    expect(savedKey()).toBe(KEY);
    await ask(watch, "/key/choose");
    expect((await ask(watch, "/key/restore", { passphrase: PASSPHRASE })).body.keyBackup).toBe("same");
    watch.stop();
  });

  it("work out the details of a key saved before they were kept, once", async () => {
    const watch = make();
    writeFileSync(keyFile(), await sealer.encrypt(KEY));
    const status = await (await watch.answer(new Request("clink://app/api/desktop/watch"))).json() as { key: { id: string; savedAt: string } };
    expect(status.key.id).toBe(watchKeyId(KEY));
    expect(status.key.savedAt).toBe(statSync(keyFile()).mtime.toISOString());
    expect(JSON.parse(readFileSync(path.join(dir, "watch", "pairing.json"), "utf8")).keyInfo.id).toBe(watchKeyId(KEY));
    // Removing the key removes its details.
    await ask(watch, "/forget-key");
    expect((await ask(watch, "/key/cancel")).body.key).toBeNull();
    watch.stop();
  });

  it("say when the file picked isn't a backup", async () => {
    const watch = make();
    picked.open = path.join(dir, "notes.txt");
    writeFileSync(picked.open, "hello");
    expect((await ask(watch, "/key/choose")).body.error?.message).toBe("This file isn't a watch key backup.");
    watch.stop();
  });

  describe("without a keychain (Linux with no keyring)", () => {
    const none = async (): Promise<never> => { throw Object.assign(new Error("No OS keychain."), { name: "KeychainUnavailableError" }); };
    const bare = (openOld: Sealer["openOld"] = async () => null) => new LocalWatch(dir, {
      store: () => null, sealer: { encrypt: none, decrypt: none, openOld }, secure: async () => false, localMode: () => true, engine: null, log: (line) => logged.push(line),
      keyFiles: { save: async () => picked.save, open: async () => picked.open },
    });
    const status = async (watch: LocalWatch) => (await watch.answer(new Request("clink://app/api/desktop/watch"))).json();

    it("keep the key in memory only, usable until the app quits", async () => {
      const watch = bare();
      picked.open = fixture("coroslink.coroswatchkey");
      await ask(watch, "/key/choose");
      expect((await ask(watch, "/key/restore", { passphrase: PASSPHRASE })).body).toMatchObject({ keySaved: true, key: { id: "2D37" } });
      expect(existsSync(keyFile())).toBe(false);
      expect(readFileSync(path.join(dir, "watch", "pairing.json"), "utf8")).not.toContain(COROSLINK_DER.slice(0, 40));
      picked.save = path.join(dir, "mine.coroswatchkey");
      expect((await ask(watch, "/key/backup", { passphrase: PASSPHRASE })).body.keyBackup).toBe("saved");
      watch.stop();
      const next = bare();
      expect(await status(next)).toMatchObject({ keySaved: false, keychain: false });
      next.stop();
    });

    it("use the key an earlier version left on disk, and leave one that doesn't open alone", async () => {
      const seeded = make(); seeded.stop();
      writeFileSync(keyFile(), "old");
      const watch = bare(async (data) => (data.toString() === "old" ? KEY : null));
      expect(await status(watch)).toMatchObject({ keySaved: true, key: { id: watchKeyId(KEY) } });
      watch.stop();
      writeFileSync(keyFile(), "locked");
      const locked = bare();
      expect(await status(locked)).toMatchObject({ keySaved: false });
      expect(await locked.adopt({ key: KEY, account: null, paired: null })).toBe(false);
      expect(readFileSync(keyFile(), "utf8")).toBe("locked");
      locked.stop();
    });
  });
});
