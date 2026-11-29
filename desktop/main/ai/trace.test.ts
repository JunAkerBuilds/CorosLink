import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { redact, Trace, TRACING } from "./trace";

describe("agent traces", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it("is off unless the build turned it on", () => expect(TRACING).toBe(false));

  // A trace is sent to us: the bridge's token, header values and Google's sign-in link never reach it.
  it("hides tokens, values and sign-in links", () => {
    const line = JSON.stringify({ mcpServers: [{ env: [{ name: "CLINK_BRIDGE_TOKEN", value: "s3cret" }], headers: [{ name: "Authorization", value: "Bearer abc.def" }] }], access_token: "ya29.x" });
    const out = redact(`${line} Open https://accounts.google.com/o/oauth2/auth?code_challenge=xyz now`);
    expect(out).not.toMatch(/s3cret|abc\.def|ya29|xyz/);
    expect(out).toContain("[Google sign-in link]");
    expect(out).toContain('"name":"CLINK_BRIDGE_TOKEN"');
  });

  it("writes timestamped lines and folder listings", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "trace-"));
    dirs.push(dir);
    const trace = new Trace(path.join(dir, "logs", "trace.log"));
    trace.line("sent", '{"method":"initialize"}');
    trace.folder("here", path.join(dir, "logs"));
    const text = readFileSync(path.join(dir, "logs", "trace.log"), "utf8");
    expect(text).toMatch(/^\d{4}-\d\d-\d\dT\S+ sent {6}\{"method":"initialize"\}\n/);
    expect(text).toMatch(/files {5}here: .*trace\.log \d+ bytes/);
  });
});
