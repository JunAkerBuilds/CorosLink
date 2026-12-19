// What every /api/hub route handler shares: the sealed session cookies, the same-site check, and turning
// results and failures into JSON answers.
//
// The session COROS handed out and the email typed are kept inside an httpOnly cookie. With "Remember this account"
// on (the default, as in CorosLink), the email and the password's MD5 are also kept, by the main process and sealed
// with the keychain (`login.ts`, desktop/main/corosLogin.ts), and a session COROS ends is renewed with them, as
// CorosLink did: reads go again with the new session, a change is never sent twice (the athlete is asked to try it
// again). Without a saved login, or when renewing needs COROS's emailed code, the session ends and the browser is
// told so. At most once a minute, reading who is signed in also asks COROS whether it still takes the session.
//
// The session is also shared with the paired phone through the store on this computer (`shared.ts`), so a sign-in
// on one doesn't end the other's. When COROS ends it, only the cookie here goes: the shared copy is left alone.
//
// The cookie is a copy of that shared session, not the only one: when it is missing (the cookie jar couldn't be
// opened, it ran out, the app's own session changed), the copy in the store is used again, unless COROS already
// ended that very token or the athlete signed out of it. A session COROS ended is remembered (`clink_hub_ended`), so
// Connections still says "COROS signed you out" with the email after a restart, and Error logs say when and why.
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import type { HubSessionInfo } from "@/data/hub";
import { HUB_REGIONS, TrainingHub, regionName, type HubChallenge, type HubSession } from "./client";
import { HubExpired, HubForbidden, HubInvalid, HubMoveFailed, HubRenewed, HubSignedOut, errorResponse } from "./errors";
import { hubLogin } from "./login";
import { open, seal } from "./seal";
import { fromThisSite } from "./validate";
import { readAccount, upstream } from "@/server/local/http";
import { readShared, SHARED_COLLECTION, SHARED_ID, sharedBody, type SharedSession } from "./shared";
import { t } from "@/lib/i18n";

const SESSION_COOKIE = "clink_hub";
const PENDING_COOKIE = "clink_hub_code";
const ENDED_COOKIE = "clink_hub_ended";
const SESSION_SECONDS = 30 * 24 * 3600;
const PENDING_SECONDS = 15 * 60;
const ENDED_SECONDS = 400 * 24 * 3600;
const MAX_BODY = 256 * 1024;

/** The signed-in session and the email it was signed in with. */
export interface StoredSession { session: HubSession; email: string }
/** In the cookie, also which store's session it belongs to: the sample athlete's never gets the real one. */
interface SealedSession extends StoredSession { owner: string }
/** A sign-in waiting for COROS's emailed code. No password or hash in it. */
export interface StoredPending { challenge: HubChallenge; email: string }
/**
 * A session that went: COROS ended it (`ended`) or the athlete signed out (`signedOut`). `token` is a hash of its
 * token, so the store's copy of that session isn't taken up again.
 */
interface SealedEnded { owner: string; email: string; token: string; why: "ended" | "signedOut" }

export const hub = new TrainingHub();

const cookieOptions = (maxAge: number) => ({
  httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production", path: "/api/hub", maxAge,
});
/** The ended marker is read by `/api/sync` too (a sync pull can bring the shared session back), so it stays site-wide. */
const endedCookieOptions = (maxAge: number) => ({ ...cookieOptions(maxAge), path: "/" });

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

const whole = (session: Partial<HubSession> | undefined): session is HubSession =>
  !!session && isText(session.accessToken) && isText(session.userId) && typeof session.regionId === "string" && HUB_REGIONS.includes(session.baseURL ?? "");

/** A token as `clink_hub_ended` keeps it: enough to know it again, not to use it. */
const tokenMark = (token: string): string => createHash("sha256").update(`clink-hub-ended:${token}`).digest("base64url").slice(0, 22);

/** The session in the cookie, or else the store's copy (see the top of this file); null when there is neither. */
export async function readSession(): Promise<StoredSession | null> {
  const owner = (await readAccount())?.viewer.id;
  if (!owner) return null;
  const value = open(SESSION_COOKIE, (await cookies()).get(SESSION_COOKIE)?.value) as Partial<SealedSession> | null;
  if (value && value.owner === owner && typeof value.email === "string" && whole(value.session)) return { session: value.session, email: value.email };
  return takeUpStored(owner);
}

/** The store's copy of the session, put in the cookie; null when there is none, or COROS or the athlete ended it. */
async function takeUpStored(owner: string): Promise<StoredSession | null> {
  const shared = await storedShared();
  if (!shared) return null;
  const ended = await readEnded(owner);
  if (ended?.token === tokenMark(shared.session.accessToken)) return null;
  const stored = { session: shared.session, email: shared.email || ended?.email || "" };
  await writeSession(stored);
  return stored;
}

/** `hub.session/me` from the store on this computer, or null. Never throws. */
async function storedShared(): Promise<SharedSession | null> {
  try {
    const account = await readAccount();
    if (!account) return null;
    const response = await upstream(`/api/v1/me/sync/items?key=${encodeURIComponent(`${SHARED_COLLECTION}/${SHARED_ID}`)}`, { token: account.token });
    if (!response.ok) return null;
    const items = ((await response.json()) as { items?: { collection?: unknown; id?: unknown; deleted?: unknown; body?: unknown }[] }).items;
    const item = items?.find((i) => i.collection === SHARED_COLLECTION && i.id === SHARED_ID && i.deleted !== true);
    return item ? readShared(item.body) : null;
  } catch {
    return null;
  }
}

async function readEnded(owner: string): Promise<SealedEnded | null> {
  const value = open(ENDED_COOKIE, (await cookies()).get(ENDED_COOKIE)?.value) as Partial<SealedEnded> | null;
  if (!value || value.owner !== owner || typeof value.token !== "string" || typeof value.email !== "string") return null;
  return { owner, email: value.email, token: value.token, why: value.why === "signedOut" ? "signedOut" : "ended" };
}

/** Whether COROS ended the session here and nobody has signed in since: the email it was signed in with. */
export async function endedEmail(): Promise<string | null> {
  const owner = (await readAccount())?.viewer.id;
  const ended = owner ? await readEnded(owner) : null;
  return ended?.why === "ended" ? ended.email : null;
}

export async function writeSession(stored: StoredSession): Promise<void> {
  const owner = (await readAccount())?.viewer.id;
  const jar = await cookies();
  if (!owner) {
    jar.set(SESSION_COOKIE, "", cookieOptions(0));
    jar.set(PENDING_COOKIE, "", cookieOptions(0));
    return;
  }
  // A session COROS already ended (the phone sending the same one again) isn't put back.
  if ((await readEnded(owner))?.token === tokenMark(stored.session.accessToken)) return;
  const sealed: SealedSession = { session: stored.session, email: stored.email, owner };
  jar.set(SESSION_COOKIE, seal(SESSION_COOKIE, sealed, SESSION_SECONDS), cookieOptions(SESSION_SECONDS));
  jar.set(PENDING_COOKIE, "", cookieOptions(0));
  jar.set(ENDED_COOKIE, "", endedCookieOptions(0));
}

/**
 * The session went: COROS ended it, or the athlete signed out. It is remembered by its token, so the store's copy of
 * it isn't taken up again; COROS ending it goes to Error logs with what COROS answered and where.
 */
export async function endSession(why: SealedEnded["why"], detail?: { corosCode?: string; where?: string }): Promise<void> {
  const owner = (await readAccount())?.viewer.id;
  const used = owner ? await sessionInUse(owner) : null;
  await clearSession();
  if (owner && used) {
    const ended: SealedEnded = { owner, email: used.email, token: tokenMark(used.session.accessToken), why };
    (await cookies()).set(ENDED_COOKIE, seal(ENDED_COOKIE, ended, ENDED_SECONDS), endedCookieOptions(ENDED_SECONDS));
  }
  if (why === "ended") {
    const code = detail?.corosCode ? ` (COROS ${detail.corosCode})` : "";
    console.error(`COROS ended the Training Hub session${code}${detail?.where ? ` on ${detail.where}` : ""}. Sign in again on Connections.`);
  }
}

/** The session the last request went with: the cookie's, or without one the store's copy. */
async function sessionInUse(owner: string): Promise<SharedSession | null> {
  const value = open(SESSION_COOKIE, (await cookies()).get(SESSION_COOKIE)?.value) as Partial<SealedSession> | null;
  const session = value?.session;
  if (value?.owner === owner && whole(session)) return { session, email: value.email ?? "" };
  return storedShared();
}

/**
 * COROS refused the session: renewed with the saved login when there is one (the main process says how it went in
 * Error logs), or ended. The new session, put in the cookie, or null when it ended.
 */
async function renewOrEnd(expired: HubExpired, where: string, failedToken?: string): Promise<StoredSession | null> {
  const owner = (await readAccount())?.viewer.id;
  const used = owner ? await sessionInUse(owner) : null;
  const login = hubLogin();
  // Renew the token the failed request actually used. Reading a newer cookie (already renewed by another request)
  // would make the saved login sign in a second time and replace the fresh session.
  const deadToken = failedToken ?? expired.token ?? used?.session.accessToken;
  if (deadToken && login) {
    try {
      const renewed = await login.renew(deadToken);
      await writeSession(renewed);
      return renewed;
    } catch { /* ended below */ }
  }
  await endSession("ended", { corosCode: expired.corosCode, where });
  return null;
}

const CHECK_EVERY_MS = 60_000;
const CHECK_BACKOFF_MS = 60 * 60_000;
const CHECK_MAX_BACKOFF_MS = 24 * 60 * 60_000;
const checks = { last: Number.NEGATIVE_INFINITY, resumesAt: Number.NEGATIVE_INFINITY, backoff: 0 };

/**
 * Asks COROS whether it still takes the session (CorosLink's session check): at most once a minute unless `force`.
 * With a saved login an empty account counts as a refused token and is renewed; a session just renewed that reads
 * empty too is how this account answers, so it is kept and checked again in 1 h, then 2 h, … 24 h. Without a saved
 * login only a refusal counts. The session after the check, or null when COROS ended it. Only a forced check says
 * that COROS couldn't be reached.
 */
export async function checkSession(stored: StoredSession, where: string, force = false): Promise<StoredSession | null> {
  const now = Date.now();
  if (!force && (now - checks.last < CHECK_EVERY_MS || now < checks.resumesAt)) return stored;
  checks.last = now;
  const emptyIsEnded = (await hubLogin()?.email()) != null;
  try {
    await hub.check(stored.session, emptyIsEnded);
    checks.backoff = 0;
    checks.resumesAt = Number.NEGATIVE_INFINITY;
    return stored;
  } catch (error) {
    if (!(error instanceof HubExpired)) {
      if (force) throw error;
      return stored;
    }
    const renewed = await renewOrEnd(error, where, stored.session.accessToken);
    if (!renewed) return null;
    if (error.corosCode !== "empty") {
      checks.backoff = 0;
      checks.resumesAt = Number.NEGATIVE_INFINITY;
      return renewed;
    }
    try {
      await hub.check(renewed.session, true);
    } catch (again) {
      if (!(again instanceof HubExpired)) return renewed;
      if (again.corosCode !== "empty") { await endSession("ended", { corosCode: again.corosCode, where }); return null; }
      checks.backoff = Math.min(CHECK_MAX_BACKOFF_MS, checks.backoff ? checks.backoff * 2 : CHECK_BACKOFF_MS);
      checks.resumesAt = Date.now() + checks.backoff;
    }
    return renewed;
  }
}

/** For tests: the next read of who is signed in checks with COROS again. */
export function checkSoon(): void {
  checks.last = Number.NEGATIVE_INFINITY;
  checks.resumesAt = Number.NEGATIVE_INFINITY;
  checks.backoff = 0;
}

export async function readPending(): Promise<StoredPending | null> {
  const value = open(PENDING_COOKIE, (await cookies()).get(PENDING_COOKIE)?.value) as Partial<StoredPending> | null;
  const challenge = value?.challenge;
  if (!challenge || typeof value.email !== "string") return null;
  if (!isText(challenge.loginTicket) || !isText(challenge.appKey) || !isText(challenge.account) || !isText(challenge.accountType)
    || typeof challenge.regionId !== "string" || !HUB_REGIONS.includes(challenge.baseURL)) return null;
  return { challenge, email: value.email };
}

export async function writePending(stored: StoredPending): Promise<void> {
  (await cookies()).set(PENDING_COOKIE, seal(PENDING_COOKIE, stored, PENDING_SECONDS), cookieOptions(PENDING_SECONDS));
}

/** Drops the session and any waiting code. What is remembered about a session that went stays until a new one is written. */
export async function clearSession(): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, "", cookieOptions(0));
  jar.set(PENDING_COOKIE, "", cookieOptions(0));
}

/**
 * Writes the session to the store on this computer after a sign-in here (or deletes it after a sign-out, with
 * `null`), so their phone uses the same one: COROS keeps one session per account. A failure is only logged:
 * the sign-in here still stands, and the phone keeps what it had.
 */
export async function shareSession(stored: StoredSession | null): Promise<void> {
  try {
    const account = await readAccount();
    if (!account) return;
    const change = stored
      ? { collection: SHARED_COLLECTION, id: SHARED_ID, body: sharedBody(stored) }
      : { collection: SHARED_COLLECTION, id: SHARED_ID, deleted: true };
    const response = await upstream("/api/v1/me/sync", { method: "POST", token: account.token, body: JSON.stringify({ changes: [change] }) });
    if (!response.ok) console.error(`Sharing the Hub session answered ${response.status}`);
  } catch (error) {
    console.error("Sharing the Hub session failed:", error instanceof Error ? error.name : "unknown error");
  }
}

/** What the browser may know about the sign-in: never the token. */
export function sessionInfo(stored: StoredSession): HubSessionInfo {
  return { state: "signedIn", email: stored.email, region: t(regionName(stored.session.baseURL)), regionId: stored.session.regionId };
}

/** Runs `work` with the signed-in session; `HubSignedOut` without one, `HubExpired` while COROS's ending stands. */
export async function withSession<T>(work: (session: HubSession, stored: StoredSession) => Promise<T>): Promise<T> {
  const stored = await readSession();
  if (!stored) {
    if ((await endedEmail()) !== null) throw new HubExpired("", true);
    throw new HubSignedOut();
  }
  try {
    return await work(stored.session, stored);
  } catch (error) {
    // Remember which session COROS refused: another request may renew the cookie before this error is handled.
    const expired = error instanceof HubExpired ? error : error instanceof HubMoveFailed && error.cause instanceof HubExpired ? error.cause : null;
    if (expired && expired.token === undefined) expired.token = stored.session.accessToken;
    throw error;
  }
}

function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

/** The request's JSON object, at most 256 KB. */
export async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) throw new HubInvalid(t("Send JSON."));
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new HubInvalid(t("That's too much to send at once."));
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HubInvalid(t("Send JSON."));
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new HubInvalid(t("Send a JSON object."));
  return parsed as Record<string, unknown>;
}

/** The HubExpired behind a failure, if COROS ending the session is what it was. */
const expiredBy = (error: unknown): HubExpired | null =>
  error instanceof HubExpired ? error : error instanceof HubMoveFailed && error.cause instanceof HubExpired ? error.cause : null;

/**
 * `work`, and when COROS refused the session, renewed with the saved login: a read goes once more with the new
 * session; a change isn't sent again (it may be asked again), so `HubRenewed` says to try it again. A session that
 * can't be renewed, or a new one COROS refuses too, ends.
 */
async function renewing(request: NextRequest, options: { write?: boolean }, work: (request: NextRequest) => Promise<unknown>): Promise<unknown> {
  try {
    return await work(request);
  } catch (error) {
    const expired = expiredBy(error);
    if (!expired || expired.known) throw error;
    const where = request.nextUrl.pathname;
    if (!(await renewOrEnd(expired, where))) throw error;
    if (options.write) throw new HubRenewed(error instanceof HubMoveFailed ? error.move : undefined);
    try {
      return await work(request);
    } catch (again) {
      const twice = expiredBy(again);
      if (twice && !twice.known) await endSession("ended", { corosCode: twice.corosCode, where });
      throw again;
    }
  }
}

/**
 * A route handler around `work`. `write` handlers change something (here or at COROS) and refuse requests
 * that didn't come from this site's own pages. When COROS has ended the session and it can't be renewed (`renewing`),
 * the cookie is dropped and the answer is 401 `expired`: the browser shows "COROS signed you out".
 */
export function hubRoute(options: { write?: boolean; signingIn?: boolean }, work: (request: NextRequest) => Promise<unknown>) {
  return async (request: NextRequest): Promise<Response> => {
    try {
      // Training Hub needs the app's own session, like every screen.
      if (!(await readAccount())) return reply({ error: { code: "signedOut", message: t("C-LINK is still starting. Try again in a moment.") } }, 401);
      if (options.write) {
        const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
        if (!fromThisSite(request.headers, host)) throw new HubForbidden();
      }
      return reply(await renewing(request, options, work));
    } catch (error) {
      const { status, body } = errorResponse(error, options.signingIn);
      if (status === 500) console.error("Hub route failed:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error");
      return reply(body, status);
    }
  };
}
