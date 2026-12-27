import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import pkg from "../../package.json";

vi.mock("electron", () => ({ Menu: { getApplicationMenu: () => null } }));

const { frameOptions, overlayFor, TITLEBAR_HEIGHT, windowIcon } = await import("./windowChrome");

describe("window frame", () => {
  it("puts the window buttons inside the sidebar on macOS", () => {
    expect(frameOptions("darwin", true)).toEqual({ titleBarStyle: "hiddenInset", trafficLightPosition: { x: 26, y: 26 } });
  });

  it("draws clear window buttons over the page on Windows and Linux, in the page's text colour", () => {
    expect(frameOptions("win32", true)).toEqual({ titleBarStyle: "hidden", titleBarOverlay: overlayFor(true) });
    expect(frameOptions("linux", false)).toEqual({ titleBarStyle: "hidden", titleBarOverlay: overlayFor(false) });
    expect(TITLEBAR_HEIGHT).toBe(40);
    expect(overlayFor(true)).toEqual({ color: "#00000000", symbolColor: "#e9eeec", height: 40 });
    expect(overlayFor(false)).toEqual({ color: "#00000000", symbolColor: "#1b2220", height: 40 });
  });
});

describe("window icon", () => {
  it("gives Linux the shipped icon beside the resources, or build/icon.png in development", () => {
    expect(windowIcon("linux", true, "/opt/C-LINK/resources", "/opt/C-LINK/resources/app.asar"))
      .toBe(path.join("/opt/C-LINK/resources", "icon.png"));
    expect(windowIcon("linux", false, "/unused", "/repo/CorosLink"))
      .toBe(path.join("/repo/CorosLink", "build", "icon.png"));
  });

  it("leaves the icon to the app bundle or executable on macOS and Windows", () => {
    expect(windowIcon("darwin", true, "/resources", "/app")).toBeUndefined();
    expect(windowIcon("win32", true, "C:\\resources", "C:\\app")).toBeUndefined();
  });

  it("ties the window to the installed clink.desktop entry on Linux and ships its icon", () => {
    expect(pkg.desktopName).toBe(`${pkg.build.linux.executableName}.desktop`);
    expect(pkg.build.linux.extraResources).toContainEqual({ from: "build/icon.png", to: "icon.png" });
  });
});
