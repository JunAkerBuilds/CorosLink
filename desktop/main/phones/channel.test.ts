import { createECDH, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ChannelError, Channels, deriveKeys, FrameSealer, open, seal, signedString, verifyHandshake, type ChannelIdentity, type EcJwk } from "./channel";
import { thumbprint } from "./dpop";
import vectors from "./channel-vectors.json";

const hex = (s: string) => Buffer.from(s, "hex");

/** An environment key, as remote/identity.ts makes one. */
function identity(): ChannelIdentity {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const publicJwk: EcJwk = { kty: "EC", crv: "P-256", x: String(jwk.x), y: String(jwk.y) };
  return { publicJwk, thumbprint: thumbprint(publicJwk), signBytes: (data) => sign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" }) };
}

const ecdh = (privateHex: string) => { const e = createECDH("prime256v1"); e.setPrivateKey(hex(privateHex)); return e; };

describe("the phone channel (shared vectors: CorosKit CoachChannelTests, Android CoachChannelTests)", () => {
  it("derives the same keys and seals the same bytes as the phones", () => {
    const key = identity();
    const channels = new Channels(() => vectors.environmentId, () => key);
    const answer = channels.handshake({ v: 1, epk: vectors.phoneEpk }, 0, { ephemeral: ecdh(vectors.computerEphemeralPrivate), id: vectors.id });
    expect(answer.epk).toEqual(vectors.computerEpk);
    expect(signedString(vectors.environmentId, vectors.phoneEpk as EcJwk, vectors.computerEpk as EcJwk, vectors.id)).toBe(vectors.signed);
    const { c2s, s2c } = deriveKeys(hex(vectors.shared), vectors.signed);
    expect([c2s.toString("hex"), s2c.toString("hex")]).toEqual([vectors.c2s, vectors.s2c]);
    // The phone's side checks the answer against the key it pinned.
    expect(verifyHandshake(answer, vectors.environmentId, vectors.phoneEpk as EcJwk, key.thumbprint).id).toBe(vectors.id);

    const channel = channels.get(vectors.id, 0)!;
    const { request, nonce } = channels.openRequest(channel, hex(vectors.request.sealed));
    expect(request).toEqual({ method: "GET", path: "/v1/sync/status", headers: { authorization: "DPoP tok_example" }, body: Buffer.alloc(0) });
    expect(channels.sealAnswer(channel, nonce, { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from('{"ok":true}') }, hex(vectors.answer.nonce)).toString("hex"))
      .toBe(vectors.answer.sealed);

    const computer = new FrameSealer(channel);
    for (const f of vectors.frames.phoneToComputer) expect(computer.open(hex(f.sealed))).toBe(f.text);
    for (const f of vectors.frames.computerToPhone) expect(computer.seal(f.text).toString("hex")).toBe(f.sealed);
  });

  it("won't take an answer from any key but the pinned one, or a forged signature", () => {
    const key = identity(), other = identity();
    const channels = new Channels(() => vectors.environmentId, () => key);
    const answer = channels.handshake({ v: 1, epk: vectors.phoneEpk });
    expect(() => verifyHandshake(answer, vectors.environmentId, vectors.phoneEpk as EcJwk, other.thumbprint)).toThrow(ChannelError);
    // Someone in between swapping in their own ephemeral key breaks the signature.
    const swapped = { ...answer, epk: vectors.computerEpk };
    expect(() => verifyHandshake(swapped, vectors.environmentId, vectors.phoneEpk as EcJwk, key.thumbprint)).toThrow("bad signature");
    expect(() => verifyHandshake(answer, "another-computer", vectors.phoneEpk as EcJwk, key.thumbprint)).toThrow("bad signature");
  });

  it("refuses requests that don't open, an answer for another request, and frames out of order", () => {
    const channels = new Channels(() => vectors.environmentId, identity);
    channels.handshake({ v: 1, epk: vectors.phoneEpk }, 0, { ephemeral: ecdh(vectors.computerEphemeralPrivate), id: vectors.id });
    const channel = channels.get(vectors.id, 0)!;
    const tampered = hex(vectors.request.sealed);
    tampered[20] ^= 1;
    expect(() => channels.openRequest(channel, tampered)).toThrow(ChannelError);
    const sealedAnswer = hex(vectors.answer.sealed);
    expect(() => open(channel.s2c, sealedAnswer.subarray(0, 12), sealedAnswer.subarray(12), `clink-res-v1.${vectors.id}.AAAAAAAAAAAAAAAA`)).toThrow(ChannelError);
    const computer = new FrameSealer(channel);
    expect(() => computer.open(hex(vectors.frames.phoneToComputer[1].sealed))).toThrow(ChannelError);
    // A request sealed with the answer key (a reflected answer) doesn't open either.
    const reflected = Buffer.concat([Buffer.alloc(12), seal(channel.s2c, Buffer.alloc(12), Buffer.from("x"), `clink-req-v1.${vectors.id}`)]);
    expect(() => channels.openRequest(channel, reflected)).toThrow(ChannelError);
  });

  it("keeps a channel a paired phone has used when handshakes flood in", () => {
    const channels = new Channels(() => vectors.environmentId, identity);
    const id = channels.handshake({ v: 1, epk: vectors.phoneEpk }).id as string;
    const stranger = channels.handshake({ v: 1, epk: vectors.phoneEpk }).id as string;
    channels.get(id)!.proven = true;
    for (let i = 0; i < 600; i++) channels.handshake({ v: 1, epk: vectors.phoneEpk });
    expect(channels.get(id)).not.toBeNull();
    expect(channels.get(stranger)).toBeNull();
  });

  it("forgets channels after an hour, and offers none without a key", () => {
    const channels = new Channels(() => vectors.environmentId, identity);
    channels.handshake({ v: 1, epk: vectors.phoneEpk }, 0, { ephemeral: ecdh(vectors.computerEphemeralPrivate), id: vectors.id });
    expect(channels.get(vectors.id, 59 * 60_000)).not.toBeNull();
    expect(channels.get(vectors.id, 61 * 60_000)).toBeNull();
    expect(new Channels(() => "e", () => null).available).toBe(false);
    expect(() => channels.handshake({ v: 2, epk: vectors.phoneEpk })).toThrow(ChannelError);
  });
});
