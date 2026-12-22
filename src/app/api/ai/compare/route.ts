// Coach's take on Compare: two to four workouts from the store on this computer, put to the athlete's own AI
// (./server/ai/writer.ts). Nothing is saved here; the page keeps the take. Until an AI is picked it answers 503
// `not_set_up` and nothing is asked.
import type { NextRequest } from "next/server";
import { trimmedRows } from "@/data/sync/activityTrim";
import type { ActivityDetailBody, NativeActivity } from "@/data/sync/native";
import { compareFacts, compareInstructions, parseCompareNote } from "@/lib/ai/compareNote";
import { languageTag } from "@/lib/ai/workoutNote";
import { fail, json, notReady, upstream } from "@/server/local/http";
import { callerOf } from "@/server/ai/caller";
import { AIError, aiWriter } from "@/server/ai/writer";
import { askAllowed } from "@/server/coach/access";
import { t } from "@/lib/i18n";

const MAX_BODY = 4096;
const ID = /^[A-Za-z0-9._:-]{1,100}$/;

interface Item { collection: string; id: string; deleted?: boolean; body?: unknown }

/** `{ ids: [2 to 4 activity ids, the opened one first], language, imperial?, utcOffsetMinutes? }` → `{ note: { headline, text } }`. */
export async function POST(request: NextRequest): Promise<Response> {
  const caller = await callerOf(request);
  if (caller === "forbidden") return fail(403, "forbidden", t("That request didn't come from this app."));
  if (!caller) return notReady();
  const raw = await request.text();
  if (raw.length > MAX_BODY) return fail(413, "too_large", t("That's too much to send."));
  let asked: Record<string, unknown> | null = null;
  try { const parsed: unknown = JSON.parse(raw); if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) asked = parsed as Record<string, unknown>; } catch { /* invalid */ }
  const language = languageTag(asked?.language);
  const ids = Array.isArray(asked?.ids) ? [...new Set(asked.ids.filter((id): id is string => typeof id === "string" && ID.test(id)))] : [];
  if (!language || ids.length < 2 || ids.length > 4) return fail(400, "invalid", t("Name two to four workouts and a language."));

  const writer = await aiWriter();
  if (!writer) return fail(503, "not_set_up", t("Coach's take needs an AI. Pick one in Coach settings."));

  const keys = ids.flatMap((id) => [`activity/${id}`, `activity.detail/${id}`, `activity.trim/${id}`]);
  const response = await upstream(`/api/v1/me/sync/items?${keys.map((key) => `key=${encodeURIComponent(key)}`).join("&")}`, { token: caller.token });
  if (response.status === 401) return notReady();
  if (!response.ok) return fail(502, "sync_unavailable", t("The data on this computer couldn't be read."));
  const read = trimmedRows(((await response.json()) as { items?: Item[] }).items?.filter((item) => !item.deleted && item.body) ?? []);
  const items = ids.map((id) => ({
    activity: read.find((x) => x.collection === "activity" && x.id === id)?.body as NativeActivity | undefined,
    detail: read.find((x) => x.collection === "activity.detail" && x.id === id)?.body as ActivityDetailBody | undefined,
  }));
  if (items.some((x) => !x.activity)) return fail(404, "not_synced", t("That workout isn't on this computer yet."));

  if (!(await askAllowed("note:" + caller.limitKey))) return fail(429, "slow_down", t("That's a lot of summaries in a minute. Give it a moment."));
  const offset = typeof asked?.utcOffsetMinutes === "number" && Math.abs(asked.utcOffsetMinutes) <= 840 ? Math.round(asked.utcOffsetMinutes) : 0;
  const facts = compareFacts(items as { activity: NativeActivity; detail?: ActivityDetailBody }[], { imperial: asked?.imperial === true, utcOffsetMinutes: offset });
  try {
    const answer = await writer.write({ instructions: compareInstructions(language, ids.length), prompt: "Answer with only the headline and the take.\n\nFacts:\n" + facts });
    const note = parseCompareNote(answer.text);
    if (!note) throw new AIError("empty", t("The AI sent an empty answer."));
    return json({ note });
  } catch (error) {
    const known = error instanceof AIError ? error : new AIError("unreachable", t("The AI couldn't be reached."));
    return fail(known.code === "rate_limited" ? 429 : 502, known.code, known.message);
  }
}
