import { afterEach, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

async function start(push: (changes: { id: string; deleted?: boolean; body?: { note?: string } }[]) => Promise<Response>) {
  vi.stubGlobal("window", { addEventListener() {}, setInterval() {} });
  vi.stubGlobal("document", { addEventListener() {} });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("session")) return Response.json({ viewer: { id: "local" } });
    if (url.endsWith("status")) return Response.json({ cursor: 0, items: 0 });
    if (init.method === "POST") return push(JSON.parse(String(init.body)).changes);
    throw new Error("Unexpected call " + url);
  });
  const sync = await import("./engine");
  await sync.syncView();
  return sync;
}

it("sends a tombstone even if a just-created journal is deleted while its POST is in flight", async () => {
  const calls: unknown[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const sync = await start(async (changes) => {
    calls.push(...changes);
    await gate;
    return Response.json({ results: [{ collection: "activity.journal", id: "a", version: calls.length, changed: true }] });
  });
  sync.put("activity.journal", "a", { note: "Undo this" });
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  sync.remove("activity.journal", "a");
  expect(sync.peekItems("activity.journal")).toEqual([]);
  release();
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]).toMatchObject({ id: "a", deleted: true, base: 1 });
  expect(sync.peekItems("activity.journal")).toEqual([]);
  expect(sync.syncDebug().state.unsent).toEqual({});
});

it("keeps rejected edits recoverable while other changes in the same pass reach the store", async () => {
  const saved: string[] = [];
  const sync = await start(async (changes) => {
    if (changes.some((c) => c.id === "bad")) return Response.json({ error: { code: "INVALID_SYNC" } }, { status: 400 });
    saved.push(...changes.map((c) => c.id));
    return Response.json({ results: changes.map((c) => ({ collection: "activity.journal", id: c.id, version: 1, changed: true })) });
  });
  sync.put("activity.journal", "large", { note: "界".repeat(90_000) });
  sync.put("activity.journal", "bad", { note: "Rejected" });
  sync.put("activity.journal", "good", { note: "Keep" });
  await vi.waitFor(() => expect(saved).toEqual(["good"]));
  expect(Object.keys(sync.syncDebug().state.unsent).sort()).toEqual(["activity.journal/bad", "activity.journal/large"]);
  expect(sync.syncDebug().status.error).toBeTruthy();
});

it("invalidates only changed collections for local edits, mixed pulls and tombstones, then all on restore", async () => {
  const sync = await start(async () => Response.json({ results: [] }));
  const coach = () => sync.syncRevision(["coach.message", "coach.conversation"]);
  const strength = () => sync.syncRevision(["gym.workout", "activity.detail"]);
  const before = sync.syncRevision();
  const message = { collection: "coach.message", id: "a", version: 1, body: { n: 1 } };
  const workout = { collection: "gym.workout", id: "b", version: 2, body: { name: "Lift" } };
  let cursor = 1;
  let items: import("./state").ServerItem[] = [message];
  vi.stubGlobal("fetch", async (url: string) => url.endsWith("status")
    ? Response.json({ cursor, items: items.length })
    : Response.json({ cursor, items, more: false }));
  await sync.syncNow();
  const afterMessage = coach();
  expect(afterMessage).toBeGreaterThan(before);
  expect(strength()).toBe(before);
  cursor = 2;
  items = [message, workout];
  await sync.syncNow();
  expect(coach()).toBe(afterMessage);
  expect(strength()).toBeGreaterThan(afterMessage);
  cursor = 3;
  items = [{ collection: "coach.message", id: "a", version: 3, deleted: true }];
  await sync.syncNow();
  expect(coach()).toBeGreaterThan(strength());
  const last = sync.syncRevision();
  cursor = 0;
  items = [];
  await sync.syncNow();
  expect(strength()).toBeGreaterThan(last);
  expect(coach()).toBe(strength());
  const restored = coach();
  sync.put("activity.journal", "a", { note: "Today" });
  expect(sync.syncRevision()).toBeGreaterThan(restored);
  expect(coach()).toBe(restored);
  expect(strength()).toBe(restored);
  // A tombstone for something here ("b" went with the restore; removing what isn't here changes nothing).
  sync.put("gym.workout", "c", { id: "c", start: 0, name: "Lift" });
  const lifted = strength();
  sync.remove("gym.workout", "c");
  expect(strength()).toBeGreaterThan(lifted);
  expect(coach()).toBe(restored);
  await sync.syncNow();
});

it("keeps pulling pages while the server says more, even past the status cursor", async () => {
  const sync = await start(async () => Response.json({ results: [] }));
  const first = { collection: "coach.message", id: "a", version: 1, body: { n: 1 } };
  const second = { collection: "coach.message", id: "b", version: 2, body: { n: 2 } };
  const pages: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    pages.push(url);
    if (url.endsWith("status")) return Response.json({ cursor: 1, items: 2 });
    if (url.includes("since=0")) return Response.json({ cursor: 1, items: [first], more: true });
    return Response.json({ cursor: 2, items: [second], more: false });
  });
  await sync.syncNow();
  expect(sync.peekItems("coach.message").map((i) => i.id)).toEqual(["a", "b"]);
  expect(pages.filter((u) => u.includes("/api/sync?since="))).toEqual(["/api/sync?since=0&limit=500", "/api/sync?since=1&limit=500"]);
});

it("doesn't reload or send when a save puts back exactly what is already here, in any key order", async () => {
  const posts: unknown[] = [];
  const sync = await start(async (changes) => { posts.push(...changes); return Response.json({ results: [] }); });
  const item = { collection: "training.snapshot", id: "2026-12-13", version: 1, body: { predictions: [{ meters: 5000, name: "5K", seconds: 1200 }], vo2max: 55 } };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { posts.push(init.body); return Response.json({ results: [] }); }
    return url.endsWith("status") ? Response.json({ cursor: 1, items: 1 }) : Response.json({ cursor: 1, items: [item], more: false });
  });
  await sync.syncNow();
  const before = sync.syncRevision();
  // As a loader builds it: other key order, same values.
  sync.put("training.snapshot", "2026-12-13", { vo2max: 55, predictions: [{ name: "5K", meters: 5000, seconds: 1200 }] });
  expect(sync.syncRevision()).toBe(before);
  expect(sync.syncDebug().state.unsent).toEqual({});
  sync.put("training.snapshot", "2026-12-13", { vo2max: 56, predictions: [{ name: "5K", meters: 5000, seconds: 1200 }] });
  expect(sync.syncRevision()).toBeGreaterThan(before);
  await sync.syncNow();
  expect(posts).toHaveLength(1);
});

it("shows a trimmed activity trimmed everywhere, keeps the recording, and gives it back when the trim goes", async () => {
  const sync = await start(async (changes) => Response.json({ results: changes.map((c) => ({ collection: "activity.trim", id: c.id, version: 1, changed: true })) }));
  const activity = { id: "R", name: "Run", sport: "run" as const, start: 800_000_000, distanceMeters: 1000, durationSeconds: 100 };
  const detail = { streams: { axis: "distance" as const, x: [0, 500, 1000], hr: [120, 140, 160] } };
  sync.put("activity", "R", activity);
  sync.put("activity.detail", "R", detail);
  const seen = sync.syncRevision(["activity"]);
  sync.put("activity.trim", "R", { axis: "distance", from: 0, to: 0.5 });
  expect(sync.syncRevision(["activity"])).toBeGreaterThan(seen);
  const view = (await sync.syncView())!;
  expect(view.get("activity", "R")).toMatchObject({ distanceMeters: 500, durationSeconds: 50 });
  // Under a minute once trimmed: still listed, so the trim can be taken off again.
  expect(view.all("activity")).toMatchObject([{ id: "R", body: { distanceMeters: 500 } }]);
  expect(view.get("activity.detail", "R")!.streams!.x).toEqual([0, 500]);
  expect(sync.recordedActivity("R")).toEqual({ activity, detail, trim: { axis: "distance", from: 0, to: 0.5 } });
  sync.remove("activity.trim", "R");
  expect((await sync.syncView())!.get("activity", "R")).toEqual(activity);
});

it("updates summary readers when a recorded timer arrives or disappears", async () => {
  const sync = await start(async () => Response.json({ results: [] }));
  let cursor = 2;
  let items: import("./state").ServerItem[] = [
    { collection: "activity", id: "R", version: 1, body: { name: "Run", sport: "run", id: "R", start: 800_000_000, durationSeconds: 760 } },
    { collection: "activity.detail", id: "R", version: 2, body: { streams: {
      axis: "distance", x: [0, 1000, 2000], timerS: [0, 400, 700], elapsedS: [0, 460, 760],
    } } },
  ];
  vi.stubGlobal("fetch", async (url: string) => url.endsWith("status")
    ? Response.json({ cursor, items: items.length })
    : Response.json({ cursor, items, more: false }));
  await sync.syncNow();
  expect(sync.peekItems("activity")[0].body.durationSeconds).toBe(700);
  expect(sync.recordedActivity("R")?.activity.durationSeconds).toBe(700);
  const previous = sync.syncRevision(["activity"]);
  cursor = 3;
  items = [{ collection: "activity.detail", id: "R", version: 3, deleted: true }];
  await sync.syncNow();
  expect(sync.syncRevision(["activity"])).toBeGreaterThan(previous);
  expect(sync.peekItems("activity")[0].body.durationSeconds).toBe(760);
});
