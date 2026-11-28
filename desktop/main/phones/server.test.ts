import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalStore } from "../localStore";
import { b64url, sha256b64 } from "./dpop";
import type { NetworkInterfaceInfo } from "node:os";
import { isLocalIPv4, lanAddresses, PhoneServer } from "./server";
import { pairingProof, PhoneSessions } from "./sessions";
import { request as httpRequest } from "node:http";
import { WebSocket } from "ws";
import { CoachHub } from "./coachHub";
import { createECDH } from "node:crypto";
import { deriveKeys, frame, FrameSealer, open as openSealed, seal, signedString, unframe, verifyHandshake, type ChannelIdentity, type EcJwk } from "./channel";
import { thumbprint } from "./dpop";

/** A phone, signing proofs the way CorosKit's DPoPKey does. */
function phoneKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { crv: string; kty: string; x: string; y: string };
  let n = 0;
  return (method: string, url: string, token?: string) => {
    const head = b64url(JSON.stringify({ alg: "ES256", jwk: { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }, typ: "dpop+jwt" }));
    const claims: Record<string, unknown> = { htm: method, htu: url.split("?")[0], iat: Math.floor(Date.now() / 1000), jti: `jti-${Date.now()}-${n++}-xxxxxxxx` };
    if (token) claims.ath = sha256b64(token);
    const body = b64url(JSON.stringify(claims));
    return `${head}.${body}.${b64url(sign("sha256", Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: "ieee-p1363" }))}`;
  };
}

let server: PhoneServer | null = null;
afterEach(async () => { await server?.stop(); server = null; });

async function setUp() {
  const dir = mkdtempSync(path.join(tmpdir(), "phones-"));
  const store = new LocalStore(path.join(dir, "clink.db")), sessions = new PhoneSessions(path.join(dir, "phones.db"));
  server = new PhoneServer({ sessions, store, name: "Test Mac", appVersion: "0.1.0", platform: "darwin" });
  const port = await server.start(0);
  return { store, sessions, base: `http://127.0.0.1:${port}` };
}

describe("phones on the local network", () => {
  it("pairs with the QR secret, then syncs with proofs from the same key", async () => {
    const { sessions, base } = await setUp();
    const descriptor = await (await fetch(`${base}/v1/descriptor`)).json();
    expect(descriptor).toMatchObject({ environmentId: sessions.environmentId, protocol: 1, capabilities: ["sync"] });
    expect(server!.pairingLink("S")).toContain(`coroslink://remote/1?e=${sessions.environmentId}`);

    const proof = phoneKey();
    const { secret } = sessions.startPairing();
    const paired = await fetch(`${base}/v1/auth/pair`, { method: "POST", headers: { DPoP: proof("POST", `${base}/v1/auth/pair`), "Content-Type": "application/json" }, body: JSON.stringify({ secret, label: "Aker's iPhone" }) });
    expect(paired.status).toBe(200);
    const grant = await paired.json() as { sessionToken: string };
    // The secret works once.
    const again = await fetch(`${base}/v1/auth/pair`, { method: "POST", headers: { DPoP: proof("POST", `${base}/v1/auth/pair`) }, body: JSON.stringify({ secret, label: "x" }) });
    expect(again.status).toBe(401);

    const auth = (method: string, url: string) => ({ Authorization: `DPoP ${grant.sessionToken}`, DPoP: proof(method, url, grant.sessionToken), "Content-Type": "application/json" });
    const pushed = await fetch(`${base}/v1/sync`, { method: "POST", headers: auth("POST", `${base}/v1/sync`), body: JSON.stringify({ changes: [{ collection: "health.day", id: "2026-11-21", body: { hrv: 62 } }] }) });
    expect((await pushed.json()).results[0]).toMatchObject({ changed: true, version: 1 });
    const pulled = await fetch(`${base}/v1/sync?since=0`, { headers: auth("GET", `${base}/v1/sync`) });
    expect((await pulled.json()).items).toHaveLength(1);
    expect(sessions.list()[0]).toMatchObject({ label: "Aker's iPhone" });
  });

  it("refuses another phone's key, an unknown token and a revoked phone", async () => {
    const { sessions, base } = await setUp();
    const mine = phoneKey(), theirs = phoneKey();
    const { secret } = sessions.startPairing();
    const grant = await (await fetch(`${base}/v1/auth/pair`, { method: "POST", headers: { DPoP: mine("POST", `${base}/v1/auth/pair`) }, body: JSON.stringify({ secret, label: "Phone" }) })).json() as { sessionToken: string };
    const stolen = await fetch(`${base}/v1/sync/status`, { headers: { Authorization: `DPoP ${grant.sessionToken}`, DPoP: theirs("GET", `${base}/v1/sync/status`, grant.sessionToken) } });
    expect(stolen.status).toBe(401);
    expect((await fetch(`${base}/v1/sync/status`, { headers: { Authorization: "DPoP nope", DPoP: mine("GET", `${base}/v1/sync/status`, "nope") } })).status).toBe(401);
    sessions.remove(sessions.list()[0].id);
    expect((await fetch(`${base}/v1/sync/status`, { headers: { Authorization: `DPoP ${grant.sessionToken}`, DPoP: mine("GET", `${base}/v1/sync/status`, grant.sessionToken) } })).status).toBe(401);
  });

  it("knows which addresses are on the local network", () => {
    expect(["192.168.1.4", "10.0.0.2", "172.20.1.1", "100.100.1.1", "::ffff:192.168.0.9"].every(isLocalIPv4)).toBe(true);
    expect(["8.8.8.8", "172.32.0.1", "127.0.0.1", "fe80::1"].some(isLocalIPv4)).toBe(false);
  });

  it("puts Wi-Fi first in the pairing code, not the virtual adapters Windows lists before it", () => {
    const nic = (address: string): NetworkInterfaceInfo => ({ address, family: "IPv4", internal: false, netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null });
    // A Windows PC with WSL, Docker, VirtualBox and a VPN: the Wi-Fi address came fifth and fell off the code.
    expect(lanAddresses({
      "vEthernet (WSL (Hyper-V firewall))": [nic("172.28.80.1")],
      "vEthernet (Default Switch)": [nic("172.20.0.1")],
      "VirtualBox Host-Only Network": [nic("192.168.56.1")],
      "Conexión de red Bluetooth": [nic("169.254.33.2")],
      "Ethernet 2": [nic("169.254.120.4")],
      "Wi-Fi": [nic("192.168.1.37")],
      Tailscale: [nic("100.101.2.3")],
      "Loopback Pseudo-Interface 1": [{ ...nic("127.0.0.1"), internal: true }],
    })).toEqual(["192.168.1.37", "100.101.2.3", "169.254.120.4"]);
    expect(lanAddresses({ en7: [nic("10.0.0.7")], en0: [nic("192.168.1.20")], utun4: [nic("100.90.1.1")], utun3: [nic("10.8.0.2")] }))
      .toEqual(["192.168.1.20", "10.0.0.7", "100.90.1.1"]);
  });
});

describe("who may ask, on the local network", () => {
  it("answers only to this computer's own address and port in Host, so a web page can't rebind a name to it", async () => {
    const { base } = await setUp();
    const port = Number(new URL(base).port);
    expect((await viaTunnel(port, `127.0.0.1:${port}`, "GET", "/v1/descriptor", {})).status).toBe(200);
    expect((await viaTunnel(port, `rebound.example:${port}`, "GET", "/v1/descriptor", {})).status).toBe(421);
    expect((await viaTunnel(port, "127.0.0.1", "GET", "/v1/descriptor", {})).status).toBe(421);
    // No tunnel is linked: its kind of name means nothing here either.
    expect((await viaTunnel(port, "0123456789abcdef.coroslinkrelay.com", "GET", "/v1/descriptor", {})).status).toBe(421);
  });

  it("counts wrong pairing codes per phone, so one sender's guesses don't lock out the athlete's phone", async () => {
    const { sessions, base } = await setUp();
    const port = Number(new URL(base).port);
    const guesser = phoneKey();
    sessions.startPairing();
    for (let i = 0; i < 10; i++) {
      const answer = await viaTunnel(port, `127.0.0.1:${port}`, "POST", "/v1/auth/pair", { DPoP: guesser("POST", `${base}/v1/auth/pair`) }, JSON.stringify({ secret: `wrong-${i}` }));
      expect(answer.status).toBe(401);
    }
    expect((await viaTunnel(port, `127.0.0.1:${port}`, "POST", "/v1/auth/pair", { DPoP: guesser("POST", `${base}/v1/auth/pair`) }, JSON.stringify({ secret: "wrong" }))).status).toBe(429);
  });
});

/** A request as cloudflared makes it: from this computer, with the tunnel's name as Host. */
function viaTunnel(port: number, hostName: string, method: string, pathName: string, headers: Record<string, string>, body?: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path: pathName, headers: { ...headers, Host: hostName } }, (res) => {
      let text = "";
      res.on("data", (c: Buffer) => { text += c.toString(); });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) as Record<string, unknown> : {} }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

describe("Coach for phones, on the network and through the tunnel", () => {
  async function withCoach(identity?: ChannelIdentity) {
    const dir = mkdtempSync(path.join(tmpdir(), "phones-"));
    const store = new LocalStore(path.join(dir, "clink.db")), sessions = new PhoneSessions(path.join(dir, "phones.db"));
    const hub = new CoachHub({ items: () => store, ask: async () => new Response(""), provider: async () => "codex" });
    const minted: unknown[] = [];
    server = new PhoneServer({
      sessions, store, name: "Test Mac", appVersion: "0.1.0", platform: "darwin", keyThumbprint: () => identity?.thumbprint ?? "THUMB",
      ...(identity ? { identity: () => identity } : {}),
      coach: { hub, models: { catalog: async () => ({ provider: "codex", providers: [] }), choose: async () => {} } },
      tunnel: {
        hostname: () => "0123456789abcdef.coroslinkrelay.com",
        verifyMint: async (request) => { if (request !== "good") throw new Error("bad signature"); return { jkt: phoneJkt, claims: { nonce: "n" } }; },
        mintAnswer: async (claims, credential, expiresAt) => { minted.push(claims); return { credential, expiresAt: new Date(expiresAt).toISOString(), proof: "P" }; },
      },
    });
    const port = await server.start(0);
    return { sessions, port, base: `http://127.0.0.1:${port}`, minted };
  }
  let phoneJkt = "";

  it("offers Coach, opens the socket with a one-time ticket and answers calls", async () => {
    const { sessions, base } = await withCoach();
    expect(await (await fetch(`${base}/v1/descriptor`)).json()).toMatchObject({ capabilities: ["sync", "coach"], keyThumbprint: "THUMB" });
    const proof = phoneKey();
    const { secret } = sessions.startPairing();
    const grant = await (await fetch(`${base}/v1/auth/pair`, { method: "POST", headers: { DPoP: proof("POST", `${base}/v1/auth/pair`) }, body: JSON.stringify({ secret, label: "Phone" }) })).json() as { sessionToken: string; permissions: string[] };
    expect(grant.permissions).toEqual(expect.arrayContaining(["sync:write", "coach:operate"]));
    const auth = (url: string) => ({ Authorization: `DPoP ${grant.sessionToken}`, DPoP: proof("POST", url, grant.sessionToken) });
    const { ticket } = await (await fetch(`${base}/v1/auth/ws-ticket`, { method: "POST", headers: auth(`${base}/v1/auth/ws-ticket`), body: "{}" })).json() as { ticket: string };

    const ws = new WebSocket(`${base.replace("http", "ws")}/v1/ws?ticket=${ticket}`);
    await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
    const call = (id: number, method: string, params: object = {}) => new Promise<Record<string, unknown>>((resolve) => {
      const on = (data: Buffer) => { const m = JSON.parse(data.toString()) as Record<string, unknown>; if (m.id === id) { ws.off("message", on); resolve(m); } };
      ws.on("message", on);
      ws.send(JSON.stringify({ id, method, params }));
    });
    expect(await call(1, "coach.listSessions")).toEqual({ id: 1, result: { sessions: [] } });
    const created = await call(2, "coach.createSession") as { result: { session: { id: string } } };
    expect(await call(3, "coach.listSessions")).toMatchObject({ result: { sessions: [{ id: created.result.session.id }] } });
    expect(await call(4, "coach.confirm", { kind: "corosAction" })).toMatchObject({ error: { code: "unsupported" } });
    expect(await call(5, "nope")).toMatchObject({ error: { code: "unsupported" } });

    // The ticket worked once; removing the phone closes its socket.
    const again = new WebSocket(`${base.replace("http", "ws")}/v1/ws?ticket=${ticket}`);
    await expect(new Promise((resolve, reject) => { again.once("open", resolve); again.once("error", reject); })).rejects.toThrow();
    const closed = new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));
    sessions.remove(sessions.list()[0].id);
    expect(await closed).toBe(4401);
  });

  it("gives a phone away from home a session through the relay's one-time credential, once the athlete allows it", async () => {
    const { sessions, port, base, minted } = await withCoach();
    const tunnel = "0123456789abcdef.coroslinkrelay.com";
    const proof = phoneKey();
    // The phone key's thumbprint, as the relay's mint request names it.
    const jwk = JSON.parse(Buffer.from(proof("GET", "x").split(".")[0], "base64url").toString()).jwk;
    phoneJkt = (await import("./dpop")).thumbprint(jwk);

    expect((await viaTunnel(port, tunnel, "GET", "/v1/descriptor", {})).json).toMatchObject({ capabilities: ["sync", "coach"] });
    // Any other name on this computer is refused, and the mint only works through the tunnel.
    expect((await viaTunnel(port, "evil.example", "GET", "/v1/descriptor", {})).status).toBe(421);
    expect((await fetch(`${base}/v1/relay/mint`, { method: "POST", body: JSON.stringify({ request: "good" }) })).status).toBe(404);
    expect((await viaTunnel(port, tunnel, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "forged" }))).status).toBe(401);

    // A phone this computer never let in: the athlete is asked first, and the relay hears 423 to pass on.
    const asked = await viaTunnel(port, tunnel, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "good" }));
    expect(asked).toMatchObject({ status: 423, json: { error: { code: "approval_required" } } });
    expect(minted).toEqual([]);
    sessions.answerRequest(sessions.pendingRequests()[0].id, true);
    const mint = await viaTunnel(port, tunnel, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "good" }));
    expect(mint.status).toBe(200);
    expect(minted).toEqual([{ nonce: "n" }]);
    const credential = mint.json.credential as string;
    const url = `https://${tunnel}/v1/auth/bootstrap`;
    const grant = await viaTunnel(port, tunnel, "POST", "/v1/auth/bootstrap", { DPoP: proof("POST", url) }, JSON.stringify({ credential }));
    expect(grant.status).toBe(200);
    expect(grant.json.sessionToken).toEqual(expect.any(String));
    // Once only.
    expect((await viaTunnel(port, tunnel, "POST", "/v1/auth/bootstrap", { DPoP: proof("POST", url) }, JSON.stringify({ credential }))).status).toBe(401);
    // The QR pairing stays on the local network.
    expect((await viaTunnel(port, tunnel, "POST", "/v1/auth/pair", {}, "{}")).status).toBe(404);
  });

  /** The phone's key, and its thumbprint as the relay's mint request names it; the athlete has allowed it here. */
  async function relayPhone(sessions: PhoneSessions) {
    const proof = phoneKey();
    phoneJkt = (await import("./dpop")).thumbprint(JSON.parse(Buffer.from(proof("GET", "x").split(".")[0], "base64url").toString()).jwk);
    sessions.mintCredential(phoneJkt);
    sessions.answerRequest(sessions.pendingRequests().find((r) => r.jkt === phoneJkt)!.id, true);
    return proof;
  }
  const TUNNEL = "0123456789abcdef.coroslinkrelay.com";
  const BOOTSTRAP = `https://${TUNNEL}/v1/auth/bootstrap`;

  it("won't let a phone removed here back in through the relay until it scans a new code", async () => {
    const { sessions, port, base } = await withCoach();
    const proof = await relayPhone(sessions);
    const first = await viaTunnel(port, TUNNEL, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "good" }));
    expect((await viaTunnel(port, TUNNEL, "POST", "/v1/auth/bootstrap", { DPoP: proof("POST", BOOTSTRAP) }, JSON.stringify({ credential: first.json.credential, label: "iPhone" }))).status).toBe(200);
    // A second credential, minted before the athlete removes the phone, is no good after it.
    const early = await viaTunnel(port, TUNNEL, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "good" }));
    sessions.remove(sessions.list()[0].id);
    expect((await viaTunnel(port, TUNNEL, "POST", "/v1/auth/bootstrap", { DPoP: proof("POST", BOOTSTRAP) }, JSON.stringify({ credential: early.json.credential }))).status).toBe(401);
    const refused = await viaTunnel(port, TUNNEL, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "good" }));
    expect(refused).toMatchObject({ status: 403, json: { error: { code: "phone_removed" } } });
    expect(sessions.list()).toEqual([]);

    // Scanning a new code on this network lets it use the relay again.
    const { secret } = sessions.startPairing();
    expect((await fetch(`${base}/v1/auth/pair`, { method: "POST", headers: { DPoP: proof("POST", `${base}/v1/auth/pair`) }, body: JSON.stringify({ secret, label: "iPhone" }) })).status).toBe(200);
    expect((await viaTunnel(port, TUNNEL, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "good" }))).status).toBe(200);
  });

  it("spends a relay credential only with the key it was minted for", async () => {
    const { sessions, port } = await withCoach();
    await relayPhone(sessions);
    const mint = await viaTunnel(port, TUNNEL, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "good" }));
    const other = phoneKey();
    expect((await viaTunnel(port, TUNNEL, "POST", "/v1/auth/bootstrap", { DPoP: other("POST", BOOTSTRAP) }, JSON.stringify({ credential: mint.json.credential }))).status).toBe(401);
  });

  it("counts failed relay sign-ins per sender, so junk from one address can't keep the athlete's phone out", async () => {
    const { sessions, port } = await withCoach();
    const attacker = phoneKey();
    const junk = (ip: string) => viaTunnel(port, TUNNEL, "POST", "/v1/auth/bootstrap", { DPoP: attacker("POST", BOOTSTRAP), "CF-Connecting-IP": ip }, JSON.stringify({ credential: "junk" }));
    for (let i = 0; i < 10; i++) expect((await junk("203.0.113.9")).status).toBe(401);
    expect((await junk("203.0.113.9")).status).toBe(429);

    // The athlete's phone, from its own address, still gets in.
    const proof = await relayPhone(sessions);
    const mint = await viaTunnel(port, TUNNEL, "POST", "/v1/relay/mint", {}, JSON.stringify({ request: "good" }));
    const grant = await viaTunnel(port, TUNNEL, "POST", "/v1/auth/bootstrap", { DPoP: proof("POST", BOOTSTRAP), "CF-Connecting-IP": "198.51.100.4" }, JSON.stringify({ credential: mint.json.credential }));
    expect(grant.status).toBe(200);
  });

  it("pairs on the network with a proof for the phone's key, never needing the secret itself", async () => {
    const { sessions, base } = await withCoach();
    expect(await (await fetch(`${base}/v1/descriptor`)).json()).toMatchObject({ pairing: ["proof", "secret"] });
    const { secret } = sessions.startPairing();
    const mine = phoneKey(), theirs = phoneKey();
    const jkt = (await import("./dpop")).thumbprint(JSON.parse(Buffer.from(mine("GET", "x").split(".")[0], "base64url").toString()).jwk);
    const pair = (key: typeof mine, body: object) => fetch(`${base}/v1/auth/pair`, { method: "POST", headers: { DPoP: key("POST", `${base}/v1/auth/pair`) }, body: JSON.stringify(body) });
    // Someone who copied the proof off the Wi-Fi can't use it with their own key.
    expect((await pair(theirs, { proof: pairingProof(secret, jkt), label: "Laptop" })).status).toBe(401);
    expect((await pair(mine, { proof: pairingProof(secret, jkt), label: "iPhone" })).status).toBe(200);
    expect(sessions.list().map((p) => p.label)).toEqual(["iPhone"]);
  });

  /** This computer's environment key. */
  function computerKey(): ChannelIdentity {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = privateKey.export({ format: "jwk" });
    const publicJwk: EcJwk = { kty: "EC", crv: "P-256", x: String(jwk.x), y: String(jwk.y) };
    return { publicJwk, thumbprint: thumbprint(publicJwk), signBytes: (data) => sign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" }) };
  }

  /** One request sealed for `channel`, as it goes on the wire. */
  function sealedRequest(channel: { id: string; keys: { c2s: Buffer } }, method: string, pathName: string, headers: Record<string, string>, body = "") {
    const nonce = Buffer.from(Array.from({ length: 12 }, () => Math.floor(Math.random() * 256)));
    return Buffer.concat([nonce, seal(channel.keys.c2s, nonce, frame({ method, path: pathName, headers }, Buffer.from(body)), `clink-req-v1.${channel.id}`)]);
  }

  /** A phone's side of the sealed channel, as CorosKit's CoachChannel does it. */
  async function phoneChannel(base: string, environmentId: string, pinned: string) {
    const ephemeral = createECDH("prime256v1");
    ephemeral.generateKeys();
    const raw = ephemeral.getPublicKey();
    const epk: EcJwk = { kty: "EC", crv: "P-256", x: b64url(raw.subarray(1, 33)), y: b64url(raw.subarray(33)) };
    const answer = await (await fetch(`${base}/v1/channel`, { method: "POST", body: JSON.stringify({ v: 1, epk }) })).json() as Record<string, unknown>;
    const { id, computerEpk } = verifyHandshake(answer, environmentId, epk, pinned);
    const shared = ephemeral.computeSecret(Buffer.concat([Buffer.from([4]), Buffer.from(computerEpk.x, "base64url"), Buffer.from(computerEpk.y, "base64url")]));
    const keys = deriveKeys(shared, signedString(environmentId, epk, computerEpk, id));
    const send = async (method: string, pathName: string, headers: Record<string, string>, body = "") => {
      const nonce = Buffer.from(Array.from({ length: 12 }, () => Math.floor(Math.random() * 256)));
      const sealed = Buffer.concat([nonce, seal(keys.c2s, nonce, frame({ method, path: pathName, headers }, Buffer.from(body)), `clink-req-v1.${id}`)]);
      const reply = await fetch(`${base}/v1/sealed`, { method: "POST", headers: { "Clink-Channel": id }, body: sealed });
      expect(reply.status).toBe(200);
      const data = Buffer.from(await reply.arrayBuffer());
      const opened = unframe(openSealed(keys.s2c, data.subarray(0, 12), data.subarray(12), `clink-res-v1.${id}.${b64url(nonce)}`));
      return { status: opened.header.status as number, json: JSON.parse(opened.body.toString()) as Record<string, unknown> };
    };
    return { id, keys, send };
  }

  it("seals pairing, sync and the socket end to end, and keeps a sealed phone sealed", async () => {
    const key = computerKey();
    const { sessions, base } = await withCoach(key);
    expect(await (await fetch(`${base}/v1/descriptor`)).json()).toMatchObject({ channel: 1, keyThumbprint: key.thumbprint });
    // The QR code carries the key the phone pins.
    expect(server!.pairingLink("S")).toContain(`&k=${key.thumbprint}`);

    const channel = await phoneChannel(base, sessions.environmentId, key.thumbprint);
    const proof = phoneKey();
    const { secret } = sessions.startPairing();
    const jkt = thumbprint(JSON.parse(Buffer.from(proof("GET", "x").split(".")[0], "base64url").toString()).jwk);
    const paired = await channel.send("POST", "/v1/auth/pair", { dpop: proof("POST", `${base}/v1/auth/pair`) }, JSON.stringify({ proof: pairingProof(secret, jkt), label: "iPhone" }));
    expect(paired.status).toBe(200);
    const token = paired.json.sessionToken as string;
    const auth = (method: string, pathName: string) => ({ authorization: `DPoP ${token}`, dpop: proof(method, `${base}${pathName}`, token) });

    expect(await channel.send("GET", "/v1/sync/status", auth("GET", "/v1/sync/status"))).toMatchObject({ status: 200 });
    // Paired through the channel, the phone's token no longer works in plain, whoever sends it.
    const plain = await fetch(`${base}/v1/sync/status`, { headers: { Authorization: `DPoP ${token}`, DPoP: proof("GET", `${base}/v1/sync/status`, token) } });
    expect(plain.status).toBe(403);
    expect(await plain.json()).toMatchObject({ error: { code: "sealed_required" } });
    // A channel this computer didn't make is refused; so is the relay's route.
    expect((await fetch(`${base}/v1/sealed`, { method: "POST", headers: { "Clink-Channel": "AAAAAAAAAAAAAAAAAAAAAA" }, body: Buffer.alloc(40) })).status).toBe(401);
    expect(await channel.send("POST", "/v1/relay/mint", {}, "{}")).toMatchObject({ status: 404 });

    // The socket: its ticket comes through the channel and opens a sealed socket on that channel only.
    const { ticket } = (await channel.send("POST", "/v1/auth/ws-ticket", auth("POST", "/v1/auth/ws-ticket"), "{}")).json as { ticket: string };
    const wrong = new WebSocket(`${base.replace("http", "ws")}/v1/ws?ticket=${ticket}`);
    await expect(new Promise((resolve, reject) => { wrong.once("open", resolve); wrong.once("error", reject); })).rejects.toThrow();
    // One socket per channel: a second would count its frames from 0 with the same keys. Asked for another ticket,
    // the computer says the channel is gone, and the phone makes a new one.
    const again = await fetch(`${base}/v1/sealed`, { method: "POST", headers: { "Clink-Channel": channel.id }, body: sealedRequest(channel, "POST", "/v1/auth/ws-ticket", auth("POST", "/v1/auth/ws-ticket"), "{}") });
    expect(again.status).toBe(401);
    expect(await again.json()).toMatchObject({ error: { code: "channel_unknown" } });
    expect(await channel.send("GET", "/v1/sync/status", auth("GET", "/v1/sync/status"))).toMatchObject({ status: 200 });
    const next = await phoneChannel(base, sessions.environmentId, key.thumbprint);
    const { ticket: second } = (await next.send("POST", "/v1/auth/ws-ticket", auth("POST", "/v1/auth/ws-ticket"), "{}")).json as { ticket: string };
    const ws = new WebSocket(`${base.replace("http", "ws")}/v1/ws?ticket=${second}&channel=${next.id}`);
    await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
    const phone = new FrameSealer({ id: next.id, ...next.keys, expiresAt: Infinity }, "phone");
    const reply = new Promise<string>((resolve) => ws.once("message", (data: Buffer) => resolve(phone.open(data))));
    ws.send(phone.seal(JSON.stringify({ id: 1, method: "coach.listSessions" })));
    expect(JSON.parse(await reply)).toEqual({ id: 1, result: { sessions: [] } });
    // A plain frame on a sealed socket ends it.
    const closed = new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));
    ws.send(JSON.stringify({ id: 2, method: "coach.listSessions" }));
    expect(await closed).toBe(1008);
  });

  it("keeps working in plain for phones from before the channel", async () => {
    const { sessions, base } = await withCoach(computerKey());
    const proof = phoneKey();
    const { secret } = sessions.startPairing();
    const grant = await (await fetch(`${base}/v1/auth/pair`, { method: "POST", headers: { DPoP: proof("POST", `${base}/v1/auth/pair`) }, body: JSON.stringify({ secret, label: "Phone" }) })).json() as { sessionToken: string };
    const status = await fetch(`${base}/v1/sync/status`, { headers: { Authorization: `DPoP ${grant.sessionToken}`, DPoP: proof("GET", `${base}/v1/sync/status`, grant.sessionToken) } });
    expect(status.status).toBe(200);
  });
});
