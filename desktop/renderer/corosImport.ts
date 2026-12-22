// When to ask COROS for new activities besides its 30-minute runs (main: activities/corosImport.ts): the window
// coming to the front, and the screens that show activities opening, at most every two minutes. What a check
// brings in is synced to the screens straight away.
import { syncNow } from "@/data/sync";
import { onLocation } from "./router";

const ENDPOINT = "/api/desktop/coros-import";
const STALE_SECONDS = 120;

/** Screens that show activities: the dashboard, Activities and Calendar. */
export const showsActivities = (pathname: string): boolean =>
  pathname === "/" || /^\/(activities|calendar)(\/|$)/.test(pathname);

let lastRun: string | undefined;
let asking = false;

async function check(): Promise<void> {
  if (asking) return;
  asking = true;
  try {
    const answer = await fetch(`${ENDPOINT}?ifOlderThan=${STALE_SECONDS}`, { method: "POST", headers: { "X-Clink-Hub": "1" }, cache: "no-store" });
    if (!answer.ok) return;
    const status = (await answer.json()) as { state: string; lastRun?: string; added: number };
    const ran = status.lastRun !== undefined && status.lastRun !== lastRun;
    lastRun = status.lastRun;
    if (ran && status.added > 0) await syncNow().catch(() => undefined);
  } catch {
    // Offline or COROS unreachable: the Connections row says so, and the next check tries again.
  } finally {
    asking = false;
  }
}

export function startCorosImportChecks(): void {
  void fetch(ENDPOINT, { cache: "no-store" }).then((r) => r.json()).then((s: { lastRun?: string }) => { lastRun = s.lastRun; }, () => undefined);
  window.addEventListener("focus", () => void check());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void check(); });
  onLocation((where) => { if (showsActivities(where.pathname)) void check(); });
}
