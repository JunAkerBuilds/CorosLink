// COROS's own MCP server, one deployment per account region, each signing in at that region's open platform
// (open{us,eu,cn}.coros.com). The athlete adds it like any other server (mcpStore.ts); the app's own services find it
// here by its address. mcp.coros.com publishes the US deployment's metadata, so it counts as US.

export type CorosRegion = "us" | "eu" | "cn";

export const COROS_REGIONS: readonly CorosRegion[] = ["us", "eu", "cn"];

const HOST = /^mcp(us|eu|cn)?\.coros\.com$/;

/** The region a COROS MCP address serves, or null for any other server. */
export function corosRegion(url: string | undefined): CorosRegion | null {
  let parsed: URL;
  try { parsed = new URL(url ?? ""); } catch { return null; }
  if (parsed.protocol !== "https:") return null;
  const match = HOST.exec(parsed.hostname);
  return match ? ((match[1] as CorosRegion | undefined) ?? "us") : null;
}

export const corosMcpUrl = (region: CorosRegion): string => `https://mcp${region}.coros.com/mcp`;

/**
 * The COROS MCP region of a Training Hub server (the account's `hub.session` baseURL): the deployment that holds the
 * account. Null for one with no MCP deployment of its own (Singapore) or an unknown one.
 */
export function hubCorosRegion(baseURL: string | undefined): CorosRegion | null {
  switch (baseURL) {
    case "https://teamapi.coros.com": return "us";
    case "https://teameuapi.coros.com": return "eu";
    case "https://teamcnapi.coros.com": return "cn";
    default: return null;
  }
}

/**
 * The COROS server the app reads from: an enabled one in the account's region (`accountRegion`, known once the
 * Training Hub is signed in) first, then any enabled one, then the first added. With both COROS's US and EU servers
 * on, the one that holds the account is read: the other may not offer the same tools.
 */
export function pickCorosServer<T extends { url?: string; enabled: boolean; transport: string }>(servers: readonly T[], accountRegion?: CorosRegion | null): T | undefined {
  const coros = servers.filter((s) => s.transport === "http" && corosRegion(s.url) !== null);
  return (accountRegion ? coros.find((s) => s.enabled && corosRegion(s.url) === accountRegion) : undefined) ?? coros.find((s) => s.enabled) ?? coros[0];
}
