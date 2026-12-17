// The COROS Training Hub sign-in for this browser.
import { checkSession, clearSession, endedEmail, endSession, hub, hubRoute, readBody, readPending, readSession, sessionInfo, shareSession, writePending, writeSession } from "@/server/hub/http";
import { forgetExerciseCatalogs } from "@/server/hub/calendar";
import { hubLogin } from "@/server/hub/login";
import { account, passwordHash } from "@/server/hub/validate";
import type { HubSessionInfo } from "@/data/hub";

/**
 * Who is signed in. Never the token. COROS is asked whether it still takes the session at most once a minute, and
 * always with `?verify=1` (checkSession): one it ended is renewed with the saved login, or ends. A session COROS ended
 * stays `ended`, with its email, until the athlete signs in again or signs out.
 */
export const GET = hubRoute({}, async (request): Promise<HubSessionInfo> => {
  const stored = await readSession();
  if (stored) {
    const checked = await checkSession(stored, request.nextUrl.pathname, request.nextUrl.searchParams.get("verify") === "1");
    return checked ? sessionInfo(checked) : { state: "ended", email: stored.email };
  }
  const pending = await readPending();
  if (pending) return { state: "needsCode", email: pending.email, codeSentTo: pending.challenge.account };
  const ended = await endedEmail();
  return ended !== null ? { state: "ended", ...(ended ? { email: ended } : {}) } : { state: "signedOut" };
});

/**
 * Signs in with `{ email, passwordHash }`, the hash being the password's MD5 worked out in the browser. The
 * server bcrypts it with a fresh salt for COROS, as COROS's own web sign-in does, and keeps neither.
 */
export const POST = hubRoute({ write: true, signingIn: true }, async (request): Promise<HubSessionInfo> => {
  const body = await readBody(request);
  const email = account(body.email);
  const hash = passwordHash(body.passwordHash);
  await clearSession();
  const result = await hub.signIn(email, hash);
  // COROS took the password (a code challenge comes only after it does): kept to sign in again with, unless
  // "Remember this account" was turned off.
  const login = hubLogin();
  if (login) await (body.remember === false ? login.forget() : login.remember(email, hash));
  if (result.kind === "signedIn") {
    const stored = { session: result.session, email };
    await writeSession(stored);
    await shareSession(stored);
    return sessionInfo(stored);
  }
  await writePending({ challenge: result.challenge, email });
  return { state: "needsCode", email, codeSentTo: result.challenge.account };
});

/**
 * Signs out: the cookies go, and so does the shared copy, which signs the person's phone out too.
 * (COROS has no sign-out request in the phone app either.)
 */
export const DELETE = hubRoute({ write: true }, async (): Promise<HubSessionInfo> => {
  // Remembered by its token, so the store's copy of it isn't taken up again if sharing the sign-out fails. The saved
  // login goes too, as in CorosLink.
  await endSession("signedOut");
  await hubLogin()?.forget();
  forgetExerciseCatalogs();
  await shareSession(null);
  return { state: "signedOut" };
});
