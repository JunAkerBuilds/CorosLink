import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

let mockAvailable = true;
let mockBackend: "basic_text" | "gnome_libsecret" | "kwallet" | "kwallet5" | "kwallet6" | "unknown" = "gnome_libsecret";

// safeStorage that only opens what it sealed itself ("own:" + text), like a keychain under one name.
const encryptSpy = vi.fn(async (text: string) => Buffer.from(`own:${text}`));
vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => mockAvailable,
    getSelectedStorageBackend: () => mockBackend,
    encryptStringAsync: (text: string) => encryptSpy(text),
    decryptStringAsync: async (data: Buffer) => {
      const text = data.toString("utf8");
      if (!text.startsWith("own:")) throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
      return { result: text.slice(4), shouldReEncrypt: false };
    },
  },
}));

const { cookieSecret, isSecureBackend, keychain, keychainName, KeychainUnavailableError, setKeychainFallback } = await import("./secrets");

const realPlatform = process.platform;
const setPlatform = (platform: NodeJS.Platform) => {
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
};

describe("C-LINK's keychain", () => {
  afterEach(() => {
    mockAvailable = true;
    mockBackend = "gnome_libsecret";
    setPlatform(realPlatform);
    setKeychainFallback(null);
    encryptSpy.mockClear();
  });

  it("seals with CorosLink's item only in a shipped Mac build", () => {
    expect(keychainName(true, "darwin")).toBe("CorosLink");
    expect(keychainName(false, "darwin")).toBeNull();
    expect(keychainName(true, "win32")).toBeNull();
    expect(keychainName(true, "linux")).toBeNull();
  });

  it("opens a value sealed under the other name once, asking it to be sealed again", async () => {
    expect(await keychain.decrypt(Buffer.from("own:mine"))).toEqual({ text: "mine", stale: false });
    setKeychainFallback({ open: async (b64) => (Buffer.from(b64, "base64").toString() === "old:theirs" ? "theirs" : null) });
    expect(await keychain.decrypt(Buffer.from("old:theirs"))).toEqual({ text: "theirs", stale: true });
    await expect(keychain.decrypt(Buffer.from("garbage"))).rejects.toThrow(/decrypting/);
    setKeychainFallback(null);
    await expect(keychain.decrypt(Buffer.from("old:theirs"))).rejects.toThrow(/decrypting/);
  });

  it("rejects Linux basic_text, unknown, and unavailable backends as insecure", () => {
    expect(isSecureBackend(false, "darwin")).toBe(false);
    expect(isSecureBackend(false, "win32")).toBe(false);
    expect(isSecureBackend(false, "linux", "gnome_libsecret")).toBe(false);
    expect(isSecureBackend(true, "darwin")).toBe(true);
    expect(isSecureBackend(true, "win32")).toBe(true);
    expect(isSecureBackend(true, "linux", "basic_text")).toBe(false);
    expect(isSecureBackend(true, "linux", "unknown")).toBe(false);
    expect(isSecureBackend(true, "linux", undefined)).toBe(false);
    for (const ok of ["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]) {
      expect(isSecureBackend(true, "linux", ok), ok).toBe(true);
    }
  });

  it("refuses to write plaintext when safeStorage encryption is unavailable", async () => {
    mockAvailable = false;
    await expect(keychain.encrypt("api-key-123")).rejects.toBeInstanceOf(KeychainUnavailableError);
    await expect(keychain.decrypt(Buffer.from("api-key-123"))).rejects.toBeInstanceOf(KeychainUnavailableError);
    expect(encryptSpy).not.toHaveBeenCalled();
  });

  it("refuses to seal with Linux basic_text or unknown, and cookieSecret stays ephemeral in memory", async () => {
    setPlatform("linux");
    mockAvailable = true;
    mockBackend = "basic_text";

    await expect(keychain.encrypt("secret-token")).rejects.toBeInstanceOf(KeychainUnavailableError);
    await expect(keychain.decrypt(Buffer.from("own:secret-token"))).rejects.toBeInstanceOf(KeychainUnavailableError);
    expect(encryptSpy).not.toHaveBeenCalled();

    const dir = mkdtempSync(path.join(tmpdir(), "clink-secret-"));
    const file = path.join(dir, "secret.bin");
    const secret = await cookieSecret(file);
    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(existsSync(file)).toBe(false);

    mockBackend = "unknown";
    await expect(keychain.encrypt("secret-token")).rejects.toBeInstanceOf(KeychainUnavailableError);

    mockBackend = "gnome_libsecret";
    expect((await keychain.encrypt("secret-token")).toString("utf8")).toBe("own:secret-token");
  });

  it("reads what clink.19 kept without a keychain, and only that", async () => {
    setPlatform("linux");
    mockBackend = "basic_text";
    expect(await keychain.openOld!(Buffer.from("own:old-key"))).toBe("old-key");
    expect(await keychain.openOld!(Buffer.from("garbage"))).toBeNull();
    // No encryption at all then: kept as plain text. A sealed file (the keychain is only locked) isn't taken for one.
    mockAvailable = false;
    expect(await keychain.openOld!(Buffer.from("plain-key"))).toBe("plain-key");
    expect(await keychain.openOld!(Buffer.from("v10abcdef"))).toBeNull();
    expect(await keychain.openOld!(Buffer.from([1, 2, 200, 9]))).toBeNull();
    mockAvailable = true;
    mockBackend = "gnome_libsecret";
    expect(await keychain.openOld!(Buffer.from("own:old-key"))).toBeNull();
  });
});
