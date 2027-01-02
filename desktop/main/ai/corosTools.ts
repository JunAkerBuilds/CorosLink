// What C-LINK knows about the tools of COROS's own MCP server, by name, from COROS's tool guide
// (github.com/coroslab/COROS-MCP, docs/en/tools.md, 17 December 2026). COROS replaces tools now and then, and a new
// one would otherwise stay off, leaving Coach without what the old one told it. So a new tool that only reads comes on
// by itself, and only for an athlete who had every COROS tool on. One that writes, sends, or isn't listed here stays
// off. Only for COROS's own addresses (corosMcp.ts); every other server's new tools start off.
import type { McpServerConfig } from "./mcpStore";

/** The new COROS tools that come on by themselves. Add a name only after reading what COROS's guide says the tool does. */
export const COROS_AUTO_ON: ReadonlySet<string> = new Set([
  "queryActivitySummary", "queryActivityDetail", "queryActivityMarkers", "queryPersonalRecords", "queryHeartRateTimeSeries",
  "querySleepStages", "queryEvoLab", "queryRoutes", "queryMapMarkers",
]);

/** Every COROS tool that only reads, for showing them apart. The two FIT downloads count against a daily limit. */
export const COROS_READ_TOOLS: ReadonlySet<string> = new Set([
  ...COROS_AUTO_ON,
  "querySportRecords", "queryActivityLapData", "queryCustomActivityLapData", "downloadActivityFitFiles", "queryActivityFitFileDownloadUrls",
  "queryDailyHealthData", "querySleepOverview", "querySleepHrv", "queryHealthCheckTimeSeries", "queryStressTimeSeries",
  "queryMenstruationCycles", "queryTrainingSchedule", "queryTrainingPlanLibrary", "queryTrainingPlanDetails", "queryWorkoutLibrary",
  "queryWorkoutDetails", "queryScheduledWorkoutDetails", "queryUserInfo", "queryDevices",
]);

/** Tools COROS took away that only read, for a server last listed before then. Never turned on by themselves. */
const COROS_GONE_READ_TOOLS: ReadonlySet<string> = new Set([
  "getActivityDetail", "queryAvgHeartRate", "queryFitnessAssessmentOverview", "queryRecoveryStatus", "queryRestingHeartRate",
  "queryStressLevel", "queryTrainingLoadAssessment",
]);

/** Whether a COROS tool is known to only read; one that isn't listed may change or send data. */
export const corosToolReads = (name: string): boolean => COROS_READ_TOOLS.has(name) || COROS_GONE_READ_TOOLS.has(name);

/** The tools COROS added on 17 December 2026, when it also took seven away. */
export const COROS_DECEMBER_TOOLS: readonly string[] = [
  ...COROS_AUTO_ON, "saveWeight", "uploadActivityFile", "submitFeedback",
];
/** A server added from here on listed those tools from the start, so leaving them off was the athlete's pick. */
const DECEMBER_OVER = Date.UTC(2026, 11, 18);

/** Tools COROS added that the athlete hasn't been told about: all of them, and the ones turned on for Coach. */
export interface CorosNews { added: string[]; on: string[] }

type Server = Pick<McpServerConfig, "known" | "on" | "added" | "leftOff" | "corosChecked" | "news">;

/**
 * What a COROS server's whole, fresh tool list changes: which tools are on, and what to tell the athlete. `names` must
 * be the full list; a failed or cut-short one never comes here (mcp.ts).
 */
export function corosToolsChange(server: Server, names: readonly string[]): Required<Pick<McpServerConfig, "on" | "leftOff" | "corosChecked">> & Pick<McpServerConfig, "news"> {
  const before = server.known.map((k) => k.name);
  const wasOn = new Set(server.on);
  // Everything ever listed and left off, kept after the tool goes: one that comes back isn't new, and stays off.
  const leftOff = new Set([...(server.leftOff ?? []), ...before.filter((n) => !wasOn.has(n))]);

  let added = before.length ? names.filter((n) => !before.includes(n)) : [];
  let turnOn = before.length > 0 && before.every((n) => wasOn.has(n)) ? added.filter((n) => COROS_AUTO_ON.has(n) && !leftOff.has(n)) : [];

  // Once per server: someone whose earlier C-LINK already listed December's tools, all still off.
  if (!server.corosChecked && server.added < DECEMBER_OVER && COROS_DECEMBER_TOOLS.every((n) => before.includes(n) && !wasOn.has(n))) {
    const older = before.filter((n) => !COROS_DECEMBER_TOOLS.includes(n));
    const december = COROS_DECEMBER_TOOLS.filter((n) => names.includes(n));
    added = [...december, ...added];
    if (older.length && older.every((n) => wasOn.has(n))) turnOn = december.filter((n) => COROS_AUTO_ON.has(n));
  }

  const on = [...server.on.filter((n) => names.includes(n)), ...turnOn];
  for (const n of on) leftOff.delete(n);
  const told = server.news;
  const news = added.length ? { added: [...new Set([...(told?.added ?? []), ...added])], on: [...new Set([...(told?.on ?? []), ...turnOn])] } : told;
  return { on, leftOff: [...leftOff], corosChecked: true, news };
}
