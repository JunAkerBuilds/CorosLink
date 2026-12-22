import { describe, expect, it, vi } from "vitest";

const permRequestHandlers: ((wc: unknown, permission: string, cb: (allow: boolean) => void) => void)[] = [];
const permCheckHandlers: ((wc: unknown, permission: string) => boolean)[] = [];

vi.mock("electron", () => ({
  BrowserWindow: class {},
  WebContentsView: class {
    webContents = {
      isDestroyed: () => false,
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
      getURL: () => "https://www.youtube.com/",
      getTitle: () => "YouTube",
      on: vi.fn(),
      off: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      setUserAgent: vi.fn(),
      loadURL: vi.fn(async () => {}),
      setAudioMuted: vi.fn(),
      close: vi.fn(),
    };
    setVisible = vi.fn();
    setBounds = vi.fn();
  },
  session: {
    fromPartition: () => ({
      setUserAgent: vi.fn(),
      webRequest: { onBeforeSendHeaders: vi.fn() },
      setPermissionRequestHandler: (fn: (wc: unknown, permission: string, cb: (allow: boolean) => void) => void) => {
        permRequestHandlers.push(fn);
      },
      setPermissionCheckHandler: (fn: (wc: unknown, permission: string) => boolean) => {
        permCheckHandlers.push(fn);
      },
    }),
  },
}));
const { agentFor, asFirefox, electronWeb, isGoogleSignIn } = await import("./electronWeb");

describe("Google sign-in", () => {
  it("is only accounts.google.com", () => {
    expect(isGoogleSignIn("https://accounts.google.com/ServiceLogin?service=youtube")).toBe(true);
    expect(isGoogleSignIn("https://music.youtube.com/library")).toBe(false);
    expect(isGoogleSignIn("not a url")).toBe(false);
  });

  it("is shown Firefox; everything else Chrome", () => {
    expect(agentFor("https://accounts.google.com/v3/signin")).toMatch(/Firefox\/\d+/);
    expect(agentFor("https://accounts.google.com/v3/signin")).not.toMatch(/Chrome|Electron/);
    expect(agentFor("https://www.youtube.com/")).toMatch(/AppleWebKit.*Chrome\//);
    expect(agentFor("https://www.youtube.com/")).not.toMatch(/Electron/);
  });

  it("gets no Chromium client hints and one Firefox user agent", () => {
    const out = asFirefox({ "user-agent": "Electron", "sec-ch-ua": "\"Chromium\";v=\"140\"", "Sec-CH-UA-Platform": "\"macOS\"", Accept: "*/*" });
    expect(Object.keys(out).sort()).toEqual(["Accept", "User-Agent"]);
    expect(out["User-Agent"]).toMatch(/Firefox/);
  });
});

describe("YouTube WebContentsView permissions", () => {
  it("denies media (camera/microphone/speakers) and all other browser permissions", () => {
    permRequestHandlers.length = 0;
    permCheckHandlers.length = 0;
    const host = {
      isDestroyed: () => false,
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
      webContents: { on: vi.fn(), off: vi.fn(), getZoomFactor: () => 1 },
      once: vi.fn(),
      off: vi.fn(),
      getContentSize: () => [1200, 800],
    };
    const browser = electronWeb(() => host as never).browse!({
      partition: "persist:clink-youtube",
      title: "YouTube",
      url: "https://www.youtube.com/",
      allow: () => true,
      known: () => [],
      visited: () => {},
      download: () => {},
      closed: () => {},
    });
    expect(permRequestHandlers).toHaveLength(1);
    expect(permCheckHandlers).toHaveLength(1);
    for (const perm of ["media", "audioCapture", "videoCapture", "speaker-selection", "fullscreen", "geolocation", "notifications"]) {
      let granted: boolean | undefined;
      permRequestHandlers[0]({}, perm, (allow) => { granted = allow; });
      expect(granted, `request ${perm}`).toBe(false);
      expect(permCheckHandlers[0]({}, perm), `check ${perm}`).toBe(false);
    }
    browser.close();
  });
});
