// Which Claude Code sign-ins count, against a scripted `claude` whose `auth status` answers as the real one does:
// Studio takes any that can answer (Anthropic Console too), Coach only a Claude subscription.
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AssetStore } from "../watchface/automation/assets";
import { claudeEngine } from "../watchface/watchmaker";
import { ClaudeCodeAccount } from "./claudeCode";

const OUT = { loggedIn: false, authMethod: "none", apiProvider: "firstParty" };
const CONSOLE = { loggedIn: true, authMethod: "oauth_token", apiProvider: "firstParty" };
const CONSOLE_KEY = { loggedIn: true, authMethod: "api_key", apiProvider: "firstParty", apiKeySource: "/login managed key" };
const PLAN = { loggedIn: true, authMethod: "claude.ai", email: "athlete@example.com", subscriptionType: "max" };

/** `bare`: what it says without the athlete's settings files, as answers run. */
function account(status: object, bare: object = status) {
  const folder = mkdtempSync(path.join(tmpdir(), "clink-claude-auth-"));
  const program = path.join(folder, "claude");
  writeFileSync(program, `#!${process.execPath}
const argv = process.argv.slice(2);
if (argv.includes("--version")) console.log("2.1.100 (Claude Code)");
else {
  const s = argv[0] === "--setting-sources" && argv[1] === "" ? ${JSON.stringify(bare)} : ${JSON.stringify(status)};
  console.log(JSON.stringify(s, null, 2));
  process.exitCode = s.loggedIn ? 0 : 1;
}
`);
  chmodSync(program, 0o755);
  const claude = new ClaudeCodeAccount(folder, () => program);
  return { claude, studio: claudeEngine(new AssetStore(path.join(folder, "assets")), claude) };
}

describe("Claude Code sign-ins", () => {
  it.each([["a token", CONSOLE], ["a saved key", CONSOLE_KEY]])("takes an Anthropic Console account in Studio and says who may be billed (%s)", async (_, status) => {
    const { claude, studio } = account(status);
    const s = await studio.status();
    expect(s).toMatchObject({ ready: true, note: "Usage may be billed to your Anthropic Console account." });
    expect(s.problem).toBeUndefined();
    // Coach has its own row for an Anthropic key.
    expect(await claude.status()).toMatchObject({ ready: false, problem: "Not signed in to Claude Code." });
  });

  it("takes a Claude subscription everywhere, without the billing note", async () => {
    // Older versions may not know the second question: a subscription never needs it.
    const { claude, studio } = account(PLAN, OUT);
    const s = await studio.status();
    expect(s).toMatchObject({ ready: true, account: "athlete@example.com" });
    expect(s.note).toBeUndefined();
    expect(await claude.status()).toMatchObject({ ready: true, account: "athlete@example.com" });
  });

  it("says when it is signed out", async () => {
    const { claude, studio } = account(OUT);
    const s = await studio.status();
    expect(s).toMatchObject({ ready: false, problem: "Not signed in to Claude Code." });
    expect(s.note).toBeUndefined();
    expect(await claude.status()).toMatchObject({ ready: false, problem: "Not signed in to Claude Code." });
  });

  it("doesn't mention the Console when answers run on a subscription or another company's account", async () => {
    for (const bare of [PLAN, { loggedIn: true, authMethod: "third_party", apiProvider: "bedrock" }]) {
      const s = await account(CONSOLE, bare).studio.status();
      expect(s.ready).toBe(true);
      expect(s.note).toBeUndefined();
    }
  });

  it("doesn't call a second question that got no answer a missing sign-in", async () => {
    const s = await account(CONSOLE, {}).studio.status();
    expect(s).toMatchObject({ ready: false, problem: expect.stringMatching(/couldn't be started/) });
  });

  it("doesn't take a token kept only in Claude Code's settings file, which answers run without", async () => {
    const { studio } = account(CONSOLE, OUT);
    expect(await studio.status()).toMatchObject({ ready: false, problem: expect.stringMatching(/settings file.*claude auth login --console/) });
  });

  it("starts nothing when the sign-in turns out to be billed after the message was let through", async () => {
    const { studio } = account(CONSOLE);
    const job = {} as Parameters<typeof studio.run>[0];
    await expect(studio.run(job)).rejects.toThrow("Usage may be billed to your Anthropic Console account.");
    await expect(studio.run({ ...job, noted: "Something else" })).rejects.toThrow("Usage may be billed to your Anthropic Console account.");
  });

  it("asks again as an answer starts, so a change of account within the minute is noticed", async () => {
    let now: Awaited<ReturnType<ClaudeCodeAccount["anyStatus"]>> = { ready: true, program: "/nowhere/claude" };
    const studio = claudeEngine(new AssetStore(mkdtempSync(path.join(tmpdir(), "clink-claude-auth-"))), { models: async () => [], anyStatus: async () => now });
    expect((await studio.status()).note).toBeUndefined();
    now = { ...now, note: "Billed by use." };
    await expect(studio.run({} as Parameters<typeof studio.run>[0])).rejects.toThrow("Billed by use.");
  });
});
