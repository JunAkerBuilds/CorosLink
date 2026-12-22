import { describe, expect, it } from "vitest";
import { followSignIn, isGoogleAccountPage, SignInLog } from "./signInLog";

const PAGE = "https://accounts.google.com/v3/signin/identifier?Email=someone%40example.com&code=abc123";
function setup(watches?: (url: string) => boolean) {
  const lines: string[] = [], clock = { ms: 0 };
  return { lines, clock, log: new SignInLog("ytmusic", (l) => lines.push(l), watches, () => clock.ms) };
}

describe("the sign-in page's log", () => {
  it("names the site and the code, never the address", () => {
    const { lines, log } = setup();
    log.loaded(PAGE, 200);
    log.failed(PAGE, -118, "ERR_CONNECTION_TIMED_OUT");
    log.gone(PAGE, "crashed");
    log.closed();
    expect(lines).toEqual([
      "Sign-in page (ytmusic): accounts.google.com loaded (HTTP 200)",
      "Sign-in page (ytmusic): accounts.google.com didn't load (ERR_CONNECTION_TIMED_OUT -118)",
      "Sign-in page (ytmusic): accounts.google.com stopped working (crashed)",
      "Sign-in page (ytmusic): closed before the sign-in finished",
    ]);
    expect(lines.join()).not.toMatch(/someone|abc123|identifier/);
  });

  it("says once that a page keeps reloading, and keeps its address out", () => {
    const { lines, log, clock } = setup();
    for (let i = 0; i < 8; i++) { log.started(`${PAGE}&try=${i}`); clock.ms += 2000; }
    expect(lines).toEqual(["Sign-in page (ytmusic): accounts.google.com keeps reloading (4 loads in 6 s)"]);
  });

  it("doesn't call a slow walk through the pages a reload", () => {
    const { lines, log, clock } = setup();
    for (const step of ["identifier", "pwd", "totp", "consent", "done"]) log.started(`https://accounts.google.com/${step}`);
    for (let i = 0; i < 6; i++) { log.started(PAGE); clock.ms += 15_000; }
    expect(lines).toEqual([]);
  });

  it("leaves out a load another one replaced, and pages that aren't watched", () => {
    const { lines, log } = setup(isGoogleAccountPage);
    log.failed(PAGE, -3, "ERR_ABORTED");
    log.loaded("https://www.youtube.com/watch?v=abc", 200);
    log.loaded("about:blank", 200);
    expect(lines).toEqual([]);
  });

  it("knows Google's sign-in on its country sites, and nothing that only looks like it", () => {
    expect(isGoogleAccountPage("https://accounts.google.com/ServiceLogin")).toBe(true);
    expect(isGoogleAccountPage("https://accounts.google.com.hk/x")).toBe(true);
    expect(isGoogleAccountPage("https://www.youtube.com/")).toBe(false);
    expect(isGoogleAccountPage("https://accounts.google.evil.com/")).toBe(false);
  });

  it("follows the page itself, not its frames or moves within it", () => {
    const { lines, log } = setup();
    const on: Record<string, (...a: unknown[]) => void> = {};
    followSignIn({ on: (name: string, fn: (...a: unknown[]) => void) => { on[name] = fn; }, isDestroyed: () => false, getURL: () => PAGE } as never, log);
    for (let i = 0; i < 5; i++) {
      on["did-start-navigation"]({ isMainFrame: false, isSameDocument: false, url: PAGE });
      on["did-start-navigation"]({ isMainFrame: true, isSameDocument: true, url: PAGE });
    }
    on["did-fail-load"]({}, -105, "ERR_NAME_NOT_RESOLVED", PAGE, false);
    expect(lines).toEqual([]);
    on["did-fail-load"]({}, -105, "ERR_NAME_NOT_RESOLVED", PAGE, true);
    on["render-process-gone"]({}, { reason: "oom" });
    expect(lines).toHaveLength(2);
  });
});
