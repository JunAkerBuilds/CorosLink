import { describe, expect, it, vi } from "vitest";

const page = {
  items: [
    { collection: "activity", id: "W1", version: 1, body: { sport: "strength" } },
    { collection: "strength.correction", id: "W1", version: 2, body: { sets: [], count: 0 } },
    { collection: "gym.meta", id: "me", version: 3, body: { customExercises: [] } },
    { collection: "health.status", id: "me", version: 3, body: { recovery: { percent: 40, at: 0 } } },
    { collection: "body.illness", id: "me", version: 3, body: { spells: [{ start: 0 }] } },
    { collection: "coach.message", id: "m", version: 4, body: { text: "hi" } },
  ],
  cursor: 4, more: false,
};
vi.mock("@/server/local/http", () => ({
  upstream: vi.fn(async () => new Response(JSON.stringify(page), { status: 200 })),
  fail: vi.fn(), notReady: vi.fn(),
}));

describe("coachHistory", () => {
  it("keeps the athlete's set corrections and own exercises, which Coach's gym log is made with", async () => {
    const { coachHistory } = await import("./history");
    const rows = await coachHistory("token");
    expect(Array.isArray(rows) && rows.map((r) => r.collection)).toEqual(["activity", "strength.correction", "gym.meta", "health.status", "body.illness"]);
  });

  it("carries COROS's recovery and Illness mode, which Coach's readiness is worked out with", async () => {
    const { coachHistory } = await import("./history");
    const { athleteItems } = await import("@/lib/coach/items");
    const rows = await coachHistory("token");
    if (!Array.isArray(rows)) throw new Error("no rows");
    const items = athleteItems(rows, new Date(2026, 10, 20, 12));
    expect(items.healthStatus?.recovery?.percent).toBe(40);
    expect(items.illness?.spells).toHaveLength(1);
  });
});
