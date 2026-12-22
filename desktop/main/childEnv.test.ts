import { afterEach, describe, expect, it } from "vitest";
import { isAppInternalEnv, minimalEnv, stripAppEnv } from "./childEnv";
import { open, seal, setCookieSecret } from "@/server/hub/seal";

describe("child process environment isolation", () => {
  afterEach(() => {
    setCookieSecret(null);
  });

  it("identifies C-LINK, Hub, and Electron internal variables", () => {
    for (const secret of ["CLINK_COOKIE_SECRET", "HUB_COOKIE_SECRET", "CLINK_WATCH_PATH", "COROSLINK_RELAY", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"]) {
      expect(isAppInternalEnv(secret), secret).toBe(true);
    }
    for (const safe of ["PATH", "HOME", "LANG", "HTTPS_PROXY"]) {
      expect(isAppInternalEnv(safe), safe).toBe(false);
    }
  });

  it("minimalEnv keeps only allowlisted OS/proxy keys and explicit extras", () => {
    const source = {
      PATH: "/usr/bin",
      HOME: "/Users/athlete",
      HTTPS_PROXY: "http://proxy:8080",
      CLINK_COOKIE_SECRET: "super-secret-value-12345",
      HUB_COOKIE_SECRET: "old-secret-value-12345",
      AWS_SECRET_ACCESS_KEY: "should-not-leak",
      ANTHROPIC_API_KEY: "sk-ant-should-not-leak",
    };
    const out = minimalEnv({ ELECTRON_RUN_AS_NODE: "1" }, source);
    expect(out).toEqual({
      PATH: "/usr/bin",
      HOME: "/Users/athlete",
      HTTPS_PROXY: "http://proxy:8080",
      ELECTRON_RUN_AS_NODE: "1",
    });
  });

  it("stripAppEnv strips C-LINK/Hub/Electron secrets and caller drop list", () => {
    const source = {
      PATH: "/usr/bin",
      HOME: "/Users/athlete",
      CLINK_COOKIE_SECRET: "super-secret-value-12345",
      HUB_COOKIE_SECRET: "old-secret-value-12345",
      CLINK_USER_DATA: "/tmp/data",
      ELECTRON_RUN_AS_NODE: "1",
      ANTHROPIC_API_KEY: "sk-ant-drop-me",
      USER_CUSTOM_VAR: "keep-me",
    };
    const out = stripAppEnv(source, ["ANTHROPIC_API_KEY"]);
    expect(out).toEqual({
      PATH: "/usr/bin",
      HOME: "/Users/athlete",
      USER_CUSTOM_VAR: "keep-me",
    });
  });

  it("seals cookies using in-memory setCookieSecret without touching process.env", () => {
    const prev = process.env.CLINK_COOKIE_SECRET;
    delete process.env.CLINK_COOKIE_SECRET;
    try {
      setCookieSecret("in-memory-secret-at-least-16-chars");
      expect(process.env.CLINK_COOKIE_SECRET).toBeUndefined();
      const token = seal("session", { ok: true }, 60);
      expect(open("session", token)).toEqual({ ok: true });
      setCookieSecret("different-secret-at-least-16-chars");
      expect(open("session", token)).toBeNull();
    } finally {
      if (prev !== undefined) process.env.CLINK_COOKIE_SECRET = prev;
    }
  });
});
