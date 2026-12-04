// The phones paired with this computer: one session each, bound to the phone's key (DPoP thumbprint). Only a hash of
// each session token is kept, so the database alone can't be used to pose as a phone.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const SESSION_DAYS = 90;
const PAIRING_MINUTES = 10;
/** What a paired phone may do: sync, and use Coach here (read, ask, approve). */
export const PHONE_PERMISSIONS = ["sync:read", "sync:write", "coach:read", "coach:operate", "coach:approve"];
/** A credential the relay handed a phone away from home works once, for this long. */
const BOOTSTRAP_MS = 2 * 60_000;
/** A phone asking through the relay waits this long for the athlete to answer on the computer. */
const REQUEST_MS = 10 * 60_000;
/** Requests waiting at once; past this the oldest goes. */
const MAX_REQUESTS = 5;

/**
 * What a phone sends to pair instead of the QR code's secret: an HMAC-SHA256, keyed with the secret, of the phone's own
 * key thumbprint. Someone watching the Wi-Fi learns nothing they can pair with: the proof only works for that key.
 */
export function pairingProof(secret: string, jkt: string): string {
  return createHmac("sha256", Buffer.from(secret, "base64url")).update(`clink-pair-v1.${jkt}`).digest("base64url");
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** A phone that isn't known here asking to connect through the relay, until the athlete allows or denies it. */
export interface PhoneRequest { id: string; jkt: string; requestedAt: string }
/** What the relay's mint request gets: a credential, or why not. */
export type Minted = { credential: string; expiresAt: number } | "removed" | "pending";

export interface PhoneSession {
  id: string; jkt: string; label: string; createdAt: string; lastUsedAt: string; expiresAt: string;
  /** The phone has used the sealed channel (channel.ts): plain requests with its token are refused from then on. */
  sealed?: boolean;
}
export interface Grant { sessionToken: string; expiresAt: string; permissions: string[] }

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const token = (bytes: number) => randomBytes(bytes).toString("base64url");
const days = (n: number) => n * 24 * 3600 * 1000;

export class PhoneSessions {
  private readonly db: DatabaseSync;
  private pairing: { secret: string; expiresAt: number } | null = null;
  /** One-time credentials minted for the relay, by hash: the phone key each is for, and when it lapses. */
  private readonly credentials = new Map<string, { jkt: string; expiresAt: number }>();
  /** Called when a phone's session ends (removed here, or signed out on the phone): its sockets close. */
  onEnded: (id: string) => void = () => {};
  readonly environmentId: string;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS phones (
        id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, jkt TEXT NOT NULL, label TEXT NOT NULL,
        created_at TEXT NOT NULL, last_used_at TEXT NOT NULL, expires_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS removed (jkt TEXT PRIMARY KEY, removed_at TEXT NOT NULL);
      -- Phone keys the athlete let in here (by scanning a code, or allowing a relay request): the relay may bring
      -- them back without asking again, after they sign out or their session lapses.
      CREATE TABLE IF NOT EXISTS allowed (jkt TEXT PRIMARY KEY, allowed_at TEXT NOT NULL);
      INSERT OR IGNORE INTO allowed (jkt, allowed_at) SELECT jkt, created_at FROM phones;
    `);
    // Added with the sealed channel: an older phones.db gets the column.
    const columns = this.db.prepare("PRAGMA table_info(phones)").all() as { name: string }[];
    if (!columns.some((c) => c.name === "sealed")) this.db.exec("ALTER TABLE phones ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0");
    const saved = this.db.prepare("SELECT value FROM meta WHERE key = 'environment'").get() as { value: string } | undefined;
    // 16 random bytes, base64url: the 22 characters the phones expect.
    this.environmentId = saved?.value ?? token(16);
    if (!saved) this.db.prepare("INSERT INTO meta (key, value) VALUES ('environment', ?)").run(this.environmentId);
  }

  /** The port phones were given, so a saved address keeps working after a restart. */
  get port(): number {
    return Number((this.db.prepare("SELECT value FROM meta WHERE key = 'port'").get() as { value: string } | undefined)?.value ?? 0);
  }

  set port(value: number) {
    this.db.prepare("INSERT INTO meta (key, value) VALUES ('port', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(value));
  }

  /** A new one-time pairing secret, replacing any earlier one. 32 random bytes; good for ten minutes. */
  startPairing(now = Date.now()): { secret: string; expiresAt: number } {
    this.pairing = { secret: token(32), expiresAt: now + PAIRING_MINUTES * 60_000 };
    return this.pairing;
  }

  get pairingOpen(): boolean {
    return !!this.pairing && this.pairing.expiresAt > Date.now();
  }

  /**
   * Spends the pairing secret for a session bound to `jkt`. Null when the secret is wrong, used or expired. The way
   * C-LINK versions from before `pairWithProof` pair: the secret itself crosses the network.
   */
  pair(secret: string, jkt: string, label: string, now = Date.now()): Grant | null {
    return this.spendPairing((open) => same(secret, open), jkt, label, now);
  }

  /** Pairs with `pairingProof(secret, jkt)`: the phone shows it has the code without sending it. */
  pairWithProof(proof: string, jkt: string, label: string, now = Date.now()): Grant | null {
    return this.spendPairing((open) => same(proof, pairingProof(open, jkt)), jkt, label, now);
  }

  private spendPairing(matches: (secret: string) => boolean, jkt: string, label: string, now: number): Grant | null {
    const open = this.pairing;
    if (!open || open.expiresAt <= now) return null;
    if (!matches(open.secret)) return null;
    this.pairing = null;
    // Scanning a code here is the athlete's say-so: a phone removed earlier may use the relay again.
    this.db.prepare("DELETE FROM removed WHERE jkt = ?").run(jkt);
    const grant = this.issue(jkt, label, now);
    this.onPaired();
    return grant;
  }

  /** Whether the athlete removed the phone with key `jkt` here: it comes back only by scanning a new code. */
  isRemoved(jkt: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM removed WHERE jkt = ?").get(jkt);
  }

  /** Whether the athlete let the phone with key `jkt` in here, and hasn't removed it since. */
  isAllowed(jkt: string): boolean {
    return !this.isRemoved(jkt) && !!this.db.prepare("SELECT 1 FROM allowed WHERE jkt = ?").get(jkt);
  }

  /** Called when the athlete adds a phone here: it scanned a code, or they allowed its request from the relay. */
  onPaired: () => void = () => {};

  /** Called when a phone not known here asks to connect through the relay: the computer should ask the athlete. */
  onRequest: (request: PhoneRequest) => void = () => {};
  private readonly requests = new Map<string, PhoneRequest & { at: number }>();

  /** Relay requests waiting for the athlete, oldest first. */
  pendingRequests(now = Date.now()): PhoneRequest[] {
    for (const [jkt, r] of this.requests) if (now - r.at > REQUEST_MS) this.requests.delete(jkt);
    return [...this.requests.values()].map(({ id, jkt, requestedAt }) => ({ id, jkt, requestedAt }));
  }

  /** The athlete's answer to a relay request: allowed, the phone's next try gets in; denied, it's kept out like a removed phone. */
  answerRequest(id: string, allow: boolean, now = Date.now()): boolean {
    const found = this.pendingRequests(now).find((r) => r.id === id);
    if (!found) return false;
    this.requests.delete(found.jkt);
    const at = new Date(now).toISOString();
    if (allow) this.db.prepare("INSERT INTO allowed (jkt, allowed_at) VALUES (?, ?) ON CONFLICT(jkt) DO UPDATE SET allowed_at = excluded.allowed_at").run(found.jkt, at);
    else this.db.prepare("INSERT INTO removed (jkt, removed_at) VALUES (?, ?) ON CONFLICT(jkt) DO UPDATE SET removed_at = excluded.removed_at").run(found.jkt, at);
    if (allow) this.onPaired();
    return true;
  }

  /**
   * A one-time credential for the phone key `jkt`, for the relay to hand that phone (cloud/mint.ts). "removed" for a
   * phone removed (or denied) here. A phone the athlete never let in here is "pending": the relay alone (or whoever
   * holds the coroslink.com account) can't add a phone, so the computer asks first, and the phone tries again.
   */
  mintCredential(jkt: string, now = Date.now()): Minted {
    if (this.isRemoved(jkt)) return "removed";
    if (!this.isAllowed(jkt)) {
      // One that lapsed unanswered is dropped first, so the phone's next try asks the athlete again.
      this.pendingRequests(now);
      if (!this.requests.has(jkt)) {
        const request = { id: token(9), jkt, requestedAt: new Date(now).toISOString(), at: now };
        this.requests.set(jkt, request);
        while (this.requests.size > MAX_REQUESTS) this.requests.delete(this.requests.keys().next().value as string);
        this.onRequest({ id: request.id, jkt, requestedAt: request.requestedAt });
      }
      return "pending";
    }
    for (const [hash, c] of this.credentials) if (c.expiresAt <= now) this.credentials.delete(hash);
    const credential = token(32), expiresAt = now + BOOTSTRAP_MS;
    this.credentials.set(hashOf(credential), { jkt, expiresAt });
    return { credential, expiresAt };
  }

  /** Spends a relay-brokered credential for a session, if it is for this key and still good. */
  bootstrap(credential: string, jkt: string, label: string, now = Date.now()): Grant | null {
    const hash = hashOf(credential), found = this.credentials.get(hash);
    if (!found) return null;
    this.credentials.delete(hash);
    if (found.expiresAt <= now || found.jkt !== jkt || !this.isAllowed(jkt)) return null;
    return this.issue(jkt, label, now);
  }

  private issue(jkt: string, label: string, now: number): Grant {
    const sessionToken = token(32), at = new Date(now).toISOString(), expiresAt = new Date(now + days(SESSION_DAYS)).toISOString();
    const clean = label.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) || "Phone";
    // The same phone pairing again (same key): its earlier session goes, so it's listed once.
    for (const old of this.db.prepare("SELECT id FROM phones WHERE jkt = ?").all(jkt) as { id: string }[]) this.onEnded(old.id);
    this.db.prepare("DELETE FROM phones WHERE jkt = ?").run(jkt);
    this.db.prepare("INSERT INTO allowed (jkt, allowed_at) VALUES (?, ?) ON CONFLICT(jkt) DO NOTHING").run(jkt, at);
    this.db.prepare("INSERT INTO phones (id, token_hash, jkt, label, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(token(9), hashOf(sessionToken), jkt, clean, at, at, expiresAt);
    return { sessionToken, expiresAt, permissions: PHONE_PERMISSIONS };
  }

  /** The session a token names, if it is still good, without extending it (for checking the phone's proof first). */
  find(sessionToken: string, now = Date.now()): PhoneSession | null {
    const row = this.db.prepare("SELECT * FROM phones WHERE token_hash = ?").get(hashOf(sessionToken)) as Record<string, string> | undefined;
    if (!row || Date.parse(row.expires_at) <= now) return null;
    return { id: row.id, jkt: row.jkt, label: row.label, createdAt: row.created_at, lastUsedAt: row.last_used_at, expiresAt: row.expires_at, sealed: Number(row.sealed) === 1 };
  }

  /** The session a token names has used the sealed channel: from now on it only comes in sealed. */
  markSealed(sessionToken: string): void {
    this.db.prepare("UPDATE phones SET sealed = 1 WHERE token_hash = ?").run(hashOf(sessionToken));
  }

  /** The session a token names, if it is still good; each use extends it to 90 days from now. */
  use(sessionToken: string, now = Date.now()): PhoneSession | null {
    const row = this.db.prepare("SELECT * FROM phones WHERE token_hash = ?").get(hashOf(sessionToken)) as Record<string, string> | undefined;
    if (!row) return null;
    if (Date.parse(row.expires_at) <= now) {
      this.db.prepare("DELETE FROM phones WHERE id = ?").run(row.id);
      return null;
    }
    const at = new Date(now).toISOString(), expiresAt = new Date(now + days(SESSION_DAYS)).toISOString();
    this.db.prepare("UPDATE phones SET last_used_at = ?, expires_at = ? WHERE id = ?").run(at, expiresAt, row.id);
    return { id: row.id, jkt: row.jkt, label: row.label, createdAt: row.created_at, lastUsedAt: at, expiresAt };
  }

  list(): PhoneSession[] {
    return (this.db.prepare("SELECT * FROM phones ORDER BY created_at").all() as Record<string, string>[]).map((r) => ({
      id: r.id, jkt: r.jkt, label: r.label, createdAt: r.created_at, lastUsedAt: r.last_used_at, expiresAt: r.expires_at,
    }));
  }

  /** Removes a phone. It can't sign in again through the relay until it scans a new code here. */
  remove(id: string, now = Date.now()): boolean {
    const row = this.db.prepare("SELECT jkt FROM phones WHERE id = ?").get(id) as { jkt: string } | undefined;
    if (!row) return false;
    this.db.prepare("DELETE FROM phones WHERE id = ?").run(id);
    this.db.prepare("INSERT INTO removed (jkt, removed_at) VALUES (?, ?) ON CONFLICT(jkt) DO UPDATE SET removed_at = excluded.removed_at").run(row.jkt, new Date(now).toISOString());
    this.db.prepare("DELETE FROM allowed WHERE jkt = ?").run(row.jkt);
    for (const [hash, c] of this.credentials) if (c.jkt === row.jkt) this.credentials.delete(hash);
    this.onEnded(id);
    return true;
  }

  /** Ends the session a token names (the phone's own sign-out). */
  end(sessionToken: string): void {
    const row = this.db.prepare("SELECT id FROM phones WHERE token_hash = ?").get(hashOf(sessionToken)) as { id: string } | undefined;
    if (!row) return;
    this.db.prepare("DELETE FROM phones WHERE id = ?").run(row.id);
    this.onEnded(row.id);
  }
}
