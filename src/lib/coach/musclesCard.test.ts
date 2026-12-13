import { describe, expect, it } from "vitest";
import { seedItems } from "@/data/sampleSeed";
import { msToRef, type NativeGymSet, type NativeGymWorkout } from "@/data/sync/native";
import { strengthFromItems } from "@/data/sync/strength";
import { athleteItems, type Clock } from "./items";
import { freshMuscles, musclesCard } from "./musclesCard";
import { blockNote } from "./prompt";
import { runTool, TOOLS, type ToolContext } from "./tools";

// Friday 20 November 2026, 14:10 on the athlete's clock.
const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const items = athleteItems(seedItems(NOW));
const ctx = (): ToolContext => ({ items, clock, entries: [], hubNote: null, hub: null, browser: [], newId: () => "ID-1", asked: false });
const card = () => {
  const made = musclesCard(items, clock, "m", { read: "Upper body is fresh." });
  if ("error" in made) throw new Error(made.error);
  return made.card;
};

describe("the muscle readiness card", () => {
  it("lists every muscle the phone sent, most tired first", () => {
    const c = card();
    expect(c.kind).toBe("muscles");
    expect(c.muscles).toHaveLength(items.strength!.muscles!.length);
    expect(c.muscles.slice(0, 3).map((m) => [m.name, m.fatigue])).toEqual([["Lats", 44], ["Upper back", 38], ["Biceps", 31]]);
    for (let i = 1; i < c.muscles.length; i++) expect(c.muscles[i - 1].fatigue).toBeGreaterThanOrEqual(c.muscles[i].fatigue);
    expect(c.read).toBe("Upper body is fresh.");
  });

  it("uses the Strength page's own states and notes for each muscle", () => {
    const page = strengthFromItems([], items.strength, NOW).muscles;
    const c = card();
    for (const m of page) expect(c.muscles.find((x) => x.name === m.name)).toEqual({ name: m.name, fatigue: m.fatigue, state: m.state, note: m.note });
    expect(c.muscles.find((m) => m.name === "Lats")?.state).toBe("recovering");
    expect(c.muscles.find((m) => m.name === "Chest")?.state).toBe("ready");
    expect(c.muscles.find((m) => m.name === "Calves")).toMatchObject({ state: "overdue", note: "Not trained in 16 days" });
    // The title counts ready muscles the way the Strength page's "{n} of {total} ready" does.
    expect(c.title).toBe(`${page.filter((m) => m.state === "ready").length} of ${page.length} ready`);
  });

  it("asks for a workout for the muscles that aren't recovering", () => {
    const fresh = freshMuscles(card());
    expect(fresh).toContain("Chest");
    expect(fresh).toContain("Calves");
    expect(fresh).not.toContain("Lats");
    expect(fresh).not.toContain("Biceps");
  });

  it("counts the week's working sets: done, not warm-ups", () => {
    const set = (id: string, kind: NativeGymSet["kind"], done: boolean): NativeGymSet => ({ id, kind, reps: 8, weightKg: 60, ...(done ? { doneAt: msToRef(NOW.getTime() - 86_400_000) } : {}) });
    const gym = (id: string, daysAgo: number, sets: NativeGymSet[]): NativeGymWorkout => ({ id, name: id, start: msToRef(NOW.getTime() - daysAgo * 86_400_000), entries: [{ id: `${id}-e`, exerciseID: "squat", sets }] });
    const made = musclesCard({ ...items, gymWorkouts: [
      gym("Legs", 1, [set("a", "warmUp", true), set("b", "normal", true), set("c", "drop", true), set("d", "normal", false)]),
      gym("Push", 3, [set("e", "normal", true), set("f", "failure", true)]),
      gym("Old", 9, [set("g", "normal", true)]),
    ] }, clock, "m", {});
    if ("error" in made) throw new Error(made.error);
    expect(made.card.week).toMatchObject({ sessions: 2, sets: 4, last: { name: "Legs" } });
  });

  it("refuses when the phone hasn't sent muscles", () => {
    expect(musclesCard({ ...items, strength: undefined }, clock, "m", {})).toHaveProperty("error");
    expect(musclesCard({ ...items, strength: { ...items.strength!, muscles: [] } }, clock, "m", {})).toHaveProperty("error");
  });

  it("is a tool that returns the card, and tells the model what is on it", async () => {
    expect(TOOLS.some((t) => t.name === "show_muscles")).toBe(true);
    const r = await runTool("show_muscles", { title: "What's ready to train" }, ctx());
    expect(r.isError).toBeFalsy();
    expect(r.block).toMatchObject({ kind: "muscles", title: "What's ready to train" });
    expect(r.text).toMatch(/Lats 44 recovering, Upper back 38 recovering/);
    expect(r.source).toMatchObject({ href: "/strength" });
    expect(blockNote(r.block!)).toBe("[Showed a muscle readiness card: What's ready to train]");
    expect(await runTool("show_muscles", {}, { ...ctx(), items: { ...items, strength: undefined } })).toMatchObject({ isError: true });
  });
});
