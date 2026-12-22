import { afterEach, expect, it, vi } from "vitest";
import { hubMoveScheduled } from "./hub";

afterEach(() => vi.unstubAllGlobals());

it("finishes a move that failed twice when it's asked for again, instead of copying the workout twice", async () => {
  const planned = { day: "2026-11-23", idInPlan: "7", name: "Tempo" }, to = "2026-11-27";
  const copied = { from: planned.day, to, name: "Tempo", idInPlan: "7", targetBefore: ["8"], newIdInPlan: "9", removed: false };
  const failed = () => Response.json({ error: { code: "coros", message: "COROS didn't answer.", move: copied } }, { status: 502 });
  const answers = [failed, failed, () => Response.json({ error: { code: "unreachable", message: "No connection." } }, { status: 502 }),
    () => Response.json({ move: { ...copied, removed: true } }), () => Response.json({ move: { ...copied, removed: true } })];
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return answers.shift()!(); });

  await expect(hubMoveScheduled(planned, to)).rejects.toThrow("COROS didn't answer.");
  await expect(hubMoveScheduled(planned, to)).rejects.toThrow("No connection.");
  expect((await hubMoveScheduled(planned, to)).data).toBe("9");
  const fresh = { from: planned.day, to, idInPlan: "7", name: "Tempo" };
  expect(sent).toEqual([fresh, { move: copied }, { move: copied }, { move: copied }]);
  // Finished: the same move later is a new one.
  await hubMoveScheduled(planned, to);
  expect(sent.at(-1)).toEqual(fresh);
});
