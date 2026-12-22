import type { Row } from "@/lib/coach/items";
import { trimmedRows } from "@/data/sync/activityTrim";
import { fail, notReady, upstream } from "@/server/local/http";
import { t } from "@/lib/i18n";

// The local store authenticates every turn, even when nothing changed. Keep only collections Coach consumes.
// Each turn works on its own map so a failed or cancelled pull cannot publish a partial snapshot.
const USED = new Set(["activity", "activity.detail", "activity.trim", "health.day", "health.night", "energy.day", "health.status", "body.illness", "view.training",
  "view.strength", "view.body", "watch.state", "fuel.entry", "fuel.profile", "gym.workout", "gym.routine",
  "gym.planned", "gym.meta", "strength.correction", "body.goals", "body.measurement", "coach.memory", "coach.brief", "feel.check", "hub.session"]);
let snapshot: { token: string; cursor: number; rows: Map<string, Row> } | null = null;

export async function coachHistory(token: string, signal?: AbortSignal): Promise<Row[] | Response> {
  const previous = snapshot?.token === token ? snapshot : null;
  let since = previous?.cursor ?? 0;
  const rows = new Map(previous?.rows);
  const unavailable = () => fail(502, "sync_unavailable", t("The data on this computer couldn't be read, so Coach can't answer yet."));
  let restarted = false;
  for (;;) {
    if (signal?.aborted) return unavailable();
    const response = await upstream(`/api/v1/me/sync?since=${since}&limit=500&compact=1`, { token });
    if (response.status === 401) { snapshot = null; return notReady(); }
    if (!response.ok) return unavailable();
    const page = (await response.json()) as { items?: (Row & { deleted?: boolean })[]; cursor: number; more: boolean };
    if (!Array.isArray(page.items) || !Number.isSafeInteger(page.cursor) || typeof page.more !== "boolean") return unavailable();
    if (since > 0 && page.cursor === 0 && !page.more && !restarted) {
      // Restore or wipe invalidated the old cursor. A second reset during this turn is unsafe.
      since = 0;
      restarted = true;
      rows.clear();
      continue;
    }
    if (page.cursor < since || (page.more && page.cursor === since)) return unavailable();
    for (const item of page.items) {
      if (!USED.has(item.collection)) continue;
      const key = item.collection + "/" + item.id;
      if (item.deleted) rows.delete(key);
      else rows.set(key, { collection: item.collection, id: item.id, version: item.version, body: item.body });
    }
    since = page.cursor;
    if (!page.more) break;
    // The next upstream call can resolve in the same tick. Yield to Electron between large pages.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  if (snapshot === previous || snapshot?.token !== token || snapshot.cursor <= since) snapshot = { token, cursor: since, rows };
  return trimmedRows(Array.from(rows.values()));
}
