// Tracing builds: every message, output line and process event of an agent program, written to a file the athlete
// can send. Only a build made with CLINK_AGENT_TRACE=1 traces (scripts/build-main.mjs bakes it in); a shipped app
// can't be switched on from its surroundings. Secrets and sign-in links are hidden before anything is written.
import { execFile } from "node:child_process";
import { minimalEnv } from "../childEnv";
import { appendFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export const TRACING = process.env.CLINK_AGENT_TRACE === "1";

/** The line with tokens, header and environment values, and Google's sign-in links hidden. */
export function redact(text: string): string {
  return text
    .replace(/Bearer\s+[^\s"']+/gi, "Bearer [hidden]")
    .replace(/https:\/\/accounts\.google\.com\/[^\s"']*/g, "[Google sign-in link]")
    .replace(/("(?:value|token|access_token|refresh_token|id_token|client_secret|code)"\s*:\s*")[^"]*"/gi, '$1[hidden]"');
}

export class Trace {
  constructor(private readonly file: string) {
    try { mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); } catch { /* written below or not at all */ }
  }

  line(kind: string, text: string): void {
    try { appendFileSync(this.file, `${new Date().toISOString()} ${kind.padEnd(9)} ${redact(text).slice(0, 4000)}\n`, { mode: 0o600 }); } catch { /* tracing never breaks the app */ }
  }

  /** A folder's files, with sizes, a few levels down. */
  folder(label: string, dir: string, depth = 3): void {
    const walk = (at: string, level: number): string[] => {
      let names: string[];
      try { names = readdirSync(at); } catch { return [`${at} (can't be read)`]; }
      return names.flatMap((name) => {
        const full = path.join(at, name);
        try {
          const s = statSync(full);
          if (s.isDirectory()) return level < depth ? [`${full}/`, ...walk(full, level + 1)] : [`${full}/ …`];
          return [`${full} ${s.size} bytes`];
        } catch { return [`${full} (gone)`]; }
      });
    };
    const files = walk(dir, 1);
    this.line("files", `${label}: ${files.length ? files.join(" ; ") : "empty"}`);
  }

  /** On Windows, the agent programs running now (the tree under one, and any left from earlier). */
  processes(names: readonly string[]): void {
    if (process.platform !== "win32") return;
    execFile("tasklist.exe", ["/fo", "csv", "/nh"], { windowsHide: true, timeout: 10_000, env: minimalEnv() }, (error, stdout) => {
      if (error) { this.line("processes", `tasklist failed: ${error.message}`); return; }
      const rows = stdout.split(/\r?\n/).filter((row) => names.some((name) => row.toLowerCase().includes(name.toLowerCase())));
      this.line("processes", rows.length ? rows.join(" ; ") : "none running");
    });
  }
}
