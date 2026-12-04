import { describe, expect, it } from "vitest";
import { modelName } from "./modelName";

describe("modelName", () => {
  it("reads the names providers and programs send", () => {
    expect(modelName("")).toBe("Default");
    expect(modelName("gpt-5.4-mini")).toBe("GPT-5.4 Mini");
    expect(modelName("opus")).toBe("Opus");
    // What Claude Code says its default is, in its first event.
    expect(modelName("claude-opus-4-7")).toBe("Opus 4.7");
    expect(modelName("claude-opus-4-7[1m]")).toBe("Opus 4.7");
    expect(modelName("claude-sonnet-4-5-20250929")).toBe("Sonnet 4.5");
    expect(modelName("gemini-2.5-pro")).toBe("Gemini 2.5 Pro");
    expect(modelName("gemini-3-flash-lite")).toBe("Gemini 3 Flash Lite");
    expect(modelName("qwen3-coder:30b")).toBe("qwen3-coder:30b");
  });
});
