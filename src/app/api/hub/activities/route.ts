// Logging an activity after the fact: a one-lap TCX file built here and uploaded to the COROS account. And renaming
// a recorded one: on the COROS account first, then on the copy this computer keeps.
import { isCorosActivityId, MAX_ACTIVITY_NAME, MAX_ACTIVITY_NOTE, rename, saveFeeling } from "@/server/hub/activities";
import { HubInvalid } from "@/server/hub/errors";
import { hub, hubRoute, readBody, withSession } from "@/server/hub/http";
import { plainText, whole } from "@/server/hub/validate";
import { readAccount, upstream } from "@/server/local/http";
import { timezoneQuarters, uploadActivityFile } from "@/server/hub/upload";
import { buildManualTcx, cleanManualActivity } from "@/lib/tcx";

/**
 * `{ sport: "run" | "bike" | "other", startTimeIso, durationSec, distanceM, calories?, avgHr?, timezone }`.
 * Answers `{ importId }`. COROS reads the file afterwards, so the activity shows up a little later.
 */
export const POST = hubRoute({ write: true }, async (request) => {
  const body = await readBody(request);
  const activity = cleanManualActivity(body);
  if (typeof activity === "string") throw new HubInvalid(activity);
  const timezone = timezoneQuarters(body.timezone);
  const bytes = new TextEncoder().encode(buildManualTcx(activity));
  return withSession((session) => uploadActivityFile(session, { name: `clink-manual-${Date.now()}.tcx`, bytes }, { timezone }));
});

/** The activity on this computer with its new name. False when it isn't here or the store didn't take it. Never throws. */
async function keepName(id: string, name: string): Promise<boolean> {
  try {
    const account = await readAccount();
    if (!account) return false;
    const read = await upstream(`/api/v1/me/sync/items?key=${encodeURIComponent(`activity/${id}`)}`, { token: account.token });
    if (!read.ok) return false;
    const items = ((await read.json()) as { items?: { collection?: unknown; id?: unknown; deleted?: unknown; body?: unknown }[] }).items;
    const body = items?.find((i) => i.collection === "activity" && i.id === id && i.deleted !== true)?.body;
    if (typeof body !== "object" || body === null) return false;
    const saved = await upstream("/api/v1/me/sync", { method: "POST", token: account.token, body: JSON.stringify({ changes: [{ collection: "activity", id, body: { ...body, name } }] }) });
    return saved.ok;
  } catch {
    return false;
  }
}

/**
 * Changes a recorded activity on the COROS account, the id COROS's own.
 * - `{ id, name }` renames it. Answers `{ name, kept }`; `kept` is whether the copy on this computer has the name too
 *   (otherwise it arrives when the activity next syncs from COROS).
 * - `{ id, felt, note }` saves how it felt (0 none, 1 very light … 5 max effort) and the note. Answers `{ ok }`. The
 *   copy on this computer is the screen's to keep (`activity.journal`).
 */
export const PUT = hubRoute({ write: true }, async (request) => {
  const body = await readBody(request);
  if (typeof body.id !== "string" || !isCorosActivityId(body.id)) throw new HubInvalid("The activity isn't valid.");
  const id = body.id;
  if (body.name === undefined) {
    const felt = whole(body.felt ?? 0, "How it felt", 0, 5);
    const note = plainText(typeof body.note === "string" ? body.note.trim() : body.note ?? "", "The note", MAX_ACTIVITY_NOTE);
    await withSession((session) => saveFeeling(hub, session, id, felt, note));
    return { ok: true };
  }
  const name = plainText(typeof body.name === "string" ? body.name.trim() : body.name, "The name", MAX_ACTIVITY_NAME, false);
  await withSession((session) => rename(hub, session, id, name));
  return { name, kept: await keepName(id, name) };
});
