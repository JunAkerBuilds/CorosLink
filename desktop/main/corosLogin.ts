// The COROS login Training Hub signs in again with when COROS ends the session, as CorosLink did (its
// trainingHubService.ts and corosCredentialStore.ts). Kept when the athlete leaves "Remember this account" on, on
// Connections, or brought over from CorosLink's saved login by the move.
//
// - The email and the password's MD5 (never the password), sealed with the OS keychain in coros-login.bin. Without a
//   real keychain nothing is kept: COROS ending the session asks for a sign-in, as before.
// - Exactly one re-login in flight: COROS ends the previous token each time it hands out a new one, so requests that
//   fail together all wait for the same re-login, and one that failed with a token already replaced takes the new one.
// - The new session goes to the store on this computer (`hub.session/me`), where the screens, the COROS import and the
//   paired phone all read it. A sign-out or sign-in by the athlete while it ran stands.
// - Signing in again in the background never has COROS email a code. A login that needs one, or that COROS refuses
//   (the password changed: then it is forgotten), ends the session, and the same refused token isn't tried again.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { TrainingHub, type HubSession } from "@/server/hub/client";
import { HubRefused } from "@/server/hub/errors";
import type { HubLogin } from "@/server/hub/login";
import { readShared, SHARED_COLLECTION, SHARED_ID, sharedBody } from "@/server/hub/shared";
import type { Sealer } from "./secrets";
import { setAsideUnreadable } from "./setAside";

interface Saved { account: string; pwdHash: string }

/** The store as the login uses it (LocalStore). */
export interface LoginStore {
  get(collection: string, id: string): Record<string, unknown> | undefined;
  write(changes: readonly { collection: string; id: string; body?: object }[]): unknown;
}

export interface LoginHost {
  sealer: Sealer;
  /** Whether the sealer really encrypts (secrets.ts keychainSecure). */
  secure: () => Promise<boolean>;
  store: () => LoginStore;
  hub?: TrainingHub;
  log?: (line: string) => void;
  now?: () => number;
}

export type RenewFailure = "noLogin" | "needsCode" | "refused" | "signedOut" | "unreachable";

export class RenewFailed extends Error {
  constructor(readonly why: RenewFailure, message: string) {
    super(message);
    this.name = "RenewFailed";
  }
}

/** COROS's answers to a password it doesn't take, or an account it doesn't know. */
const REFUSED = new Set(["1006", "1030", "1031"]);
/** How long a re-login that couldn't reach COROS waits before the same token tries again. */
const OFFLINE_RETRY_MS = 5 * 60_000;
const valid = (account: unknown, pwdHash: unknown): boolean =>
  typeof account === "string" && account.trim() !== "" && account.length <= 320 && typeof pwdHash === "string" && /^[a-f0-9]{32}$/.test(pwdHash);

export class CorosLogin implements HubLogin {
  private saved: Saved | null | undefined;
  private renewing: Promise<{ session: HubSession; email: string }> | null = null;
  /** The last token a re-login failed for, and why: not tried again (offline: not for a while). */
  private failed: { token: string; error: RenewFailed; at: number } | null = null;
  private readonly hub: TrainingHub;
  private readonly now: () => number;

  constructor(private readonly file: string, private readonly host: LoginHost) {
    this.hub = host.hub ?? new TrainingHub();
    this.now = host.now ?? Date.now;
  }

  private async load(): Promise<Saved | null> {
    if (this.saved !== undefined) return this.saved;
    let saved: Saved | null = null;
    try {
      if (await this.host.secure()) {
        const { text, stale } = await this.host.sealer.decrypt(await readFile(this.file));
        const read = JSON.parse(text) as Partial<Saved>;
        if (valid(read.account, read.pwdHash)) saved = { account: read.account!, pwdHash: read.pwdHash! };
        if (saved && stale) await this.write(saved);
      }
    } catch (error) {
      await setAsideUnreadable(this.file, "The saved COROS login (coros-login.bin)", error);
    }
    this.saved ??= saved;
    return this.saved;
  }

  private async write(saved: Saved): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await writeFile(temp, await this.host.sealer.encrypt(JSON.stringify(saved)), { mode: 0o600 });
      await rename(temp, this.file);
    } finally {
      await rm(temp, { force: true }).catch(() => {});
    }
  }

  async email(): Promise<string | null> {
    return (await this.load())?.account ?? null;
  }

  async remember(account: string, pwdHash: string): Promise<boolean> {
    if (!valid(account, pwdHash)) return false;
    if (!(await this.host.secure())) { await this.forget(); return false; }
    const saved = { account: account.trim(), pwdHash };
    await this.write(saved);
    this.saved = saved;
    this.failed = null;
    return true;
  }

  /** CorosLink's saved login, when none is kept here yet. */
  async adopt(account: string, pwdHash: string): Promise<boolean> {
    if (await this.load()) return false;
    return this.remember(account, pwdHash);
  }

  async forget(): Promise<void> {
    this.saved = null;
    await rm(this.file, { force: true });
  }

  renew(deadToken: string): Promise<{ session: HubSession; email: string }> {
    return (this.renewing ??= this.signInAgain(deadToken).finally(() => { this.renewing = null; }));
  }

  /** The session in the store on this computer, or null. */
  private stored(): { session: HubSession; email: string } | null {
    return readShared(this.host.store().get(SHARED_COLLECTION, SHARED_ID));
  }

  private async signInAgain(deadToken: string): Promise<{ session: HubSession; email: string }> {
    const before = this.stored();
    // Already replaced (another re-login, or the athlete or the phone signed in): that one, not one more.
    if (before && before.session.accessToken !== deadToken) return before;
    const failed = this.failed;
    if (failed?.token === deadToken && (failed.error.why !== "unreachable" || this.now() - failed.at < OFFLINE_RETRY_MS)) throw failed.error;
    try {
      return await this.signIn(deadToken, before?.session.accessToken ?? null);
    } catch (error) {
      if (error instanceof RenewFailed && error.why !== "signedOut") this.failed = { token: deadToken, error, at: this.now() };
      throw error;
    }
  }

  private async signIn(deadToken: string, storedBefore: string | null): Promise<{ session: HubSession; email: string }> {
    const login = await this.load();
    if (!login) throw new RenewFailed("noLogin", "There's no saved COROS login to sign in again with.");
    let result: Awaited<ReturnType<TrainingHub["signIn"]>>;
    try {
      result = await this.hub.signIn(login.account, login.pwdHash, { quiet: true });
    } catch (error) {
      if (error instanceof HubRefused && REFUSED.has(error.code)) {
        await this.forget();
        this.host.log?.(`COROS: the saved login was refused (COROS ${error.code}) and is forgotten. Sign in again on Connections.`);
        throw new RenewFailed("refused", "COROS refused the saved login.");
      }
      this.host.log?.(`COROS: signing in again with the saved login didn't reach COROS (${error instanceof Error ? error.message.slice(0, 160) : "unknown"}).`);
      throw new RenewFailed("unreachable", "COROS couldn't be reached to sign in again.");
    }
    if (result.kind === "needsCode") {
      this.host.log?.("COROS: signing in again needs the code COROS emails, so it can't happen on its own. Sign in again on Connections.");
      throw new RenewFailed("needsCode", "COROS wants its emailed code to sign in again.");
    }
    // The athlete signed out, or in, while this ran: their choice stands.
    const now = this.stored();
    if ((now?.session.accessToken ?? null) !== storedBefore) {
      if (now) return now;
      throw new RenewFailed("signedOut", "Signed out of COROS meanwhile.");
    }
    const renewed = { session: result.session, email: login.account };
    this.host.store().write([{ collection: SHARED_COLLECTION, id: SHARED_ID, body: sharedBody(renewed) }]);
    this.failed = null;
    this.host.log?.("COROS: signed in again with the saved login after COROS ended the Training Hub session.");
    return renewed;
  }
}
