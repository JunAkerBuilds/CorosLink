import { describe, expect, it } from "vitest";
import { cleanEditNote, EDIT_NOTE_MAX, editPrompt, readEditFacts } from "./editNote";

const facts = {
  sport: "Run", question: "Plan my Monday tempo", coachNote: "Hold 4:30–4:40 and no faster.",
  coach: { day: "Mon 14 Dec", workout: "Tempo 3 × 2 km. The workout: 3 times: Work 2.00 km" },
  yours: { day: "Mon 14 Dec", workout: "Tempo 4 × 2 km. The workout: 4 times: Work 2.00 km" },
  around: ["Tue 15 Dec: Lower body strength"],
};

describe("Coach's note on an edited card", () => {
  it("reads the facts the page sends, and nothing else", () => {
    expect(readEditFacts(facts)).toEqual(facts);
    expect(readEditFacts({ ...facts, yours: { day: "Mon" } })).toBeNull();
    expect(readEditFacts("hello")).toBeNull();
    expect(readEditFacts({ ...facts, around: [1, "Wed: Rest"] })?.around).toEqual(["Wed: Rest"]);
  });
  it("tells the model both versions, the note and the week around them", () => {
    const prompt = editPrompt(facts);
    expect(prompt).toContain("Your version: Tempo 3 × 2 km");
    expect(prompt).toContain("Their version, on Mon 14 Dec: Tempo 4 × 2 km");
    expect(prompt).toContain("Your note on it: Hold 4:30–4:40");
    expect(prompt).toContain("Also planned: Tue 15 Dec: Lower body strength");
  });
  it("names Coach's day when the athlete moved it", () => {
    expect(editPrompt({ ...facts, yours: { ...facts.yours, day: "Sun 13 Dec" } })).toContain("Your version, on Mon 14 Dec:");
  });
  it("keeps the note's words only, at a sentence end", () => {
    expect(cleanEditNote('Note: "A fourth rep adds about **21 load**."')).toBe("A fourth rep adds about 21 load.");
    expect(cleanEditNote("   ")).toBeNull();
    const long = `${"Fine for Monday. ".repeat(20)}`;
    const kept = cleanEditNote(long)!;
    expect(kept.length).toBeLessThanOrEqual(EDIT_NOTE_MAX);
    expect(kept.endsWith(".")).toBe(true);
  });
});
