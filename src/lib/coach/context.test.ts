import { describe, expect, it } from "vitest";
import { askedText, splitContext, titleWithoutContext } from "./context";

const sent = 'Is my heart rate a sign I need rest?\n\n<context source="C-LINK" label="Resting heart rate">\n## Resting heart rate by day\n2026-11-18 (Wed): 58 bpm\n</context>';

describe("the phone's context block", () => {
  it("comes apart into the question and the labelled data", () => {
    expect(splitContext(sent)).toEqual({
      text: "Is my heart rate a sign I need rest?",
      context: { label: "Resting heart rate", content: "## Resting heart rate by day\n2026-11-18 (Wed): 58 bpm" },
    });
  });

  it("leaves a plain message alone", () => {
    expect(splitContext("How did my week go?")).toEqual({ text: "How did my week go?", context: null });
    expect(splitContext("What does <context> mean?").context).toBeNull();
  });

  it("takes a block cut short by the length limit", () => {
    expect(splitContext('Why?\n\n<context source="C-LINK" label="Run">\nPace: 5:00').context).toEqual({ label: "Run", content: "Pace: 5:00" });
  });

  it("asks by the label when the block came alone", () => {
    expect(askedText('<context source="C-LINK" label="Morning run">\nPace: 5:00\n</context>')).toBe("Morning run");
    expect(askedText('<context source="C-LINK" label="">\nPace: 5:00\n</context>')).toBe("Pace: 5:00");
    expect(askedText('<context source="C-LINK" label="">\n</context>')).toBe("");
    expect(askedText(sent)).toBe("Is my heart rate a sign I need rest?");
  });

  it("cleans a title that was cut mid-tag", () => {
    expect(titleWithoutContext('Is my heart rate a sign I need rest? <context source="C-LIN…')).toBe("Is my heart rate a sign I need rest?");
    expect(titleWithoutContext('Is my heart rate a sign I need rest? <context source="C-LINK" label="Resting heart rate">')).toBe("Is my heart rate a sign I need rest?");
    expect(titleWithoutContext('Why? <context source="C-LINK" label="Run">5:00</context>')).toBe("Why?");
    expect(titleWithoutContext('<context source="C-LINK" label="Pace < 5:00">…')).toBe("Pace < 5:00");
    expect(titleWithoutContext('<context source="C-LINK" label="Morning run">')).toBe("Morning run");
    expect(titleWithoutContext("Pace < 5:00 today")).toBe("Pace < 5:00 today");
    expect(titleWithoutContext("Weekly training")).toBe("Weekly training");
  });
});
