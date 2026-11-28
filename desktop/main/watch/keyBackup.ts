// Watch key backups: the watch key in a passphrase-sealed file, so it can come back on this or another computer
// without a COROS sign-in. The file is CorosLink's `.coroswatchkey`, version 1, byte for byte, so a backup CorosLink
// made restores here and one made here restores in CorosLink:
//
//   magic "CLWATCHKEY" (10) | version 1 (1) | KDF 1 = scrypt (1) | log2 N (1) | r (1) | p (1)
//   | salt (16) | nonce (12) | AES-256-GCM ciphertext | tag (16)
//
// The whole header is the GCM additional data. The KDF bytes must equal the fixed parameters below; a file can't pick
// cheaper ones. The plaintext is JSON — accountUserId (digits, as a string), privateKeyDer (PKCS#1), publicKeyDer
// (SPKI), unit, dataCollectSwitch, and optionally issuedAt and accountEmail — and lives only in memory.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, randomBytes, randomUUID, scrypt } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import path from "node:path";
import { t } from "@/lib/i18n";
import { encodeWatchKey, maskedAccount } from "./engine/accountLogin";
import { crc16Ccitt } from "./engine/bytes";
import { parseWatchKey } from "./engine/systemBind";

export const KEY_BACKUP_EXTENSION = "coroswatchkey";
export const MIN_KEY_PASSPHRASE = 8;
export const MAX_KEY_PASSPHRASE = 1024;
/** A real backup is about 2.2 KB; anything past this is refused before it is read. */
export const MAX_KEY_BACKUP_BYTES = 16 * 1024;

const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 } as const;
const MAGIC = Buffer.from("CLWATCHKEY", "latin1");
const VERSION = 1;
const KDF = Buffer.from([1, Math.log2(SCRYPT.N), SCRYPT.r, SCRYPT.p]);
const SALT = 16, NONCE = 12, TAG = 16;
const HEADER = MAGIC.length + 1 + KDF.length + SALT + NONCE;
const FIELDS = new Set(["accountUserId", "privateKeyDer", "publicKeyDer", "unit", "dataCollectSwitch", "issuedAt", "accountEmail"]);
/** COROS keys from before this (2015) aren't believable issue times. */
const EARLIEST_ISSUE_MS = 1_420_070_400_000;

export class KeyBackupProblem extends Error {}

const damaged = () => new KeyBackupProblem(t("Wrong passphrase or damaged file."));

/** Worked out on libuv's pool, off the main thread: N=2^17 takes a few hundred milliseconds. */
const keyFor = (passphrase: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) =>
  scrypt(passphrase.normalize("NFKC"), salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))));

/** The passphrase the page sent, within bounds; a new backup also needs the minimum length. */
export function keyPassphrase(value: unknown, purpose: "backup" | "restore"): string {
  if (typeof value !== "string" || !value) throw new KeyBackupProblem(purpose === "backup" ? t("Use a passphrase of at least {n} characters.", { n: MIN_KEY_PASSPHRASE }) : t("Type the backup's passphrase."));
  if (value.length > MAX_KEY_PASSPHRASE) throw new KeyBackupProblem(t("Use a passphrase of at most {n} characters.", { n: MAX_KEY_PASSPHRASE }));
  if (purpose === "backup" && value.length < MIN_KEY_PASSPHRASE) throw new KeyBackupProblem(t("Use a passphrase of at least {n} characters.", { n: MIN_KEY_PASSPHRASE }));
  return value;
}

/**
 * The key ID a watch reports for the account key it stores (SystemBind challenge bytes 7–8), as four hex digits:
 * CRC-16/CCITT-FALSE over u16 LE modulus length, u16 LE exponent length, modulus, exponent (CorosLink's
 * corosWatchKeyId). From the public half only, so it may be shown.
 */
export function watchKeyId(keyText: string): string {
  const privateKey = createPrivateKey({ key: Buffer.from(parseWatchKey(keyText).privateKeyDER, "base64"), format: "der", type: "pkcs1" });
  const jwk = createPublicKey(privateKey).export({ format: "jwk" });
  const modulus = Buffer.from(jwk.n ?? "", "base64url"), exponent = Buffer.from(jwk.e ?? "", "base64url");
  if (!modulus.length || !exponent.length || modulus.length > 0x100 || exponent.length > 8) throw new KeyBackupProblem(t("Wrong passphrase or damaged file."));
  const blob = Buffer.alloc(4 + modulus.length + exponent.length);
  blob.writeUInt16LE(modulus.length, 0);
  blob.writeUInt16LE(exponent.length, 2);
  modulus.copy(blob, 4);
  exponent.copy(blob, 4 + modulus.length);
  return crc16Ccitt(blob).toString(16).toUpperCase().padStart(4, "0");
}

/** The suggested file name: nothing about the account. */
export const keyBackupFileName = () => `coros-watch-key.${KEY_BACKUP_EXTENSION}`;

/** Checks that need no passphrase: magic, size and version. */
export function inspectKeyBackup(data: Buffer): void {
  if (data.length < MAGIC.length || !data.subarray(0, MAGIC.length).equals(MAGIC)) throw new KeyBackupProblem(t("This file isn't a watch key backup."));
  if (data.length < HEADER + 1 + TAG || data.length > MAX_KEY_BACKUP_BYTES) throw damaged();
  if (data[MAGIC.length] !== VERSION) throw new KeyBackupProblem(t("This watch key backup was made by a newer app than this one."));
}

/** Seals the saved key (WatchAccountKey text, watch/service.ts) under `passphrase`. Safe to write anywhere. */
export async function sealKeyBackup(keyText: string, passphrase: string): Promise<Buffer> {
  keyPassphrase(passphrase, "backup");
  const key = parseWatchKey(keyText);
  const salt = randomBytes(SALT), nonce = randomBytes(NONCE);
  const header = Buffer.concat([MAGIC, Buffer.from([VERSION]), KDF, salt, nonce]);
  const privateKey = createPrivateKey({ key: Buffer.from(key.privateKeyDER, "base64"), format: "der", type: "pkcs1" });
  const fields = {
    accountUserId: BigInt(key.accountUserId).toString(),
    privateKeyDer: privateKey.export({ format: "der", type: "pkcs1" }).toString("base64"),
    publicKeyDer: createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64"),
    unit: key.unit === 1 ? 1 : 0,
    dataCollectSwitch: key.dataCollectSwitch,
  };
  const secret = await keyFor(passphrase, salt);
  const clear = Buffer.from(JSON.stringify(fields), "utf8");
  try {
    const cipher = createCipheriv("aes-256-gcm", secret, nonce);
    cipher.setAAD(header);
    return Buffer.concat([header, cipher.update(clear), cipher.final(), cipher.getAuthTag()]);
  } finally { clear.fill(0); secret.fill(0); }
}

/**
 * Opens a backup: the key as WatchAccountKey text and the account to show ("ru•••@example.com", or "•••• 0640").
 * A wrong passphrase, any changed byte and a key that fails the sign-in checks all give the same message, which never
 * quotes the file.
 */
export async function openKeyBackup(data: Buffer, passphrase: string): Promise<{ key: string; account: string }> {
  inspectKeyBackup(data);
  keyPassphrase(passphrase, "restore");
  let at = MAGIC.length + 1;
  if (!data.subarray(at, at + KDF.length).equals(KDF)) throw damaged();
  at += KDF.length;
  const salt = Buffer.from(data.subarray(at, at += SALT));
  const nonce = data.subarray(at, at += NONCE);
  const secret = await keyFor(passphrase, salt);
  let clear: Buffer | undefined;
  try {
    const decipher = createDecipheriv("aes-256-gcm", secret, nonce);
    decipher.setAAD(data.subarray(0, HEADER));
    decipher.setAuthTag(data.subarray(data.length - TAG));
    clear = Buffer.concat([decipher.update(data.subarray(HEADER, data.length - TAG)), decipher.final()]);
    return checkedFields(JSON.parse(clear.toString("utf8")) as unknown);
  } catch {
    // Crypto and JSON errors can quote the input.
    throw damaged();
  } finally { clear?.fill(0); secret.fill(0); }
}

/** The same checks as a COROS sign-in: account ID, an RSA-2048 key whose halves match, valid preferences. Unknown fields are refused. */
function checkedFields(value: unknown): { key: string; account: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  const f = value as Record<string, unknown>;
  if (Object.keys(f).some((name) => !FIELDS.has(name))) throw new Error();
  if (typeof f.accountUserId !== "string" || !/^[1-9]\d{0,19}$/.test(f.accountUserId) || BigInt(f.accountUserId) > 0xffffffffffffffffn) throw new Error();
  const privateDer = base64(f.privateKeyDer, 10_000), publicDer = base64(f.publicKeyDer, 2_000);
  const privateKey = createPrivateKey({ key: privateDer, format: "der", type: "pkcs1" });
  if (privateKey.asymmetricKeyType !== "rsa" || privateKey.asymmetricKeyDetails?.modulusLength !== 2048) throw new Error();
  const publicKey = createPublicKey({ key: publicDer, format: "der", type: "spki" }).export({ format: "der", type: "spki" });
  if (!createPublicKey(privateKey).export({ format: "der", type: "spki" }).equals(publicKey)) throw new Error();
  const privateKeyDER = privateKey.export({ format: "der", type: "pkcs1" }).toString("base64");
  if (privateKeyDER !== f.privateKeyDer) throw new Error();
  if ((f.unit !== 0 && f.unit !== 1) || !Number.isInteger(f.dataCollectSwitch) || (f.dataCollectSwitch as number) < 0 || (f.dataCollectSwitch as number) > 0xffffffff) throw new Error();
  if (f.issuedAt !== undefined && (!Number.isSafeInteger(f.issuedAt) || (f.issuedAt as number) < EARLIEST_ISSUE_MS || (f.issuedAt as number) > Date.now() + 86_400_000)) throw new Error();
  if (f.accountEmail !== undefined && !(typeof f.accountEmail === "string" && f.accountEmail.length <= 254 && /^[^@\s]+@[^@\s]+$/.test(f.accountEmail))) throw new Error();
  const key = { accountUserId: BigInt(f.accountUserId), unit: f.unit as number, dataCollectSwitch: f.dataCollectSwitch as number, privateKeyDER };
  const email = typeof f.accountEmail === "string" ? /^([^@]+)@(.+)$/.exec(f.accountEmail) : null;
  return { key: encodeWatchKey(key), account: email ? `${email[1].slice(0, email[1].length > 2 ? 2 : 1)}•••@${email[2]}` : maskedAccount(key) };
}

function base64(value: unknown, limit: number): Buffer {
  if (typeof value !== "string" || !value || value.length > limit || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error();
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) throw new Error();
  return bytes;
}

/** Reads a chosen file, refusing one too large to be a backup before reading it. */
export async function readKeyBackupFile(file: string): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new KeyBackupProblem(t("This file isn't a watch key backup."));
    if (stat.size > MAX_KEY_BACKUP_BYTES) throw damaged();
    const data = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(data, 0, stat.size, 0);
    return data.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

/** Writes a backup owner-only (0600): to a temporary file in the same folder, synced, then renamed over the target. */
export async function writeKeyBackupFile(destination: string, data: Buffer): Promise<void> {
  const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(data);
    await handle.chmod(0o600);
    await handle.sync();
    await handle.close();
    await rename(temporary, destination);
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(temporary, { force: true });
    throw error;
  }
}
