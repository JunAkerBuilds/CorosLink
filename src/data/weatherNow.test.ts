import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activities: [] as { id: string; start: string }[],
  details: new Map<string, { route?: number[][] }>(),
  fetch: vi.fn(),
}));
vi.mock("@/data/activities", () => ({ listActivities: async () => ({ data: mocks.activities, origin: "synced" }) }));
vi.mock("@/data/sync", () => ({
  syncView: async () => ({ get: (collection: string, id: string) => (collection === "activity.detail" ? mocks.details.get(id) : undefined) }),
}));

import { loadWeatherNow } from "./weatherNow";

const weather = (temp: number) => Response.json({
  current: { temperature_2m: temp, weather_code: 3, is_day: 0 },
  daily: { temperature_2m_max: [temp + 2], temperature_2m_min: [temp - 2] },
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); mocks.fetch.mockReset(); });

describe("dashboard weather now", () => {
  it("doesn't reuse cached weather from another place when the new place can't be reached", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-20T12:00:00.000Z"));
    const saved = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
        removeItem: (key: string) => saved.delete(key),
      },
    });
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.activities.push({ id: "a", start: "2026-11-20T08:00:00.000Z" });
    mocks.details.set("a", { route: [[10, 20]] });
    mocks.fetch.mockResolvedValueOnce(weather(8.4));
    expect((await loadWeatherNow())?.tempC).toBe(8.4);

    // A failure later at the same place may keep showing its cached answer.
    vi.setSystemTime(new Date("2026-11-20T12:21:00.000Z"));
    mocks.fetch.mockRejectedValueOnce(new Error("offline"));
    expect((await loadWeatherNow())?.tempC).toBe(8.4);

    // A newer activity at another place must not inherit weather from the old place.
    mocks.activities.push({ id: "b", start: "2026-11-20T10:00:00.000Z" });
    mocks.details.set("b", { route: [[30, 40]] });
    mocks.fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await loadWeatherNow()).toBeNull();
  });
});
