// Encryption with the OS keychain (safeStorage), and the secret that seals the web app's cookies.
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { safeStorage } from "electron";
import type { OldKeychain } from "./coroslink/oldKeychain";
import { setAsideUnreadable } from "./setAside";
import { t } from "@/lib/i18n";

/** Linux `safeStorage` backends backed by a real OS keyring (excludes Chromium's hardcoded-key `basic_text` and `unknown`). */
const LINUX_KEYRING_BACKENDS = new Set(["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]);

export class KeychainUnavailableError extends Error {
  constructor() {
    super(t("This computer has no keychain to keep it in."));
    this.name = "KeychainUnavailableError";
  }
}

/**
 * The name C-LINK's keychain item goes by, or null for Electron's default (the app's name: "C-LINK Safe Storage").
 * A shipped Mac build is CorosLink's update (same app id `app.coroslink`, same team), so it seals with CorosLink's own
 * item, "CorosLink Safe Storage": its own values and the ones CorosLink sealed then open in this process, as the same
 * signed app, without a prompt. Electron fixes the item's name from the app's name before `ready` (main.ts sets it
 * then, and shows "C-LINK" again after).
 */
export function keychainName(packaged: boolean, platform: NodeJS.Platform): string | null {
  return packaged && platform === "darwin" ? "CorosLink" : null;
}

/** Values sealed under the other name (by a development build, or a shipped build from before the change), opened
 * once and then sealed again with this one. */
let other: OldKeychain | null = null;
export function setKeychainFallback(fallback: OldKeychain | null): void { other = fallback; }

export interface Sealer {
  encrypt(text: string): Promise<Buffer>;
  /** `stale` means the keychain key changed: write the value again so it is sealed with the new key. */
  decrypt(data: Buffer): Promise<{ text: string; stale: boolean }>;
  /**
   * What clink.19 and before kept on a computer without a keychain (sealed under Linux `basic_text`, or plain), read
   * but never written again. Null when there is a keychain, or it isn't such a value.
   */
  openOld?(data: Buffer): Promise<string | null>;
}

/**
 * Whether the reported `safeStorage` availability and backend represent a real OS keychain.
 * On Linux without an unlocked Secret Service / KWallet daemon, Chromium falls back to `basic_text` (a hardcoded
 * constant key) or `unknown` — neither provides real encryption and both are rejected.
 */
export function isSecureBackend(available: boolean, platform: NodeJS.Platform, backend?: string): boolean {
  if (!available) return false;
  if (platform === "linux") return typeof backend === "string" && LINUX_KEYRING_BACKENDS.has(backend);
  return true;
}

/**
 * Whether the OS keychain really encrypts here. Never caches a `false` result in case the user unlocks their keyring
 * later in the session, and checks the selected Linux backend so `basic_text` / `unknown` are never treated as secure.
 */
export const keychainSecure = async (): Promise<boolean> => {
  const available = await safeStorage.isAsyncEncryptionAvailable();
  return isSecureBackend(available, process.platform, safeStorage.getSelectedStorageBackend?.());
};

/**
 * The OS keychain. Refuses to encrypt or decrypt when no real OS keychain is available (including Linux `basic_text`
 * or `unknown`), so secrets are never silently written in plaintext or under Chromium's reversible `basic_text` key.
 */
export const keychain: Sealer = {
  encrypt: async (text) => {
    if (!(await keychainSecure())) throw new KeychainUnavailableError();
    return safeStorage.encryptStringAsync(text);
  },
  decrypt: async (data) => {
    if (!(await keychainSecure())) throw new KeychainUnavailableError();
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(data);
      return { text: result, stale: shouldReEncrypt };
    } catch (error) {
      const text = other ? await other.open(data.toString("base64")) : null;
      if (text === null) throw error;
      return { text, stale: true };
    }
  },
  openOld: async (data) => {
    if (await keychainSecure()) return null;
    if (await safeStorage.isAsyncEncryptionAvailable()) return safeStorage.decryptStringAsync(data).then((r) => r.result, () => null);
    const text = data.toString("utf8");
    // Sealed bytes (a keychain that is only locked just now) aren't text.
    return /^[\t\n\r\x20-\x7e]+$/.test(text) && !/^v1[01]/.test(text) ? text : null;
  },
};

/**
 * The cookie-sealing secret: made once per install and kept encrypted in the OS keychain.
 * When no real OS keychain is available (e.g. Linux without GNOME Keyring/KWallet), returns an ephemeral in-memory
 * secret for this run only and writes nothing to disk.
 */
export async function cookieSecret(file: string): Promise<string> {
  if (!(await keychainSecure())) {
    console.warn("No OS keychain is available: using an ephemeral in-memory cookie secret for this session.");
    return randomBytes(32).toString("base64url");
  }
  try {
    const { text, stale } = await keychain.decrypt(await readFile(file));
    if (stale) await writeFile(file, await keychain.encrypt(text), { mode: 0o600 });
    return text;
  } catch (error) {
    await setAsideUnreadable(file, "The key the sign-ins are sealed with", error);
    const secret = randomBytes(32).toString("base64url");
    await writeFile(file, await keychain.encrypt(secret), { mode: 0o600 });
    return secret;
  }
}
