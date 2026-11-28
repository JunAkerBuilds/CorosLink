import { describe, expect, it } from "vitest";
import { runCoach, type CoachEvent, type CoachModel } from "./loop";
import { historyTurns } from "./prompt";

describe("a model that reasons before it writes", () => {
  it("shows Thinking it through on the working card while it does", async () => {
    const model: CoachModel = {
      async turn(request) {
        request.onThinking?.();
        request.onThinking?.();
        return { content: "Easy day.", text: "Easy day.", calls: [], stop: "end", inputTokens: 1, outputTokens: 1 };
      },
    };
    const events: CoachEvent[] = [];
    await runCoach({ model, rules: "", context: "", tools: null as never, emit: (e) => events.push(e), history: historyTurns([{ id: "q", from: "you", text: "Today?" }]) });
    const cards = events.filter((e): e is Extract<CoachEvent, { t: "working" }> => e.t === "working").map((e) => e.card.steps.at(-1)?.text);
    expect(cards).toEqual(["Reading your question", "Thinking it through"]);
  });
});
