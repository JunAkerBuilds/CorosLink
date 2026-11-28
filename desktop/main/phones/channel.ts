// The phone channel: end-to-end encryption between a phone and this computer, the same on the local network and
// through the Cloudflare Tunnel (docs/security-transport.md). Cloudflare ends the phone's TLS at its edge, so TLS alone
// can't keep it (or the Wi-Fi) out: requests and socket frames are sealed here instead, with keys only the phone and
// this computer have.
//
//   POST /v1/channel  {v, epk}  →  {v, id, epk, jwk, sig}
//     The phone's ephemeral P-256 key in, this computer's ephemeral key out, signed (ES256) by its environment key,
//     which the phone has pinned (the QR code's `k`, the relay's computer list, or its first handshake).
//     signed = "clink-channel-v1." + environmentId + "." + thumb(phone epk) + "." + thumb(computer epk) + "." + id
//     c2s / s2c = HKDF-SHA256(ECDH, salt = SHA-256(signed), info = "clink-channel-v1 c2s" / " s2c", 32 bytes)
//   POST /v1/sealed, Clink-Channel: <id>
//     body = nonce(12) ‖ AES-256-GCM(c2s, u32 ‖ {method, path, headers} ‖ raw body, aad "clink-req-v1.<id>")
//     answer = nonce(12) ‖ AES-256-GCM(s2c, u32 ‖ {status, headers} ‖ raw body, aad "clink-res-v1.<id>.<b64 request nonce>")
//   Socket frames (binary): AES-256-GCM(c2s or s2c, nonce = 0000 ‖ u64 counter, text, aad "clink-ws-v1.<id>"),
//     counters from 0 in each direction, so a frame can't be replayed, dropped or reordered unnoticed. One socket per
//     channel: asking for a second ticket through it is answered 401 `channel_unknown`, and the phone makes a new one.
import { createCipheriv, createDecipheriv, createECDH, createHash, createPublicKey, hkdfSync, randomBytes, verify, type ECDH } from "node:crypto";
import { b64url, thumbprint } from "./dpop";

export const CHANNEL_VERSION = 1;
const CHANNEL_MS = 60 * 60_000;
const MAX_CHANNELS = 500;
const COORD = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[A-Za-z0-9_-]{22}$/;
/** A sealed request or answer's header part: small. */
const MAX_HEADER = 16 * 1024;

export interface EcJwk { kty: "EC"; crv: "P-256"; x: string; y: string }
/** What signs the handshake: this computer's environment key (remote/identity.ts). */
export interface ChannelIdentity { publicJwk: EcJwk; thumbprint: string; signBytes(data: Buffer): Buffer }
export interface Channel {
  id: string; c2s: Buffer; s2c: Buffer; expiresAt: number;
  /**
   * A socket ticket was handed out through this channel. Socket frames count from 0 with the channel's own keys, so a
   * channel carries one socket and no more: a second would use the same key and nonces again.
   */
  ticketed?: boolean;
  /** A paired phone has used it (a session, a pairing or a bootstrap went through). Handshakes need no session, so when the list is full the ones nobody has proven go first. */
  proven?: boolean;
}
export interface SealedRequest { method: string; path: string; headers: Record<string, string>; body: Buffer }
export interface SealedAnswer { status: number; headers: Record<string, string>; body: Buffer }

export class ChannelError extends Error {}

const isJwk = (v: unknown): v is EcJwk => {
  const j = v as Record<string, unknown> | null;
  return !!j && j.kty === "EC" && j.crv === "P-256" && typeof j.x === "string" && COORD.test(j.x) && typeof j.y === "string" && COORD.test(j.y);
};
const jwkThumb = (j: EcJwk) => thumbprint({ crv: "P-256", kty: "EC", x: j.x, y: j.y });
/** The uncompressed point (0x04 ‖ x ‖ y) of a public JWK. */
const point = (j: EcJwk) => Buffer.concat([Buffer.from([4]), Buffer.from(j.x, "base64url"), Buffer.from(j.y, "base64url")]);

export function signedString(environmentId: string, phoneEpk: EcJwk, computerEpk: EcJwk, id: string): string {
  return `clink-channel-v1.${environmentId}.${jwkThumb(phoneEpk)}.${jwkThumb(computerEpk)}.${id}`;
}

/** The two keys, from the ECDH secret and the signed string. */
export function deriveKeys(shared: Buffer, signed: string): { c2s: Buffer; s2c: Buffer } {
  const salt = createHash("sha256").update(signed).digest();
  const key = (info: string) => Buffer.from(hkdfSync("sha256", shared, salt, info, 32));
  return { c2s: key("clink-channel-v1 c2s"), s2c: key("clink-channel-v1 s2c") };
}

export function seal(key: Buffer, nonce: Buffer, plaintext: Buffer, aad: string): Buffer {
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(aad));
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

export function open(key: Buffer, nonce: Buffer, sealed: Buffer, aad: string): Buffer {
  if (sealed.length < 16) throw new ChannelError("short");
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  try { return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]); }
  catch { throw new ChannelError("does not open"); }
}

/** u32 ‖ header JSON ‖ body. */
export function frame(header: object, body: Buffer): Buffer {
  const head = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(head.length);
  return Buffer.concat([length, head, body]);
}

export function unframe(data: Buffer): { header: Record<string, unknown>; body: Buffer } {
  if (data.length < 4) throw new ChannelError("short");
  const length = data.readUInt32BE(0);
  if (length > MAX_HEADER || 4 + length > data.length) throw new ChannelError("bad header");
  let header: unknown;
  try { header = JSON.parse(data.subarray(4, 4 + length).toString("utf8")); } catch { throw new ChannelError("bad header"); }
  if (typeof header !== "object" || header === null || Array.isArray(header)) throw new ChannelError("bad header");
  return { header: header as Record<string, unknown>, body: data.subarray(4 + length) };
}

const stringHeaders = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (typeof v === "object" && v !== null && !Array.isArray(v)) {
    for (const [k, value] of Object.entries(v)) if (typeof value === "string" && /^[a-z0-9-]{1,40}$/.test(k)) out[k] = value.slice(0, 8192);
  }
  return out;
};

/** The channels this computer has made: by id, for an hour each, at most a few hundred. */
export class Channels {
  private readonly open = new Map<string, Channel>();
  constructor(private readonly environmentId: () => string, private readonly identity: () => ChannelIdentity | null) {}

  /** Whether the handshake can be offered: this computer has its key. */
  get available(): boolean { return !!this.identity(); }

  /** The answer to `POST /v1/channel`. Throws ChannelError for a body that isn't a handshake. */
  handshake(body: Record<string, unknown> | null, now = Date.now(), fixed?: { ephemeral: ECDH; id: string }): Record<string, unknown> {
    const identity = this.identity();
    if (!identity) throw new ChannelError("no key");
    if (body?.v !== CHANNEL_VERSION || !isJwk(body.epk)) throw new ChannelError("not a handshake");
    const id = fixed?.id ?? randomBytes(16).toString("base64url");
    const ephemeral = fixed?.ephemeral ?? createECDH("prime256v1");
    if (!fixed) ephemeral.generateKeys();
    let shared: Buffer;
    try { shared = ephemeral.computeSecret(point(body.epk)); } catch { throw new ChannelError("bad key"); }
    const raw = ephemeral.getPublicKey();
    const epk: EcJwk = { kty: "EC", crv: "P-256", x: b64url(raw.subarray(1, 33)), y: b64url(raw.subarray(33, 65)) };
    const signed = signedString(this.environmentId(), body.epk, epk, id);
    const { c2s, s2c } = deriveKeys(shared, signed);
    for (const [k, c] of this.open) if (c.expiresAt <= now) this.open.delete(k);
    this.open.set(id, { id, c2s, s2c, expiresAt: now + CHANNEL_MS });
    // Full: the oldest that no paired phone has used goes first, so a flood of handshakes can't push a phone's out.
    while (this.open.size > MAX_CHANNELS) {
      let oldest: string | undefined;
      for (const [k, c] of this.open) if (!c.proven) { oldest = k; break; }
      this.open.delete(oldest ?? (this.open.keys().next().value as string));
    }
    return { v: CHANNEL_VERSION, id, epk, jwk: identity.publicJwk, sig: b64url(identity.signBytes(Buffer.from(signed))) };
  }

  get(id: string, now = Date.now()): Channel | null {
    const c = ID.test(id) ? this.open.get(id) : undefined;
    return c && c.expiresAt > now ? c : null;
  }

  /** A sealed request, opened. Throws ChannelError when it doesn't open. */
  openRequest(channel: Channel, data: Buffer): { request: SealedRequest; nonce: Buffer } {
    if (data.length < 12 + 16) throw new ChannelError("short");
    const nonce = data.subarray(0, 12);
    const { header, body } = unframe(open(channel.c2s, nonce, data.subarray(12), `clink-req-v1.${channel.id}`));
    if (typeof header.method !== "string" || !/^[A-Z]{3,7}$/.test(header.method) || typeof header.path !== "string" || !header.path.startsWith("/v1/")) {
      throw new ChannelError("bad request");
    }
    return { request: { method: header.method, path: header.path, headers: stringHeaders(header.headers), body }, nonce };
  }

  sealAnswer(channel: Channel, requestNonce: Buffer, answer: SealedAnswer, nonce = randomBytes(12)): Buffer {
    const plain = frame({ status: answer.status, headers: answer.headers }, answer.body);
    return Buffer.concat([nonce, seal(channel.s2c, nonce, plain, `clink-res-v1.${channel.id}.${b64url(requestNonce)}`)]);
  }
}

/** A socket's frames, sealed: counters from 0 each way. */
export class FrameSealer {
  private sent = 0n;
  private received = 0n;
  constructor(private readonly channel: Channel, private readonly side: "computer" | "phone" = "computer") {}

  private static nonce(counter: bigint): Buffer {
    const n = Buffer.alloc(12);
    n.writeBigUInt64BE(counter, 4);
    return n;
  }

  private get outKey() { return this.side === "computer" ? this.channel.s2c : this.channel.c2s; }
  private get inKey() { return this.side === "computer" ? this.channel.c2s : this.channel.s2c; }

  seal(text: string): Buffer {
    return seal(this.outKey, FrameSealer.nonce(this.sent++), Buffer.from(text), `clink-ws-v1.${this.channel.id}`);
  }

  /** The frame's text; throws ChannelError for one that doesn't open (the socket should close). */
  open(data: Buffer): string {
    return open(this.inKey, FrameSealer.nonce(this.received++), data, `clink-ws-v1.${this.channel.id}`).toString("utf8");
  }
}

/** For the phone's side in tests: checks the computer's handshake answer against the pinned thumbprint. */
export function verifyHandshake(answer: Record<string, unknown>, environmentId: string, phoneEpk: EcJwk, pinned: string): { id: string; computerEpk: EcJwk } {
  const { id, epk, jwk, sig } = answer;
  if (typeof id !== "string" || !ID.test(id) || !isJwk(epk) || !isJwk(jwk) || typeof sig !== "string") throw new ChannelError("bad answer");
  if (jwkThumb(jwk) !== pinned) throw new ChannelError("not the pinned computer");
  const key = createPublicKey({ key: { ...jwk }, format: "jwk" });
  const signed = signedString(environmentId, phoneEpk, epk, id);
  if (!verify("sha256", Buffer.from(signed), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"))) throw new ChannelError("bad signature");
  return { id, computerEpk: epk };
}
