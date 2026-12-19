import { describe, expect, it } from "vitest";
import { answerOnce } from "./host";

describe("one written answer", () => {
  it("passes the caller's token limit through to the model", async () => {
    let seen: number | undefined;
    const model = {
      async turn(request: { maxTokens?: number }) {
        seen = request.maxTokens;
        return { content: "OK", text: "OK", calls: [], stop: "end" as const, inputTokens: 1, outputTokens: 2 };
      },
    };
    await expect(answerOnce(model, { instructions: "I", prompt: "P", maxTokens: 40 })).resolves.toEqual({ text: "OK", tokens: 3 });
    expect(seen).toBe(40);
  });
});
