import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ hubRequest: vi.fn(async () => ({ importId: "1" })), timezoneQuarters: vi.fn((_date?: Date) => 4) }));
vi.mock("@/data/hubRequest", () => ({ hubRequest: mocks.hubRequest, timezoneQuarters: mocks.timezoneQuarters }));
vi.mock("@/data/training", () => ({ loadCalendar: vi.fn() }));

import { logActivity } from "./activityLog";

describe("logging an activity", () => {
  it("sends the timezone offset at the activity's start, not when it is logged", async () => {
    const start = "2026-07-15T05:40:00.000Z";
    await logActivity({ sport: "run", startTimeIso: start, durationSec: 1800, distanceM: 5000 });
    expect(mocks.timezoneQuarters).toHaveBeenCalledWith(new Date(start));
    expect(mocks.hubRequest).toHaveBeenCalledWith("activities", {
      method: "POST", body: expect.objectContaining({ startTimeIso: start, timezone: 4 }),
    });
  });
});
