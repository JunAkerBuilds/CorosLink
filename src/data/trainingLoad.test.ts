import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ hubSession: vi.fn(), syncView: vi.fn() }));
vi.mock("@/data/hub", async (orig) => ({ ...(await orig<typeof import("./hub")>()), hubSession: mocks.hubSession }));
vi.mock("@/data/sync", async (orig) => ({ ...(await orig<typeof import("./sync")>()), syncView: mocks.syncView }));

import { loadCalendar } from "./training";

beforeEach(() => { mocks.hubSession.mockReset(); mocks.syncView.mockReset(); });

describe("loading the calendar", () => {
  it("throws a Hub failure instead of falling back to the sample or synced calendar", async () => {
    mocks.hubSession.mockRejectedValue(new Error("COROS couldn't be reached."));
    mocks.syncView.mockResolvedValue(null);
    await expect(loadCalendar()).rejects.toThrow("COROS couldn't be reached.");
  });

  it("still shows the sample calendar when signed out with no synced store", async () => {
    mocks.hubSession.mockResolvedValue({ state: "signedOut" });
    mocks.syncView.mockResolvedValue(null);
    await expect(loadCalendar()).resolves.toMatchObject({ origin: "sample" });
  });
});
