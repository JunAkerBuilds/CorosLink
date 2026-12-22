// Origin and CSRF guard for requests handled on the app's private `clink://app` origin.
import { t } from "@/lib/i18n";

export const APP_ORIGIN = "clink://app";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Whether a parsed URL belongs to the app's private `clink://app` origin (custom schemes have `url.origin === "null"`). */
export function isAppUrl(url: URL): boolean {
  return url.protocol === "clink:" && url.host === "app";
}

/**
 * Whether a request carries no conflicting cross-origin or fetch-metadata headers.
 * Chromium may omit `Origin` and `Sec-Fetch-Site` on custom schemes; absence is permitted here, but any present
 * `Origin`, `Sec-Fetch-Site`, or `Referer` must strictly match `clink://app` / `same-origin`.
 */
export function hasValidAppOrigin(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = headers.get("origin");
  if (origin !== null && origin !== APP_ORIGIN) return false;
  const referer = headers.get("referer");
  if (referer !== null) {
    try {
      if (!isAppUrl(new URL(referer))) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Guards `/api/desktop/*` requests:
 * - Rejects any request with a foreign `Origin`, non-`same-origin` `Sec-Fetch-Site`, or foreign `Referer`.
 * - Rejects any state-changing request (not GET/HEAD/OPTIONS) missing `X-Clink-Hub: 1`.
 */
export function rejectUntrustedDesktopRequest(request: Request): Response | null {
  if (!hasValidAppOrigin(request.headers)) {
    return Response.json({ error: { code: "forbidden", message: t("Not from this app.") } }, { status: 403 });
  }
  if (!SAFE_METHODS.has(request.method.toUpperCase()) && request.headers.get("x-clink-hub") !== "1") {
    return Response.json({ error: { code: "forbidden", message: t("Not from this app.") } }, { status: 403 });
  }
  return null;
}
