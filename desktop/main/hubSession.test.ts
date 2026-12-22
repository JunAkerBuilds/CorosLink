// The COROS Training Hub sign-in as the app keeps it (src/server/hub/http.ts): a cookie in the main process's jar,
// with the store on this computer holding the copy the phone and the COROS import use.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as sessionGET } from "@/app/api/hub/session/route";
import { HubExpired, HubMoveFailed } from "@/server/hub/errors";
import { checkSoon, endSession, hubRoute, readSession, withSession, writeSession } from "@/server/hub/http";
import { setHubLogin, type HubLogin } from "@/server/hub/login";
import { clearAccount, setLocalAccountServer, signInLocally } from "@/server/local/http";
import { CookieJar } from "./cookieJar";
import { LocalStore } from "./localStore";
import { runInRequest } from "./requestScope";
import type { Sealer } from "./secrets";

const plain: Sealer = { encrypt: async (t) => Buffer.from(`sealed:${t}`), decrypt: async (b) => ({ text: b.toString().slice(7), stale: false }) };
const VIEWER = { id: "local-athlete", handle: "me", displayName: "Me", avatarUrl: null };
const SESSION = { accessToken: "token-1", userId: "42", regionId: "1", baseURL: "https://teamapi.coros.com", email: "runner@example.com" };

async function setup() {
  // COROS, for the session check: it takes every token unless a test says otherwise.
  vi.stubGlobal("fetch", async () => Response.json({ result: "0000", data: { userId: "42" } }));
  const folder = mkdtempSync(path.join(tmpdir(), "clink-hub-session-"));
  const store = new LocalStore(path.join(folder, "clink.db"));
  setLocalAccountServer(store);
  let jar = await CookieJar.open(path.join(folder, "cookies.bin"), plain);
  const inRequest = <T>(work: () => Promise<T>, at = "/api/hub/session") => runInRequest({ jar, path: at, headers: new Headers() }, work);
  await inRequest(() => signInLocally(store.token, VIEWER));
  /** The cookie jar lost (couldn't be opened, or a new install): only the app's own session comes back. */
  const loseJar = async () => {
    jar = await CookieJar.open(path.join(folder, "missing.bin"), plain);
    await inRequest(() => signInLocally(store.token, VIEWER));
  };
  const state = () => inRequest(async () => (await (await sessionGET(new NextRequest("clink://app/api/hub/session"))).json()) as { state: string; email?: string });
  return { store, inRequest, loseJar, state, jar: () => jar };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setHubLogin(undefined); checkSoon(); });

/** A saved login that signs in again as `token`, writing it to the store as the main process does. */
function savedLogin(store: LocalStore, token = "token-2") {
  const renewed: string[] = [];
  const login: HubLogin = {
    email: async () => SESSION.email, remember: async () => true, forget: async () => {},
    renew: async (dead) => {
      renewed.push(dead);
      store.write([{ collection: "hub.session", id: "me", body: { ...SESSION, accessToken: token } }]);
      const { email, ...session } = { ...SESSION, accessToken: token };
      return { session, email };
    },
  };
  setHubLogin(login);
  return renewed;
}

const fromPage = (url: string) => new NextRequest(url, { method: "POST", headers: { "X-Clink-Hub": "1", "Sec-Fetch-Site": "same-origin" } });

describe("the COROS sign-in", () => {
  it("comes back from the store on this computer when its cookie is gone", async () => {
    const { store, loseJar, state, inRequest } = await setup();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    await loseJar();
    expect(await state()).toMatchObject({ state: "signedIn", email: "runner@example.com" });
    // Put back in the cookie: the next read doesn't need the store.
    store.write([{ collection: "hub.session", id: "me", deleted: true }]);
    expect((await inRequest(readSession))?.session.accessToken).toBe("token-1");
  });

  it("isn't signed out by the store refusing an old token", async () => {
    const { store, inRequest } = await setup();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    await inRequest(readSession);
    store.write([{ collection: "hub.session", id: "me", deleted: true }]);
    await inRequest(clearAccount);
    await inRequest(() => signInLocally(store.token, VIEWER));
    expect((await inRequest(readSession))?.session.accessToken).toBe("token-1");
  });

  it("says COROS signed the athlete out, with the email, after a restart, and in Error logs once", async () => {
    const { store, inRequest, state } = await setup();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    const calendar = hubRoute({}, () => withSession(async () => { throw new HubExpired("1019"); }));
    const answer = await inRequest(() => calendar(new NextRequest("clink://app/api/hub/calendar")), "/api/hub/calendar");
    expect(answer.status).toBe(401);
    expect(((await answer.json()) as { error: { code: string } }).error.code).toBe("expired");
    expect(logged.mock.calls.map((c) => String(c[0]))).toEqual(["COROS ended the Training Hub session (COROS 1019) on /api/hub/calendar. Sign in again on Connections."]);

    // The store still holds the ended session (the phone's copy): it isn't taken up again.
    expect(await state()).toEqual({ state: "ended", email: "runner@example.com" });
    const again = await inRequest(() => calendar(new NextRequest("clink://app/api/hub/calendar")), "/api/hub/calendar");
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe("expired");
    expect(logged).toHaveBeenCalledTimes(1);

    // A new session (the phone signed in again) is taken up, and "ended" goes.
    store.write([{ collection: "hub.session", id: "me", body: { ...SESSION, accessToken: "token-2" } }]);
    expect(await state()).toMatchObject({ state: "signedIn" });
  });

  it("stays signed out after signing out, even when the store still has the session", async () => {
    const { store, inRequest, state } = await setup();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    await inRequest(readSession);
    // Sharing the sign-out with the store failed: its copy is still there.
    await inRequest(() => endSession("signedOut"));
    expect(await state()).toEqual({ state: "signedOut" });
  });

  it("keeps an ended session ended when a sync pull writes the shared session back", async () => {
    const { store, inRequest, state } = await setup();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    await inRequest(readSession);
    await inRequest(() => endSession("ended"));
    // /api/sync sees the ended marker, so the shared copy from the store isn't taken up again.
    await inRequest(() => writeSession({ session: SESSION, email: SESSION.email }), "/api/sync");
    expect(await state()).toMatchObject({ state: "ended", email: "runner@example.com" });
    expect(await inRequest(readSession)).toBeNull();
  });

  it("renews with the token each failed request used when two requests expire at once", async () => {
    const { store, inRequest } = await setup();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    await inRequest(readSession);
    const renewed = savedLogin(store);
    let entered = 0, release!: () => void, firstIn!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const firstAt = new Promise<void>((resolve) => { firstIn = resolve; });
    const route = hubRoute({}, () => withSession(async (session) => {
      if (session.accessToken !== "token-1") return { ok: true };
      if (++entered === 1) { firstIn(); await gate; }
      throw new HubExpired("1019");
    }));
    const first = inRequest(() => route(new NextRequest("clink://app/api/hub/one")), "/api/hub/one");
    await firstAt;
    const second = await inRequest(() => route(new NextRequest("clink://app/api/hub/two")), "/api/hub/two");
    expect(second.status).toBe(200);
    release();
    expect((await first).status).toBe(200);
    expect(renewed).toEqual(["token-1", "token-1"]);
  });

  it("keeps a move's progress when a renewal asks to try the change again", async () => {
    const { store, inRequest } = await setup();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    await inRequest(readSession);
    savedLogin(store);
    const move = { from: "2026-11-23", to: "2026-11-27", name: "Tempo", idInPlan: "7", targetBefore: ["8"], newIdInPlan: "9", removed: false };
    const route = hubRoute({ write: true }, () => withSession(async () => { throw new HubMoveFailed(new HubExpired("1019"), move); }));
    const answer = await inRequest(() => route(fromPage("clink://app/api/hub/schedule/move")), "/api/hub/schedule/move");
    expect(answer.status).toBe(409);
    expect(await answer.json()).toMatchObject({ error: { code: "coros", move } });
  });

  it("signs in again with the saved login when COROS ends the session, and a read goes once more", async () => {
    const { store, inRequest } = await setup();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    const renewed = savedLogin(store);
    const sent: string[] = [];
    const calendar = hubRoute({}, () => withSession(async (session) => {
      sent.push(session.accessToken);
      if (session.accessToken === "token-1") throw new HubExpired("1019");
      return { days: [] };
    }));
    const answer = await inRequest(() => calendar(new NextRequest("clink://app/api/hub/calendar")), "/api/hub/calendar");
    expect(answer.status).toBe(200);
    expect(sent).toEqual(["token-1", "token-2"]);
    expect(renewed).toEqual(["token-1"]);
    expect(logged).not.toHaveBeenCalled();
    expect((await inRequest(readSession))?.session.accessToken).toBe("token-2");
  });

  it("never sends a change twice: the session is renewed and the athlete asked to try again", async () => {
    const { store, inRequest } = await setup();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    savedLogin(store);
    let sent = 0;
    const move = hubRoute({ write: true }, () => withSession(async () => { sent++; throw new HubExpired("1019"); }));
    const answer = await inRequest(() => move(fromPage("clink://app/api/hub/calendar/move")), "/api/hub/calendar/move");
    expect(answer.status).toBe(409);
    expect(((await answer.json()) as { error: { message: string } }).error.message).toBe("COROS signed you in again. Try that again.");
    expect(sent).toBe(1);
    expect((await inRequest(readSession))?.session.accessToken).toBe("token-2");
  });

  it("ends a session the new one is refused for too, without signing in once more", async () => {
    const { store, inRequest, state } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    const renewed = savedLogin(store);
    const calendar = hubRoute({}, () => withSession(async () => { throw new HubExpired("1019"); }));
    expect((await inRequest(() => calendar(new NextRequest("clink://app/api/hub/calendar")), "/api/hub/calendar")).status).toBe(401);
    expect(renewed).toHaveLength(1);
    expect(await state()).toEqual({ state: "ended", email: "runner@example.com" });
  });

  it("checks with COROS at most once a minute, an empty account counting as ended when a login is saved", async () => {
    const { store, state } = await setup();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: URL | RequestInfo, init?: RequestInit) => {
      const token = new Headers(init?.headers).get("accesstoken") ?? "";
      asked.push(`${new URL(String(input)).pathname} ${token}`);
      // A token COROS stopped honouring: an empty success, not a refusal.
      return Response.json(token === "token-1" ? { result: "0000", data: null } : { result: "0000", data: { userId: "42" } });
    });
    // No saved login: an empty answer says nothing, and the session stays.
    expect(await state()).toMatchObject({ state: "signedIn" });
    expect(asked).toEqual(["/account/query token-1"]);
    checkSoon();
    const renewed = savedLogin(store);
    expect(await state()).toMatchObject({ state: "signedIn" });
    expect(renewed).toEqual(["token-1"]);
    expect(asked.at(-1)).toBe("/account/query token-2");
    // Within the minute COROS isn't asked again.
    const count = asked.length;
    await state();
    expect(asked.length).toBe(count);
  });

  it("clears the empty-account backoff after a forced check succeeds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-20T12:00:00.000Z"));
      const { store, inRequest, state } = await setup();
      store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
      savedLogin(store);
      let asked = 0, accepts = false;
      vi.stubGlobal("fetch", async () => {
        asked++;
        return Response.json(accepts ? { result: "0000", data: { userId: "42" } } : { result: "0000", data: null });
      });
      const verify = () => inRequest(async () => (await (await sessionGET(new NextRequest("clink://app/api/hub/session?verify=1"))).json()) as { state: string });
      // An empty account with a saved login renews once, reads empty again and backs off for an hour.
      expect(await state()).toMatchObject({ state: "signedIn" });
      expect(asked).toBe(2);
      accepts = true;
      vi.setSystemTime(new Date("2026-11-20T12:02:00.000Z"));
      expect(await verify()).toMatchObject({ state: "signedIn" });
      expect(asked).toBe(3);
      // The forced success cleared resumesAt too, so after a minute a normal read may ask again.
      vi.setSystemTime(new Date("2026-11-20T12:04:00.000Z"));
      await state();
      expect(asked).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });
});
