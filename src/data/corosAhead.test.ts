import { beforeEach, describe, expect, it, vi } from "vitest";

const hub = vi.hoisted(() => ({ session: vi.fn(), calendar: vi.fn() }));
vi.mock("@/data/hub", async (real) => ({
  ...(await real<typeof import("@/data/hub")>()),
  hubSession: hub.session,
  hubCalendar: hub.calendar,
}));

const { loadCorosAhead } = await import("@/data/training");

const day = (workouts: { idInPlan: string; name: string; meters: number }[]) => ({
  day: "2026-11-30",
  workouts: workouts.map((w) => ({ idInPlan: w.idInPlan, name: w.name, sport: "run", load: 72, workout: null, totals: { meters: w.meters, seconds: 2520, sets: 0 } })),
});

describe("the dashboard's COROS workouts, loaded apart from the board", () => {
  beforeEach(() => { hub.session.mockReset(); hub.calendar.mockReset(); });

  it("reads the next two weeks when signed in, and keeps the last ones when the Hub fails", async () => {
    hub.session.mockResolvedValue({ state: "signedIn" });
    hub.calendar.mockResolvedValue({ data: [day([{ idInPlan: "1", name: "Easy Run 7 km", meters: 7000 }])], origin: "coros" });
    const now = new Date(2026, 10, 30, 9);
    expect((await loadCorosAhead(now)).data).toEqual([{ date: "2026-11-30", name: "Easy Run 7 km", detail: "7.00 km · 42:00", metres: 7000, seconds: 2520, load: 72 }]);
    expect(hub.calendar).toHaveBeenCalledWith("2026-11-30", "2026-12-14");

    hub.calendar.mockRejectedValue(new Error("offline"));
    expect((await loadCorosAhead(now)).data.map((w) => w.name)).toEqual(["Easy Run 7 km"]);
  });

  it("has none when signed out", async () => {
    hub.session.mockResolvedValue({ state: "signedOut" });
    expect((await loadCorosAhead()).data).toEqual([]);
    expect(hub.calendar).not.toHaveBeenCalled();
  });
});
