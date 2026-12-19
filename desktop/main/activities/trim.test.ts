import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LocalStore } from "../localStore";
import { ActivityTrim } from "./trim";
import type { ActivityDetailBody, NativeActivity } from "@/data/sync/native";

const START = 800_000_000;

function run(): { activity: NativeActivity; detail: ActivityDetailBody } {
  const x = Array.from({ length: 11 }, (_, i) => i * 100);
  return {
    activity: {
      id: "R", name: "Evening run", sport: "run", sportCode: 100, start: START,
      distanceMeters: 1000, durationSeconds: 300, averageHR: 145, maxHR: 170, elevationGain: 20, calories: 300, trainingLoad: 60,
    },
    detail: {
      streams: {
        axis: "distance", x, speedMps: x.map(() => 1000 / 300),
        hr: x.map((_, i) => 120 + i * 5), elevationM: x.map((_, i) => 100 + i),
      },
      route: x.map((_, i) => [i * 0.001, 0] as [number, number]),
      laps: [
        { n: 1, distanceM: 500, durationS: 150, avgHr: 140 },
        { n: 2, distanceM: 500, durationS: 150, avgHr: 150 },
      ],
      zones: [
        { zone: 1, fromBpm: null, toBpm: 139, seconds: 60 },
        { zone: 2, fromBpm: 140, toBpm: 154, seconds: 90 },
        { zone: 3, fromBpm: 155, toBpm: null, seconds: 150 },
      ],
    },
  };
}

function setup(seed: "run" | "bare" | "strength" = "run") {
  const folder = mkdtempSync(path.join(tmpdir(), "clink-trim-"));
  const store = new LocalStore(path.join(folder, "clink.db"));
  if (seed === "run") {
    const { activity, detail } = run();
    store.write([{ collection: "activity", id: "R", body: activity }, { collection: "activity.detail", id: "R", body: detail }]);
  } else if (seed === "bare") {
    store.write([{ collection: "activity", id: "R", body: { id: "R", name: "Run", sport: "run", start: START, durationSeconds: 300, distanceMeters: 1000 } }]);
  } else {
    store.write([
      { collection: "activity", id: "S", body: { id: "S", name: "Lift", sport: "strength", start: START, durationSeconds: 600 } },
      { collection: "activity.detail", id: "S", body: { streams: { axis: "time", x: [0, 300, 600], hr: [110, 120, 115] } } },
    ]);
  }
  const service = new ActivityTrim({ store: () => store, folder: path.join(folder, "activity-trims") });
  const call = async (method: string, rest: string, body?: unknown) => {
    const response = await service.answer(new Request(`clink://app/api/desktop/activity-trim${rest}`, {
      method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}),
    }));
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { folder, store, service, call };
}

describe("activity trim service", () => {
  it("reports what can be trimmed without changing anything", async () => {
    const s = setup();
    const status = await s.call("GET", "?id=R");
    expect(status).toEqual({ status: 200, body: { found: true, trimmable: true, trimmed: false, hasOriginal: false, axis: "distance" } });
    const data = await s.call("GET", "/data?id=R");
    expect(data.status).toBe(200);
    expect(data.body).toMatchObject({ found: true, trimmable: true, trimmed: false, hasOriginal: false, axis: "distance" });
    expect(data.body.activity).toEqual(s.store.get("activity", "R"));
    expect(data.body.detail).toEqual(s.store.get("activity.detail", "R"));
    expect(data.body.trim).toBeUndefined();
    expect(existsSync(path.join(s.folder, "activity-trims", "R.json"))).toBe(false);
  });

  it("applies a trim to the stored bodies and keeps the original in a file", async () => {
    const s = setup();
    const original = { activity: s.store.get("activity", "R"), detail: s.store.get("activity.detail", "R") };
    const result = await s.call("POST", "/apply", { id: "R", trim: { from: 0, to: 0.5 } });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ found: true, trimmable: true, trimmed: true, hasOriginal: true, axis: "distance", trim: { from: 0, to: 0.5 } });
    expect(s.store.get("activity", "R")).toMatchObject({ id: "R", distanceMeters: 500, durationSeconds: 150, averageHR: 133, maxHR: 145 });
    const detail = s.store.get("activity.detail", "R") as unknown as ActivityDetailBody;
    expect(detail.streams?.x.at(-1)).toBeCloseTo(500, 3);
    expect(detail.laps).toHaveLength(1);
    expect(detail.route?.length).toBe(6);
    const backup = JSON.parse((await import("node:fs")).readFileSync(path.join(s.folder, "activity-trims", "R.json"), "utf8"));
    expect(backup).toMatchObject({ version: 1, trim: { from: 0, to: 0.5 } });
    expect(backup.activity).toEqual(original.activity);
    expect(backup.detail).toEqual(original.detail);
    expect((await s.call("GET", "?id=R")).body).toMatchObject({ trimmable: true, trimmed: true, hasOriginal: true });
  });

  it("keeps the true original for a second trim and returns it for the dialog", async () => {
    const s = setup();
    const original = { activity: s.store.get("activity", "R"), detail: s.store.get("activity.detail", "R") };
    await s.call("POST", "/apply", { id: "R", trim: { from: 0, to: 0.5 } });
    const data = await s.call("GET", "/data?id=R");
    // Reopening the dialog starts from the original, with the last trim filled in.
    expect(data.body).toMatchObject({ trimmed: true, hasOriginal: true, trim: { from: 0, to: 0.5 } });
    expect(data.body.activity).toEqual(original.activity);
    expect(data.body.detail).toEqual(original.detail);
    // A second trim applies to the original, not to the earlier trimmed copy.
    const again = await s.call("POST", "/apply", { id: "R", trim: { from: 0.25, to: 0.75, cut: { from: 0.4, to: 0.6 } } });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ trimmed: true, hasOriginal: true, trim: { from: 0.25, to: 0.75, cut: { from: 0.4, to: 0.6 } } });
    const detail = s.store.get("activity.detail", "R") as unknown as ActivityDetailBody;
    expect((s.store.get("activity", "R") as { distanceMeters: number }).distanceMeters).toBe(300);
    expect(detail.streams?.x.at(-1)).toBeCloseTo(300, 3);
  });

  it("restores the original bodies and removes the saved copy", async () => {
    const s = setup();
    const original = { activity: s.store.get("activity", "R"), detail: s.store.get("activity.detail", "R") };
    await s.call("POST", "/apply", { id: "R", trim: { from: 0, to: 0.5 } });
    const restored = await s.call("POST", "/restore", { id: "R" });
    expect(restored).toEqual({ status: 200, body: { found: true, trimmable: true, trimmed: false, hasOriginal: false, axis: "distance" } });
    expect(s.store.get("activity", "R")).toEqual(original.activity);
    expect(s.store.get("activity.detail", "R")).toEqual(original.detail);
    expect(existsSync(path.join(s.folder, "activity-trims", "R.json"))).toBe(false);
    // Restoring again is harmless.
    const twice = await s.call("POST", "/restore", { id: "R" });
    expect(twice.status).toBe(200);
    expect(twice.body).toMatchObject({ trimmed: false, hasOriginal: false });
    // The activity can be trimmed again afterwards.
    const again = await s.call("POST", "/apply", { id: "R", trim: { from: 0, to: 0.5 } });
    expect(again.status).toBe(200);
    expect((s.store.get("activity", "R") as { distanceMeters: number }).distanceMeters).toBe(500);
  });

  it("accepts the same trim twice without losing the original", async () => {
    const s = setup();
    await s.call("POST", "/apply", { id: "R", trim: { from: 0, to: 0.5 } });
    const same = await s.call("POST", "/apply", { id: "R", trim: { from: 0, to: 0.5 } });
    expect(same.status).toBe(200);
    expect(same.body).toMatchObject({ trimmed: true, hasOriginal: true });
    expect((s.store.get("activity", "R") as { distanceMeters: number }).distanceMeters).toBe(500);
  });

  it("refuses empty, no-op and unsupported trims without writing a backup", async () => {
    const s = setup();
    const before = s.store.cursor;
    const noop = await s.call("POST", "/apply", { id: "R", trim: { from: 0, to: 1 } });
    expect(noop.status).toBe(422);
    expect((noop.body.error as { message: string }).message).toMatch(/trim/i);
    const empty = await s.call("POST", "/apply", { id: "R", trim: { from: 0, to: 1, cut: { from: 0, to: 1 } } });
    expect(empty.status).toBe(422);
    const bad = await s.call("POST", "/apply", { id: "R", trim: { from: 0.6, to: 0.4 } });
    expect(bad.status).toBe(422);
    const junk = await s.call("POST", "/apply", { id: "R", trim: null });
    expect(junk.status).toBe(422);
    expect(s.store.cursor).toBe(before);
    expect(existsSync(path.join(s.folder, "activity-trims", "R.json"))).toBe(false);

    const unknown = await s.call("POST", "/apply", { id: "missing", trim: { from: 0, to: 0.5 } });
    expect(unknown.status).toBe(404);
    expect((await s.call("GET", "?id=missing")).body).toEqual({ found: false, trimmable: false, trimmed: false, hasOriginal: false });
    expect((await s.call("GET", "/data?id=missing")).status).toBe(404);
  });

  it("has nothing to trim without a recording or for strength workouts", async () => {
    const bare = setup("bare");
    expect((await bare.call("GET", "?id=R")).body).toMatchObject({ found: true, trimmable: false });
    expect((await bare.call("GET", "/data?id=R")).status).toBe(422);
    expect((await bare.call("POST", "/apply", { id: "R", trim: { from: 0, to: 0.5 } })).status).toBe(422);
    const strength = setup("strength");
    expect((await strength.call("GET", "?id=S")).body).toMatchObject({ found: true, trimmable: false });
    expect((await strength.call("POST", "/apply", { id: "S", trim: { from: 0, to: 0.5 } })).status).toBe(422);
  });

  it("answers malformed requests with a method or problem status", async () => {
    const s = setup();
    const wrongMethod = await s.call("GET", "/apply");
    expect(wrongMethod.status).toBe(405);
    const missingId = await s.call("POST", "/apply", { trim: { from: 0, to: 0.5 } });
    expect(missingId.status).toBe(404);
    const badJson = await s.service.answer(new Request("clink://app/api/desktop/activity-trim/apply", { method: "POST", body: "{" }));
    expect(badJson.status).toBe(404);
  });
});
