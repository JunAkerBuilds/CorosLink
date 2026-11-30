import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PhoneServer } from "./server";
import { pairingProof, PhoneSessions } from "./sessions";

const fresh = () => new PhoneSessions(path.join(mkdtempSync(path.join(tmpdir(), "clink-phones-")), "phones.db"));

describe("PhoneSessions", () => {
  it("keeps one session per phone key when the same phone pairs again", () => {
    const sessions = fresh();
    sessions.pair(sessions.startPairing().secret, "key-a", "iPhone");
    sessions.pair(sessions.startPairing().secret, "key-a", "iPhone");
    sessions.pair(sessions.startPairing().secret, "key-b", "Pixel");
    expect(sessions.list().map((p) => p.jkt)).toEqual(["key-a", "key-b"]);
  });

  it("says a phone was added when a code is spent or a relay request allowed, and not otherwise", () => {
    const sessions = fresh();
    let paired = 0;
    sessions.onPaired = () => { paired++; };
    sessions.pair("wrong", "key-a", "iPhone");
    expect(paired).toBe(0);
    sessions.pair(sessions.startPairing().secret, "key-a", "iPhone");
    expect(paired).toBe(1);
    const now = 1_000_000;
    expect(sessions.mintCredential("key-b", now)).toBe("pending");
    const [denied] = sessions.pendingRequests(now);
    sessions.answerRequest(denied.id, false, now);
    expect(paired).toBe(1);
    expect(sessions.mintCredential("key-c", now)).toBe("pending");
    const [asked] = sessions.pendingRequests(now);
    sessions.answerRequest(asked.id, true, now);
    expect(paired).toBe(2);
  });

  it("writes spaces in the computer's name as %20 in the pairing code", () => {
    const server = new PhoneServer({ sessions: fresh(), store: { token: "t", handle: async () => new Response() }, name: "Addys MacBook Pro", appVersion: "0", platform: "darwin" });
    expect(server.pairingLink("S")).toContain("n=Addys%20MacBook%20Pro");
    // C-LINK pairs with a proof when the code says so.
    expect(server.pairingLink("S")).toMatch(/&pr=1#S$/);
  });

  it("lets a relay credential be spent once, by its own key, before it lapses", () => {
    const sessions = fresh();
    const now = 1_000_000;
    sessions.pair(sessions.startPairing(now).secret, "key-a", "iPhone", now);
    const mint = (jkt: string) => { const m = sessions.mintCredential(jkt, now); if (typeof m === "string") throw new Error(m); return m; };
    const late = mint("key-a");
    expect(sessions.bootstrap(late.credential, "key-a", "iPhone", now + 2 * 60_000)).toBeNull();
    const other = mint("key-a");
    expect(sessions.bootstrap(other.credential, "key-b", "iPhone", now)).toBeNull();
    const good = mint("key-a");
    expect(sessions.bootstrap(good.credential, "key-a", "iPhone", now)).toMatchObject({ permissions: expect.arrayContaining(["sync:read"]) });
    expect(sessions.bootstrap(good.credential, "key-a", "iPhone", now)).toBeNull();
  });

  it("remembers a removed phone across restarts, and forgets it when the phone scans a new code", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "clink-phones-")), "phones.db");
    const sessions = new PhoneSessions(file);
    // The phone signing itself out isn't a removal.
    sessions.end(sessions.pair(sessions.startPairing().secret, "key-a", "iPhone")!.sessionToken);
    expect(sessions.mintCredential("key-a")).toHaveProperty("credential");
    sessions.pair(sessions.startPairing().secret, "key-a", "iPhone");
    sessions.remove(sessions.list()[0].id);
    const reopened = new PhoneSessions(file);
    expect(reopened.isRemoved("key-a")).toBe(true);
    expect(reopened.mintCredential("key-a")).toBe("removed");
    reopened.pair(reopened.startPairing().secret, "key-a", "iPhone");
    expect(reopened.mintCredential("key-a")).toHaveProperty("credential");
  });

  it("makes the pairing proof C-LINK makes on iOS and Android (CoachPairingTests)", () => {
    expect(pairingProof("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc", "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I")).toBe("soGljKRKbT1PIfE9qPWsYLdB5O8VUZC0GxlDsiKOHkc");
  });

  it("pairs with a proof made for the phone's own key, which no other key can use", () => {
    const sessions = fresh();
    const { secret } = sessions.startPairing();
    // Seen on the Wi-Fi, the proof is no good with someone else's key, and doesn't use the code up.
    expect(sessions.pairWithProof(pairingProof(secret, "key-a"), "key-evil", "Laptop")).toBeNull();
    expect(sessions.pairWithProof(secret, "key-a", "iPhone")).toBeNull();
    expect(sessions.pairWithProof(pairingProof(secret, "key-a"), "key-a", "iPhone")).toMatchObject({ permissions: expect.arrayContaining(["sync:read"]) });
    expect(sessions.list().map((p) => p.jkt)).toEqual(["key-a"]);
    // Works once.
    expect(sessions.pairWithProof(pairingProof(secret, "key-a"), "key-a", "iPhone")).toBeNull();
  });

  it("asks the athlete before the relay may bring in a phone it never let in", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "clink-phones-")), "phones.db");
    const sessions = new PhoneSessions(file);
    const asked: string[] = [];
    sessions.onRequest = (r) => asked.push(r.jkt);
    expect(sessions.mintCredential("key-new")).toBe("pending");
    expect(sessions.mintCredential("key-new")).toBe("pending");
    expect(asked).toEqual(["key-new"]);
    const [request] = sessions.pendingRequests();
    expect(sessions.answerRequest(request.id, true)).toBe(true);
    expect(sessions.pendingRequests()).toEqual([]);
    const minted = sessions.mintCredential("key-new");
    if (typeof minted === "string") throw new Error(minted);
    expect(sessions.bootstrap(minted.credential, "key-new", "iPhone")).not.toBeNull();
    // Allowed stays allowed across restarts and the phone's own sign-out.
    expect(new PhoneSessions(file).mintCredential("key-new")).toHaveProperty("credential");

    // Denied is kept out, like a removed phone, until it scans a code here.
    sessions.mintCredential("key-stranger");
    sessions.answerRequest(sessions.pendingRequests()[0].id, false);
    expect(sessions.mintCredential("key-stranger")).toBe("removed");
  });

  it("forgets unanswered requests after ten minutes, and keeps only a few", () => {
    const sessions = fresh();
    const now = 5_000_000;
    for (let i = 0; i < 8; i++) sessions.mintCredential(`key-${i}`, now);
    expect(sessions.pendingRequests(now).map((r) => r.jkt)).toEqual(["key-3", "key-4", "key-5", "key-6", "key-7"]);
    expect(sessions.pendingRequests(now + 11 * 60_000)).toEqual([]);
  });

  it("asks again when a phone tries after its request lapsed, with nobody looking at the list", () => {
    const sessions = fresh();
    const asked: string[] = [];
    sessions.onRequest = (r) => asked.push(r.id);
    const now = 5_000_000;
    sessions.mintCredential("key-late", now);
    expect(sessions.mintCredential("key-late", now + 11 * 60_000)).toBe("pending");
    expect(asked).toHaveLength(2);
    expect(sessions.pendingRequests(now + 11 * 60_000).map((r) => r.id)).toEqual([asked[1]]);
  });

  it("lets phones paired before approvals existed back in through the relay", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "clink-phones-")), "phones.db");
    const sessions = new PhoneSessions(file);
    sessions.pair(sessions.startPairing().secret, "key-old", "iPhone");
    // An older phones.db has no allowed table: drop it, as if made before.
    (sessions as unknown as { db: { exec(sql: string): void } }).db.exec("DROP TABLE allowed");
    expect(new PhoneSessions(file).mintCredential("key-old")).toHaveProperty("credential");
  });
});
