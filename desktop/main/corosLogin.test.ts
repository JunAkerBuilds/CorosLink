// Signing in to Training Hub again with the saved login (corosLogin.ts), as CorosLink did. Its "Must not regress"
// note (CorosLink/docs/replacement-checklist.md §8): exactly one re-login in flight, since COROS ends the old token
// on every new one.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TrainingHub } from "@/server/hub/client";
import { readShared } from "@/server/hub/shared";
import { CorosLogin } from "./corosLogin";
import { LocalStore } from "./localStore";
import type { Sealer } from "./secrets";

const plain: Sealer = { encrypt: async (t) => Buffer.from(`sealed:${t}`), decrypt: async (b) => ({ text: b.toString().slice(7), stale: false }) };
const HASH = "5f4dcc3b5aa765d61d8327deb882cf99";
const SESSION = { accessToken: "token-1", userId: "42", regionId: "1", baseURL: "https://teamapi.coros.com", email: "runner@example.com" };

function setup(options: { answer?: "token" | "code" | "refused" | "offline"; secure?: boolean } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), "clink-coros-login-"));
  const store = new LocalStore(path.join(folder, "clink.db"));
  store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
  const calls: string[] = [];
  const lines: string[] = [];
  let minted = 1;
  const fetchImpl = (async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname === "/account/login") {
      await new Promise((r) => setTimeout(r, 20));
      if (options.answer === "offline") throw new TypeError("fetch failed");
      if (options.answer === "refused") return Response.json({ result: "1030", message: "wrong password" });
      if (options.answer === "code") return Response.json({ result: "0000", data: { loginTicket: "ticket", appKey: "key", userId: "42", regionId: 1 } });
      return Response.json({ result: "0000", data: { accessToken: `token-${++minted}`, userId: "42", regionId: 1 } });
    }
    if (url.pathname === "/account/query") return Response.json({ result: "0000", data: { userId: "42" } });
    return Response.json({ result: "0000", data: {} });
  }) as typeof fetch;
  const file = path.join(folder, "coros-login.bin");
  const login = new CorosLogin(file, { sealer: plain, secure: async () => options.secure ?? true, store: () => store, hub: new TrainingHub(fetchImpl), log: (line) => lines.push(line) });
  const stored = () => readShared(store.get("hub.session", "me"));
  return { store, login, calls, lines, file, stored };
}

describe("signing in to COROS again with the saved login", () => {
  it("keeps the login sealed, and only where there is a keychain", async () => {
    const { login, file } = setup();
    expect(await login.remember("runner@example.com", HASH)).toBe(true);
    expect(existsSync(file)).toBe(true);
    expect(await login.email()).toBe("runner@example.com");
    await login.forget();
    expect(existsSync(file)).toBe(false);
    const none = setup({ secure: false });
    expect(await none.login.remember("runner@example.com", HASH)).toBe(false);
    expect(await none.login.email()).toBeNull();
  });

  it("signs in once for requests that fail together, and shares the new session through the store", async () => {
    const { login, calls, stored, lines } = setup();
    await login.remember("runner@example.com", HASH);
    const [a, b] = await Promise.all([login.renew("token-1"), login.renew("token-1")]);
    expect(calls.filter((c) => c === "/account/login")).toHaveLength(1);
    expect(a.session.accessToken).toBe("token-2");
    expect(b.session.accessToken).toBe("token-2");
    expect(stored()).toMatchObject({ session: { accessToken: "token-2" }, email: "runner@example.com" });
    // A request that failed with the old token after that takes the new one: no second sign-in, which would end it.
    expect((await login.renew("token-1")).session.accessToken).toBe("token-2");
    expect(calls.filter((c) => c === "/account/login")).toHaveLength(1);
    expect(lines).toEqual(["COROS: signed in again with the saved login after COROS ended the Training Hub session."]);
  });

  it("doesn't have COROS email a code, and doesn't try the same token again", async () => {
    const { login, calls, stored } = setup({ answer: "code" });
    await login.remember("runner@example.com", HASH);
    await expect(login.renew("token-1")).rejects.toMatchObject({ why: "needsCode" });
    expect(calls).not.toContain("/account/captcha");
    await expect(login.renew("token-1")).rejects.toMatchObject({ why: "needsCode" });
    expect(calls.filter((c) => c === "/account/login")).toHaveLength(1);
    expect(stored()?.session.accessToken).toBe("token-1");
  });

  it("forgets a login COROS refuses", async () => {
    const { login, lines } = setup({ answer: "refused" });
    await login.remember("runner@example.com", HASH);
    await expect(login.renew("token-1")).rejects.toMatchObject({ why: "refused" });
    expect(await login.email()).toBeNull();
    expect(lines[0]).toMatch(/refused \(COROS 1030\) and is forgotten/);
  });

  it("asks nothing without a saved login, and tries again later when COROS couldn't be reached", async () => {
    const out = setup();
    await expect(out.login.renew("token-1")).rejects.toMatchObject({ why: "noLogin" });
    expect(out.calls).toEqual([]);
    const offline = setup({ answer: "offline" });
    await offline.login.remember("runner@example.com", HASH);
    await expect(offline.login.renew("token-1")).rejects.toMatchObject({ why: "unreachable" });
    const asked = offline.calls.length;
    await expect(offline.login.renew("token-1")).rejects.toMatchObject({ why: "unreachable" });
    expect(offline.calls.length).toBe(asked);
  });

  it("leaves a sign-out made while it ran alone", async () => {
    const { login, store, stored } = setup();
    await login.remember("runner@example.com", HASH);
    const renewing = login.renew("token-1");
    store.write([{ collection: "hub.session", id: "me", deleted: true }]);
    await expect(renewing).rejects.toMatchObject({ why: "signedOut" });
    expect(stored()).toBeNull();
  });

  it("takes CorosLink's saved login only when none is kept", async () => {
    const { login } = setup();
    expect(await login.adopt("old@example.com", HASH)).toBe(true);
    expect(await login.adopt("other@example.com", HASH)).toBe(false);
    expect(await login.email()).toBe("old@example.com");
  });
});
