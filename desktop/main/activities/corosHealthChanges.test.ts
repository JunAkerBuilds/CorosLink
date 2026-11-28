import { describe, expect, it } from "vitest";
import { healthChanges, type HealthStore } from "./corosHealth";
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
const parsed = (day: Body): ParsedHealth => ({ nights: {}, days: { "2026-11-27": day } as unknown as ParsedHealth["days"], unread: [], refused: false });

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
