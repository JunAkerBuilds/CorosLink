import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { corosMcpUrl, corosRegion, hubCorosRegion, pickCorosServer } from "./corosMcp";
import { MAX_RESULT, McpHub, resultText, schemaOf } from "./mcp";
import { MAX_NAME, serverSlug, toolName, uniqueSlug } from "./mcpNames";
import { checkInput, McpInputError, McpStore } from "./mcpStore";
import { AIVault } from "./vault";

const sealer = { encrypt: async (t: string) => Buffer.from(`sealed:${Buffer.from(t).toString("base64")}`), decrypt: async (b: Buffer) => ({ text: Buffer.from(b.toString().slice(7), "base64").toString(), stale: false }) };
const FIXTURE = path.resolve(import.meta.dirname, "../../../scripts/mcp-fixture.mjs");

function setup() {
  const folder = mkdtempSync(path.join(tmpdir(), "clink-mcp-"));
  const vault = new AIVault(folder, sealer);
  const store = new McpStore(folder, vault);
  const hub = new McpHub(store, { openExternal: () => {} });
  return { folder, vault, store, hub };
}

const hubs: McpHub[] = [];
afterEach(async () => { await Promise.all(hubs.splice(0).map((h) => h.closeAll())); });

const ask = (hub: McpHub, action: string, body?: unknown) =>
  hub.answer(new Request(`http://app/api/desktop/mcp${action}`, body ? { method: "POST", body: JSON.stringify(body) } : {}))
    .then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> & { servers: { id: string; state: string; error?: string; tools: { name: string; on: boolean; as: string }[]; envNames: string[] }[] } }));

describe("MCP tool names", () => {
  it("are <server>__<tool>, safe for every provider and short enough for Claude Code's prefix", () => {
    expect(serverSlug("Strava MCP!")).toBe("strava_mcp");
    expect(serverSlug("???")).toBe("mcp");
    expect(uniqueSlug("Strava", ["strava", "strava_2"])).toBe("strava_3");
    expect(toolName("strava", "get_activity")).toBe("strava__get_activity");
    const odd = toolName("hevy", "workouts.list/all");
    expect(odd).toMatch(/^hevy__workouts_list_all_[0-9a-f]{6}$/);
    const long = toolName("a_long_server_nm", "x".repeat(90));
    expect(long.length).toBeLessThanOrEqual(MAX_NAME);
    expect(long).not.toBe(toolName("a_long_server_nm", `${"x".repeat(89)}y`));
    expect(`mcp__clink__${long}`.length).toBeLessThanOrEqual(64);
  });
});

describe("MCP results", () => {
  it("come back as text, without pictures, cut when very long", () => {
    expect(resultText({ content: [{ type: "image", data: "AAAA", mimeType: "image/png" }, { type: "text", text: "A dot." }] })).toBe("[an image (image/png) that can't be shown here]\n\nA dot.");
    expect(resultText({ structuredContent: { a: 1 } })).toBe('{"a":1}');
    const cut = resultText({ content: [{ type: "text", text: "x".repeat(MAX_RESULT + 500) }] });
    expect(cut.length).toBeLessThan(MAX_RESULT + 100);
    expect(cut).toMatch(/cut: 500 more characters/);
  });

  it("have object schemas without $schema", () => {
    expect(schemaOf({ inputSchema: { type: "object", $schema: "http://json-schema.org/draft-07/schema#" } as never })).toEqual({ type: "object", properties: {} });
  });
});

describe("MCP server settings", () => {
  it("keep env values, headers and tokens in the vault, never in mcp.json or the page's answers", async () => {
    const { folder, store, hub } = setup();
    hubs.push(hub);
    await store.add(checkInput({ name: "Local", transport: "stdio", command: "node", args: ["x.mjs"], env: { API_KEY: "env-secret-1" } }));
    const remote = await store.add(checkInput({ name: "Remote", transport: "http", url: "https://mcp.example.com/mcp", auth: "bearer", bearer: "bearer-secret-2", headers: { "X-Team": "header-secret-3" } }));
    await store.setOAuth(remote.id, { tokens: { access_token: "oauth-secret-4", token_type: "Bearer" } });
    const json = readFileSync(path.join(folder, "mcp.json"), "utf8");
    const sealed = readFileSync(path.join(folder, "ai-secrets.bin"), "utf8");
    const page = JSON.stringify((await ask(hub, "")).body);
    for (const secret of ["env-secret-1", "bearer-secret-2", "header-secret-3", "oauth-secret-4"]) {
      expect(json).not.toContain(secret);
      expect(sealed).not.toContain(secret);
      expect(page).not.toContain(secret);
    }
    expect(json).toContain("API_KEY");
    expect((await store.secrets(remote.id)).bearer).toBe("bearer-secret-2");
    await store.remove(remote.id);
    expect(await store.secrets(remote.id)).toEqual({});
  });

  it("refuse what can't work", () => {
    const bad = (input: unknown) => expect(() => checkInput(input)).toThrow(McpInputError);
    bad({ transport: "stdio", command: "x" });
    bad({ name: "A", transport: "stdio", command: " " });
    bad({ name: "A", transport: "http", url: "ftp://x" });
    bad({ name: "A", transport: "http", url: "https://u:p@x.com/mcp" });
    bad({ name: "A", transport: "http", url: "https://x.com/mcp", auth: "bearer" });
    bad({ name: "A", transport: "stdio", command: "x", env: { "BAD NAME": "1" } });
  });
});

describe("MCP servers for Coach", () => {
  it("connect over stdio, list tools off, and forward only the ones turned on", async () => {
    const { hub } = setup();
    hubs.push(hub);
    const added = await ask(hub, "/add", { name: "Fixture", transport: "stdio", command: process.execPath, args: [FIXTURE], env: { FIXTURE_WORD: "tempo" } });
    expect(added.status).toBe(200);
    const server = added.body.servers[0];
    expect(server.state).toBe("connected");
    expect(server.tools.map((t) => t.name)).toEqual(["pace_from_speed", "echo", "big", "picture", "fail"]);
    expect(server.tools.every((t) => !t.on)).toBe(true);
    expect(server.tools[0].as).toBe("fixture__pace_from_speed");

    // Nothing goes to Coach until a tool is turned on.
    expect(await hub.coachTools()).toBeNull();
    await ask(hub, "/tools", { id: server.id, tool: "pace_from_speed", on: true });
    await ask(hub, "/tools", { id: server.id, tool: "echo", on: true });
    const extra = await hub.coachTools();
    expect(extra?.defs.map((d) => d.name)).toEqual(["fixture__pace_from_speed", "fixture__echo"]);
    expect(extra?.defs[0].input_schema.required).toEqual(["kmh"]);
    expect(extra?.words?.fixture__echo).toBe("Asking Fixture");

    expect(await extra!.run("fixture__pace_from_speed", { kmh: 12 })).toEqual({ text: "5:00 min/km", source: { title: "Fixture", detail: "pace_from_speed", href: "/coach/settings?section=mcp" } });
    expect((await extra!.run("fixture__echo", { text: "hi" })).text).toBe("hi (tempo)");
    expect((await extra!.run("fixture__pace_from_speed", { kmh: 0 })).isError).toBe(true);
    expect((await extra!.run("fixture__big", {})).text).toMatch(/^Error: .*turned fixture__big off|^Error: there is no tool/);

    // Turned off after the answer began: refused, not run.
    await ask(hub, "/tools", { id: server.id, tool: "echo", on: false });
    expect((await extra!.run("fixture__echo", { text: "hi" })).text).toMatch(/turned fixture__echo off/);

    // All on, then the server off: no tools at all.
    await ask(hub, "/tools", { id: server.id, all: true });
    expect((await hub.coachTools())?.defs).toHaveLength(5);
    expect((await (await hub.coachTools())!.run("fixture__big", {})).text.length).toBeLessThan(MAX_RESULT + 100);
    const off = await ask(hub, "/enable", { id: server.id, enabled: false });
    expect(off.body.servers[0].state).toBe("off");
    expect(await hub.coachTools()).toBeNull();

    await ask(hub, "/remove", { id: server.id });
    expect((await ask(hub, "")).body.servers).toEqual([]);
  });

  it("reconnects when the program quits", async () => {
    const { hub } = setup();
    hubs.push(hub);
    const { body } = await ask(hub, "/add", { name: "Fixture", transport: "stdio", command: process.execPath, args: [FIXTURE] });
    const id = body.servers[0].id;
    await ask(hub, "/tools", { id, tool: "pace_from_speed", on: true });
    const extra = (await hub.coachTools())!;
    hub.stopNow();
    await new Promise((r) => setTimeout(r, 300));
    expect((await extra.run("fixture__pace_from_speed", { kmh: 10 })).text).toBe("6:00 min/km");
  });

  it("run one server's tool for the app's own services, whatever is on for Coach", async () => {
    const { hub } = setup();
    hubs.push(hub);
    const { body } = await ask(hub, "/add", { name: "Fixture", transport: "stdio", command: process.execPath, args: [FIXTURE] });
    const id = body.servers[0].id;
    expect((await hub.serverTools(id)).find((t) => t.name === "echo")?.inputSchema.required).toEqual(["text"]);
    expect(await hub.callServerTool(id, "echo", { text: "hi" })).toEqual({ text: "hi", isError: false });
    expect((await hub.callServerTool(id, "fail", {})).isError).toBe(true);
    await ask(hub, "/enable", { id, enabled: false });
    await expect(hub.callServerTool(id, "echo", { text: "hi" })).rejects.toThrow(/off/);
  });

  it("says why a server can't start", async () => {
    const { hub } = setup();
    hubs.push(hub);
    const { body } = await ask(hub, "/add", { name: "Missing", transport: "stdio", command: "clink-no-such-program-xyz" });
    expect(body.servers[0].state).toBe("error");
    expect(body.servers[0].error).toMatch(/clink-no-such-program-xyz|Couldn't find/);
  });

  it("answers the page's mistakes with words", async () => {
    const { hub } = setup();
    expect((await ask(hub, "/add", { name: "", transport: "stdio" })).status).toBe(400);
    expect((await ask(hub, "/remove", { id: "nope" })).status).toBe(404);
    expect((await ask(hub, "/nothing", {})).status).toBe(404);
  });
});

describe("COROS MCP", () => {
  it("is known by its address, for each region", () => {
    expect(["https://mcpus.coros.com/mcp", "https://mcpeu.coros.com/mcp", "https://mcpcn.coros.com/mcp", "https://mcp.coros.com/mcp"].map(corosRegion)).toEqual(["us", "eu", "cn", "us"]);
    expect(["http://mcpus.coros.com/mcp", "https://mcpus.coros.com.evil.example/mcp", "https://mcp.strava.com/mcp", "nonsense"].map(corosRegion)).toEqual([null, null, null, null]);
    expect(corosMcpUrl("eu")).toBe("https://mcpeu.coros.com/mcp");
    const servers = [
      { id: "s", url: "https://mcp.strava.com/mcp", enabled: true, transport: "http" },
      { id: "a", url: "https://mcpus.coros.com/mcp", enabled: false, transport: "http" },
      { id: "b", url: "https://mcpeu.coros.com/mcp", enabled: true, transport: "http" },
    ];
    expect(pickCorosServer(servers)?.id).toBe("b");
    expect(pickCorosServer(servers.slice(0, 2))?.id).toBe("a");
    expect(pickCorosServer(servers.slice(0, 1))).toBeUndefined();
  });

  it("reads the server in the account's region when COROS's US and EU servers are both on", () => {
    // Added in this order: the US server first, then the EU one the account is in.
    const both = [
      { id: "us", url: "https://mcpus.coros.com/mcp", enabled: true, transport: "http" },
      { id: "eu", url: "https://mcpeu.coros.com/mcp", enabled: true, transport: "http" },
    ];
    expect(pickCorosServer(both, hubCorosRegion("https://teameuapi.coros.com"))?.id).toBe("eu");
    expect(pickCorosServer(both, "us")?.id).toBe("us");
    // Region not known yet (Training Hub not signed in), or no server for it: as before.
    expect(pickCorosServer(both, null)?.id).toBe("us");
    expect(pickCorosServer(both, "cn")?.id).toBe("us");
    // A server for the region that is turned off isn't read over an enabled one.
    expect(pickCorosServer([{ ...both[0] }, { ...both[1], enabled: false }], "eu")?.id).toBe("us");
    expect(["https://teamapi.coros.com", "https://teameuapi.coros.com", "https://teamcnapi.coros.com", "https://teamsgapi.coros.com", undefined].map(hubCorosRegion)).toEqual(["us", "eu", "cn", null, null]);
  });
});

/**
 * An MCP server behind OAuth, on this computer: it takes the access tokens in `good`, and each refresh token in
 * `refresh` once (as servers that hand out a new refresh token each time do), answering refreshes after `delayMs`.
 */
async function oauthServer(options: { refresh?: Record<string, { access: string; refresh: string }>; delayMs?: number; refuses?: boolean } = {}) {
  const good = new Set(["access-1"]);
  const refresh = new Map(Object.entries(options.refresh ?? {}));
  const seen = { refreshes: 0, calls: 0, sessions: 0 };
  /** The MCP sessions it knows; a restarted server knows none. */
  const sessions = new Set<string>();
  const read = (req: IncomingMessage) => new Promise<string>((resolve) => { let b = ""; req.on("data", (c: Buffer) => { b += c.toString(); }); req.on("end", () => resolve(b)); });
  const server = createServer(async (req, res) => {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const url = new URL(req.url ?? "/", origin);
    const body = await read(req);
    const send = (status: number, value?: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { ...(value === undefined ? {} : { "Content-Type": "application/json" }), ...headers }).end(value === undefined ? undefined : JSON.stringify(value));
    };
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return send(200, { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], ...(options.refuses ? { registration_endpoint: `${origin}/register` } : {}) });
    }
    // As Strava's answers every client (CorosLink 236).
    if (url.pathname === "/register") return send(400, { error: "invalid_client_metadata", error_description: "Unable to register client" });
    if (url.pathname === "/token") {
      seen.refreshes++;
      const asked = new URLSearchParams(body).get("refresh_token") ?? "";
      const next = refresh.get(asked);
      refresh.delete(asked);
      await new Promise((r) => setTimeout(r, options.delayMs ?? 0));
      if (!next) return send(400, { error: "invalid_grant" });
      good.add(next.access);
      return send(200, { access_token: next.access, refresh_token: next.refresh, token_type: "Bearer", expires_in: 3600 });
    }
    if (url.pathname !== "/mcp") return send(404, {});
    if (req.method === "GET") return send(405);
    if (req.method === "DELETE") return send(200);
    if (!good.has((req.headers.authorization ?? "").replace(/^Bearer /, ""))) return send(401, { error: "invalid_token" }, { "WWW-Authenticate": "Bearer" });
    const session = req.headers["mcp-session-id"];
    if (typeof session === "string" && !sessions.has(session)) return send(404, { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Session not found" } });
    const message = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string } };
    if (message.method === "initialize") {
      const id = `session-${++seen.sessions}`;
      sessions.add(id);
      res.setHeader("Mcp-Session-Id", id);
    }
    if (message.id === undefined) return send(202);
    const result = message.method === "initialize" ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }
      : message.method === "tools/list" ? { tools: [{ name: "ping", inputSchema: { type: "object" } }] }
      : message.method === "tools/call" ? (seen.calls++, { content: [{ type: "text", text: "pong" }] })
      : {};
    return send(200, { jsonrpc: "2.0", id: message.id, result });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  return { url, good, seen, restart: () => sessions.clear(), close: () => { server.closeAllConnections(); server.close(); } };
}

describe("MCP sign-ins", () => {
  const servers: { close(): void }[] = [];
  afterEach(() => { servers.splice(0).forEach((s) => s.close()); });

  async function signedIn(options: Parameters<typeof oauthServer>[0]) {
    const fake = await oauthServer(options);
    servers.push(fake);
    const { store, hub } = setup();
    hubs.push(hub);
    const lines: string[] = [];
    const logging = new McpHub(store, { openExternal: () => {}, log: (line) => lines.push(line) });
    hubs.push(logging);
    const server = await store.add(checkInput({ name: "Coros", transport: "http", url: fake.url, auth: "oauth" }));
    await store.setOAuth(server.id, { client: { client_id: "c-1" }, redirect: "http://127.0.0.1:9/callback", tokens: { access_token: "access-1", refresh_token: "refresh-1", token_type: "Bearer" } });
    await logging.serverTools(server.id);
    return { fake, store, hub: logging, id: server.id, lines };
  }

  it("keep the tokens when two calls refresh at once and the server takes each refresh token once", async () => {
    const { fake, store, hub, id } = await signedIn({ refresh: { "refresh-1": { access: "access-2", refresh: "refresh-2" } }, delayMs: 100 });
    fake.good.delete("access-1");
    const answers = await Promise.all([hub.callServerTool(id, "ping", {}), hub.callServerTool(id, "ping", {})]);
    expect(answers.map((a) => a.text)).toEqual(["pong", "pong"]);
    expect(fake.seen.refreshes).toBe(1);
    expect((await store.secrets(id)).oauth?.tokens).toMatchObject({ access_token: "access-2", refresh_token: "refresh-2" });
  });

  it("say a server wants a sign-in when a call finds its tokens refused, without touching a sign-in's code", async () => {
    const { fake, store, hub, id, lines } = await signedIn({});
    fake.good.delete("access-1");
    await expect(hub.callServerTool(id, "ping", {})).rejects.toMatchObject({ signin: true });
    const view = (await hub.status()).servers.find((s) => s.id === id);
    expect(view).toMatchObject({ state: "signin", signedIn: false });
    expect(lines).toContain("MCP Coros: Sign in to use it.");
    // The background connection never writes the code verifier or the address a sign-in in the browser waits on.
    expect((await store.secrets(id)).oauth).toMatchObject({ redirect: "http://127.0.0.1:9/callback" });
    expect((await store.secrets(id)).oauth?.verifier).toBeUndefined();
  });

  it("say in plain words that a server won't take C-LINK as a client", async () => {
    // One refuses the registration, one takes none.
    for (const refuses of [true, false]) {
      const fake = await oauthServer({ refuses });
      servers.push(fake);
      const { store } = setup();
      const lines: string[] = [], opened: string[] = [];
      const hub = new McpHub(store, { openExternal: (url) => opened.push(url), log: (line) => lines.push(line) });
      hubs.push(hub);
      const { id } = await store.add(checkInput({ name: "Strava", transport: "http", url: fake.url, auth: "oauth" }));
      const words = "Strava doesn't accept C-LINK yet, so it can't be connected.";
      const answer = await hub.answer(new Request("http://x/api/desktop/mcp/signin", { method: "POST", body: JSON.stringify({ id }) }));
      expect(answer.status).toBe(502);
      expect(((await answer.json()) as { message: string }).message).toBe(words);
      expect(opened).toEqual([]);
      expect(lines[0]).toContain(refuses ? "Unable to register client" : "dynamic client registration");
      // The same words when it connects on its own, not the SDK's.
      await expect(hub.connect(id)).rejects.toThrow(words);
    }
  });

  it("connect again when the server forgot its MCP session, rather than failing until C-LINK restarts", async () => {
    const { fake, hub, id } = await signedIn({});
    fake.restart();
    expect((await hub.callServerTool(id, "ping", {})).text).toBe("pong");
    expect(fake.seen.sessions).toBe(2);
    expect((await hub.status()).servers.find((s) => s.id === id)?.state).toBe("connected");
  });

  it("without a keychain keep an AI key in memory only, without an error", async () => {
    const none = async (): Promise<never> => { throw Object.assign(new Error("No OS keychain."), { name: "KeychainUnavailableError" }); };
    const { folder } = setup();
    const vault = new AIVault(folder, { encrypt: none, decrypt: none });
    await vault.setSecret("anthropic" as never, "sk-1");
    expect(await vault.secret("anthropic" as never)).toBe("sk-1");
    expect(existsSync(path.join(folder, "ai-secrets.bin"))).toBe(false);
  });
});
