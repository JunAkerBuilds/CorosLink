// The window's own frame on Windows and Linux, made like the Mac's: no title bar or menu strip, the page runs up to
// the top edge and the minimise, maximise and close buttons sit over it (titleBarOverlay), clear so the page's ground
// shows through. The page tells this side its look, so the buttons stay readable, and asks for the app menu from the
// ≡ button at the top of the sidebar. Answered at /api/desktop/window.
import path from "node:path";
import { Menu, type BrowserWindow, type BrowserWindowConstructorOptions } from "electron";

/** The height of the strip the window buttons take; desktop.css keeps the page's drag strip the same. */
export const TITLEBAR_HEIGHT = 40;

/** The window buttons for a look: drawn on a clear ground, in the page's own text colour. */
export const overlayFor = (dark: boolean) => ({ color: "#00000000", symbolColor: dark ? "#e9eeec" : "#1b2220", height: TITLEBAR_HEIGHT });

export const windowBackground = (dark: boolean) => (dark ? "#151515" : "#f8f9f8");

/** The window icon on Linux: the copy shipped beside the app's resources, or build/icon.png in development. */
export function windowIcon(platform: NodeJS.Platform, packaged: boolean, resources: string, appPath: string): string | undefined {
  if (platform !== "linux") return undefined;
  return path.join(packaged ? resources : path.join(appPath, "build"), "icon.png");
}

/** The frame options for this platform: the Mac's inset buttons, or the overlay elsewhere. */
export function frameOptions(platform: NodeJS.Platform, dark: boolean): BrowserWindowConstructorOptions {
  if (platform === "darwin") return { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 26, y: 26 } };
  return { titleBarStyle: "hidden", titleBarOverlay: overlayFor(dark) };
}

const point = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : undefined);

export async function answerWindow(request: Request, window: BrowserWindow | null): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  if (!window || window.isDestroyed()) return Response.json({ error: "window" }, { status: 409 });
  const body = (await request.json().catch(() => ({}))) as { dark?: unknown; x?: unknown; y?: unknown };
  if (pathname === "/api/desktop/window/look") {
    const dark = body.dark === true;
    window.setBackgroundColor(windowBackground(dark));
    if (process.platform !== "darwin") window.setTitleBarOverlay(overlayFor(dark));
    return Response.json({ ok: true });
  }
  if (pathname === "/api/desktop/window/menu") {
    Menu.getApplicationMenu()?.popup({ window, x: point(body.x), y: point(body.y) });
    return Response.json({ ok: true });
  }
  return Response.json({ error: "notFound" }, { status: 404 });
}
