import { describe, expect, it } from "vitest";
import { healthChanges, healthStatusChange, type HealthStore } from "./corosHealth";
import { refSeconds } from "../watch/engine/native";
import type { ParsedHealth } from "./corosHealthParse";

type Body = Record<string, unknown>;

function memory(): HealthStore & { items: Map<string, Body> } {
  const items = new Map<string, Body>();
  return {
    items,
    get: (collection, id) => items.get(`${collection}/${id}`),
    known: (collection, id) => items.has(`${collection}/${id}`),
    write: (changes) => { for (const c of changes) if (c.body) items.set(`${c.collection}/${c.id}`, c.body as Body); },
  };
}
const parsed = (day: Body): ParsedHealth => ({ nights: {}, days: { "2026-11-27": day } as unknown as ParsedHealth["days"], status: {}, unread: [], refused: false });

describe("what a health run writes", () => {
  it("keeps the figures an earlier run read when a later run comes back without them", () => {
    const store = memory();
    const first = healthChanges(parsed({ steps: 9000, restingHR: 48, hrv: 61 }), store, {});
    store.write(first.changes);
    // The resting heart rate tool failed this run; steps moved on.
    const second = healthChanges(parsed({ steps: 9400, hrv: 61 }), store, first.mine);
    expect(second.changes).toEqual([{ collection: "health.day", id: "2026-11-27", body: { steps: 9400, restingHR: 48, hrv: 61 } }]);
    store.write(second.changes);
    // And it's still this service's item: the next full run updates it.
    const third = healthChanges(parsed({ steps: 9400, restingHR: 47, hrv: 61 }), store, second.mine);
    expect(third.changes[0].body).toEqual({ steps: 9400, restingHR: 47, hrv: 61 });
    expect(healthChanges(parsed({ steps: 9400, hrv: 61 }), store, second.mine).changes).toEqual([]);
  });
});

describe("COROS's recovery and HRV status", () => {
  const NOW = new Date(2026, 10, 27, 9, 0);
  const hrv = (day: number, average: number) => ({ day: { year: 2026, month: 11, day }, average, rangeLow: 56, rangeHigh: 72 });

  it("dates a new recovery as it's read and keeps what a run didn't read", () => {
    const first = healthStatusChange({ recovery: { percent: 82 }, hrv: hrv(27, 61) }, undefined, NOW);
    expect(first).toEqual({ collection: "health.status", id: "me", body: { recovery: { percent: 82, at: refSeconds(NOW) }, hrv: hrv(27, 61) } });
    // No recovery this run: the last one stays, and readiness lets it go after 12 hours.
    expect(healthStatusChange({}, first!.body as unknown as Body, NOW)).toBeUndefined();
  });

  it("never puts an older night's HRV status over a newer one", () => {
    const kept = { hrv: hrv(27, 61) } as unknown as Body;
    expect(healthStatusChange({ hrv: hrv(26, 58) }, kept, NOW)).toBeUndefined();
    expect(healthStatusChange({ hrv: hrv(27, 63) }, kept, NOW)?.body.hrv?.average).toBe(63);
  });
});
