// Share to phone: serves one saved route's GPX on this computer's local network for a few minutes, as a plain web
// link the phone's camera opens from a QR code. The phone downloads the GPX and opens it in the COROS app (or any app
// that takes GPX). Rewritten from CorosLink's routeShareServer.ts.
//
// Any phone camera can open the link, so it is an ordinary http URL on one address (Wi-Fi first). A random token in
// the path keeps others on the network from guessing it. One share at a time; it closes itself after ten minutes.
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { RouteShare as RouteShareInfo } from "../../maps/types";
import { phoneSendAddresses, qrCodeDataUrl } from "../watchface/phoneSend";
import { t } from "@/lib/i18n";

/** How long a share link stays open: long enough to scan it, short enough not to leave a port open. */
export const ROUTE_SHARE_TTL_MS = 10 * 60_000;

export interface RouteShareOptions {
  /** Where the phone may find this computer; this computer's own private addresses by default. */
  hosts?: () => string[];
  ttlMs?: number;
}

interface Active { server: http.Server; timer: NodeJS.Timeout }

export class RouteShare {
  private active: Active | null = null;

  constructor(private readonly options: RouteShareOptions = {}) {}

  /** Serves `gpx` as `fileName` until it expires or `stop()`; a new share replaces the last. */
  async start(input: { gpx: string; fileName: string }): Promise<RouteShareInfo> {
    const host = (this.options.hosts ?? phoneSendAddresses)()[0];
    if (!host) throw new Error(t("This computer isn't on a local network. Join the same Wi-Fi as your phone and try again."));
    this.stop();

    const data = Buffer.from(input.gpx, "utf8");
    const token = randomBytes(16).toString("base64url");
    const safeName = input.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\/]/g, "_");
    const sharePath = `/r/${token}/${encodeURIComponent(input.fileName)}`;
    const ttlMs = this.options.ttlMs ?? ROUTE_SHARE_TTL_MS;
    const expiresAt = Date.now() + ttlMs;

    const server = http.createServer((request, response) => {
      const method = request.method ?? "";
      if (request.url !== sharePath || (method !== "GET" && method !== "HEAD")) {
        response.writeHead(404, { "Content-Type": "text/plain", Connection: "close" });
        response.end("Not found");
        return;
      }
      response.writeHead(200, {
        // The registered GPX type: what lets the phone offer apps that open GPX.
        "Content-Type": "application/gpx+xml",
        "Content-Disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(input.fileName)}`,
        "Content-Length": data.length,
        "Cache-Control": "no-store",
        Connection: "close",
      });
      response.end(method === "HEAD" ? undefined : data);
    });
    server.requestTimeout = 60_000;
    server.headersTimeout = 10_000;
    server.maxHeadersCount = 30;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "0.0.0.0", () => { server.removeListener("error", reject); resolve(); });
    });
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const timer = setTimeout(() => this.stop(), ttlMs);
    // A share never keeps the app alive on quit.
    timer.unref();
    this.active = { server, timer };

    const url = `http://${host}:${port}${sharePath}`;
    return { url, qrDataUrl: await qrCodeDataUrl(url), fileName: input.fileName, expiresAt };
  }

  get sharing(): boolean { return this.active !== null; }

  stop(): void {
    if (!this.active) return;
    const { server, timer } = this.active;
    this.active = null;
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}
