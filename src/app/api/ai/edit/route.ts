// Coach's note on a workout card the athlete changed before adding it (Restructure canvas CKD18Note), written by the
// athlete's own AI (./server/ai/writer.ts). Nothing is saved here: the page keeps the note on the card. 503
// `not_set_up` until there is an AI to ask.
import type { NextRequest } from "next/server";
import { cleanEditNote, editInstructions, editPrompt, readEditFacts } from "@/lib/ai/editNote";
import { languageTag } from "@/lib/ai/workoutNote";
import { fail, json, notReady } from "@/server/local/http";
import { callerOf } from "@/server/ai/caller";
import { AIError, aiWriter } from "@/server/ai/writer";
import { askAllowed } from "@/server/coach/access";
import { t } from "@/lib/i18n";

const MAX_BODY = 16_384;

/** `{ language, sport, question, coachNote, coach: { day, workout }, yours: { day, workout }, around }` → `{ note }`. */
export async function POST(request: NextRequest): Promise<Response> {
  const caller = await callerOf(request);
  if (caller === "forbidden") return fail(403, "forbidden", t("That request didn't come from this app."));
  if (!caller) return notReady();
  const raw = await request.text();
  if (raw.length > MAX_BODY) return fail(413, "too_large", t("That's too much to send."));
  let asked: unknown = null;
  try { asked = JSON.parse(raw); } catch {}
  const facts = readEditFacts(asked);
  const language = languageTag((asked as { language?: unknown } | null)?.language);
  if (!facts || !language) return fail(400, "invalid", t("There is no change to look at."));
  const writer = await aiWriter();
  if (!writer) return fail(503, "not_set_up", t("Coach’s notes need an AI. Pick one in Coach settings."));
  if (!(await askAllowed("edit:" + caller.limitKey))) return fail(429, "slow_down", t("Give it a moment."));
  try {
    const note = cleanEditNote((await writer.write({ instructions: editInstructions(language), prompt: editPrompt(facts), maxTokens: 160 })).text);
    return note ? json({ note }) : fail(502, "empty", t("The AI sent an empty answer."));
  } catch (error) {
    const known = error instanceof AIError ? error : new AIError("unreachable", t("The AI couldn't be reached."));
    return fail(known.code === "rate_limited" ? 429 : 502, known.code, known.message);
  }
}
