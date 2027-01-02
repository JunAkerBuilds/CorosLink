// The athlete's MCP servers (desktop/main/ai/mcp.ts), as Coach settings reads and changes them. Tokens and env
// values go in; nothing secret comes back out.
import { msg, t } from "@/lib/i18n";

export type McpState = "off" | "idle" | "connecting" | "connected" | "error" | "signin";

export interface McpToolView { name: string; description: string; on: boolean; as: string; writes?: boolean }
export interface McpServerView {
  id: string; name: string; enabled: boolean; transport: "stdio" | "http"; auth: "none" | "bearer" | "oauth";
  target: string; envNames: string[]; headerNames: string[];
  state: McpState; error?: string; signedIn: boolean; tools: McpToolView[];
  /** Tools COROS added since the athlete was last told, and the ones of them that came on for Coach. */
  news?: { added: string[]; on: string[] };
}
export interface McpStatus { servers: McpServerView[]; added?: string }

export interface McpServerInput {
  name: string; transport: "stdio" | "http";
  command?: string; args?: string[]; env?: Record<string, string>;
  url?: string; auth?: "none" | "bearer" | "oauth"; bearer?: string; scope?: string; headers?: Record<string, string>;
}

/** Hosted servers with browser sign-in, one click to add (Coach settings → Tools, and Connections). */
export const MCP_PRESETS: { name: string; url: string; line: string }[] = [
  { name: "Strava", url: "https://mcp.strava.com/mcp", line: msg("Activities and routes") },
  { name: "Hevy", url: "https://mcp.hevy-mcp.dev/mcp", line: msg("Gym workouts · Hevy Pro") },
  { name: "Freddy", url: "https://freddy.coach/mcp", line: msg("Training and recovery") },
];

async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api/desktop/mcp${path}`, body
    ? { method: "POST", headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" }, body: JSON.stringify(body), cache: "no-store" }
    : { cache: "no-store" });
  const answer = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!response.ok || !answer) throw new Error(answer?.message ?? t("That didn't work."));
  return answer;
}

export const readMcp = () => call<McpStatus>("");
export const addMcp = (server: McpServerInput) => call<McpStatus>("/add", server);
export const removeMcp = (id: string) => call<McpStatus>("/remove", { id });
export const enableMcp = (id: string, enabled: boolean) => call<McpStatus>("/enable", { id, enabled });
export const setMcpTool = (id: string, tool: string, on: boolean) => call<McpStatus>("/tools", { id, tool, on });
export const setMcpTools = (id: string, all: boolean) => call<McpStatus>("/tools", { id, all });
export const seenMcpNews = (id: string) => call<McpStatus>("/seen", { id });
export const reconnectMcp = (id: string) => call<McpStatus>("/connect", { id });
export const signInMcp = (id: string) => call<McpStatus>("/signin", { id });
export const signOutMcp = (id: string) => call<McpStatus>("/signout", { id });

/** Splits a typed command line into words, keeping quoted parts together: npx -y "my server" → [npx, -y, my server]. */
export function splitCommand(line: string): string[] {
  const words: string[] = [];
  let word = "", quote: string | null = null, any = false;
  for (const ch of line.trim()) {
    if (quote) { if (ch === quote) quote = null; else word += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (word || any) words.push(word); word = ""; any = false; continue; }
    word += ch;
  }
  if (word || any) words.push(word);
  return words;
}

/** NAME=value lines (env) or Name: value lines (headers) into pairs; blank lines skipped. */
export function parsePairs(text: string, sep: "=" | ":"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const at = line.indexOf(sep);
    if (at <= 0) continue;
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}
