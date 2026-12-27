import { afterEach, describe, expect, it, vi } from "vitest";
import { answerOnce } from "@/server/ai/host";
import { defaultModel, provider } from "./catalog";
import { keyedModel, listModels } from "./keyed";

afterEach(() => { vi.unstubAllGlobals(); });

/** Every request `run` makes with one answer for all of them. */
async function requestsOf(body: string, run: () => Promise<unknown>) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    sent.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    return new Response(body, { status: 200 });
  });
  await run();
  return sent;
}

const ANSWER = 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
const ask = (id: string, model: string) => requestsOf(ANSWER, () => answerOnce(keyedModel(provider(id)!, { key: "k" }, model), { instructions: "Reply with the single word OK.", prompt: "OK?" }));

describe("AI with a pasted key", () => {
  it("lists TrustedRouter's text models from its live list", async () => {
    const p = provider("trustedrouter")!;
    let asked: { url: string; key: string | null } | null = null;
    const models = await listModels(p, { key: "k" }, async (url, init) => {
      asked = { url: String(url), key: new Headers(init?.headers).get("authorization") };
      return Response.json({ data: [
        { id: "trustedrouter/auto", architecture: { output_modalities: ["text"] } },
        { id: "anthropic/claude-sonnet-5.5", architecture: { output_modalities: ["text"] } },
        { id: "black-forest-labs/flux-2-pro", architecture: { output_modalities: ["image"] } },
        { id: "elevenlabs/eleven-v4", architecture: { output_modalities: ["speech"] } },
        { id: "openai/text-embedding-3-small", architecture: { output_modalities: ["embeddings"] } },
      ] });
    });
    expect(asked).toEqual({ url: "https://api.trustedrouter.com/v1/models", key: "Bearer k" });
    expect(models).toEqual(["anthropic/claude-sonnet-5.5", "trustedrouter/auto"]);
    expect(defaultModel(p, models)).toBe("trustedrouter/auto");
  });

  it("keeps every model of a list that doesn't say what they answer with", async () => {
    expect(await listModels(provider("deepseek")!, { key: "k" }, async () => Response.json({ data: [{ id: "deepseek-flash" }, { id: "deepseek-chat" }] }))).toEqual(["deepseek-chat", "deepseek-flash"]);
  });

  it("names C-LINK to TrustedRouter and OpenRouter only", async () => {
    const [request] = await ask("trustedrouter", "trustedrouter/auto");
    expect(request.url).toBe("https://api.trustedrouter.com/v1/chat/completions");
    expect(request.headers.get("authorization")).toBe("Bearer k");
    expect(request.headers.get("x-title")).toBe("C-LINK");
    expect(request.body).toMatchObject({ model: "trustedrouter/auto", stream_options: { include_usage: true } });
    expect((await ask("openrouter", "openrouter/auto"))[0].headers.get("x-title")).toBe("C-LINK");
    expect((await ask("deepseek", "deepseek-flash"))[0].headers.get("x-title")).toBeNull();
  });
});
