// What each COROS sign-in step did, for Diagnostics: the server asked, how long it took, and what it answered (COROS's
// code and message, a wanted code, or why no answer came). Never the email, the password, a code or a token.
// The main process sets where the lines go (desktop/main/main.ts); without it they go nowhere.
const slot = globalThis as typeof globalThis & { __clinkHubTrace?: (line: string) => void };
export const setHubTrace = (sink: ((line: string) => void) | undefined): void => { slot.__clinkHubTrace = sink; };
export const hubTrace = (line: string): void => { try { slot.__clinkHubTrace?.(line); } catch { /* diagnostics never break a sign-in */ } };

/** Why a request got no answer, as the network stack names it ("ETIMEDOUT", "ENOTFOUND", a certificate code): no address, no text. */
export function netCause(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "timed out";
  for (let at: unknown = error.cause, depth = 0; at instanceof Error && depth < 4; at = at.cause, depth++) {
    const code = (at as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z0-9_]{3,60}$/.test(code)) return code;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9_]{3,60}$/.test(code) ? code : error.name;
}

/** COROS's own words, short and on one line. */
export const brief = (message: string | null | undefined): string => (message ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
