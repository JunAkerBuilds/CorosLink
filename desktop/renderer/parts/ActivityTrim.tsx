// Trimming a recorded activity on this computer (main: activities/trim.ts): on the activity's page, cut the start,
// end or a middle section of the recording. The live preview shows the kept route and recomputed figures; applying
// writes the trimmed activity and detail, keeping the original for Restore original.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { formatDistance, formatPaceValue, paceOver, paceUnit } from "@/lib/activities";
import { clock } from "@/lib/format";
import { t } from "@/lib/i18n";
import { distanceIn, distanceUnit, heightIn, heightUnit } from "@/lib/units";
import type { Activity, ActivityDetail } from "@/data/activities";
import { syncNow, useSyncRevision } from "@/data/sync";
import { ROUTE_BOX, activityFromNative, detailFromBody } from "@/data/sync/activities";
import { projectRoute, routeBounds } from "@/data/sync/geo";
import { trimActivity, trimRangeFromThousandths, type ActivityTrimAxis, type ActivityTrimRange } from "@/data/sync/activityTrim";
import type { ActivityDetailBody, NativeActivity } from "@/data/sync/native";
import "./activityTrim.css";

const ENDPOINT = "/api/desktop/activity-trim";

interface TrimStatus {
  found: boolean;
  trimmable: boolean;
  trimmed: boolean;
  hasOriginal: boolean;
  axis?: ActivityTrimAxis;
  trim?: ActivityTrimRange;
}

interface TrimData extends TrimStatus {
  activity: NativeActivity;
  detail?: ActivityDetailBody;
}

interface TrimState {
  from: number;
  to: number;
  cut: boolean;
  cutFrom: number;
  cutTo: number;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${ENDPOINT}${path}`, { cache: "no-store", headers: { "Content-Type": "application/json" }, ...init });
  const body = (await response.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!response.ok || !body) throw new Error(body?.error?.message ?? t("That didn't work."));
  return body;
}

const post = <T,>(path: string, body: unknown) => call<T>(path, { method: "POST", body: JSON.stringify(body) });
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/** Keeps the trim sliders ordered: a kept span of at least 1‰ and a cut inside it with both ends apart. */
function constrainTrim(t: TrimState, from: number, to: number): TrimState {
  const f = Math.max(0, Math.min(1000, Math.round(from)));
  const e = Math.max(f, Math.min(1000, Math.round(to)));
  let cutFrom = Math.max(f, Math.min(e, Math.round(t.cutFrom)));
  let cutTo = Math.max(f, Math.min(e, Math.round(t.cutTo)));
  if (e - f >= 2 && cutTo <= cutFrom) {
    const span = e - f;
    cutFrom = f + Math.floor(span / 3);
    cutTo = f + Math.floor((span * 2) / 3);
    if (cutTo <= cutFrom) { cutFrom = f; cutTo = f + 1; }
  }
  return { ...t, from: f, to: e, cutFrom, cutTo };
}

function initialTrim(spec: ActivityTrimRange | undefined): TrimState {
  if (!spec) return { from: 0, to: 1000, cut: false, cutFrom: 330, cutTo: 660 };
  const from = Math.round(clamp01(spec.from) * 1000);
  const to = Math.max(from + 1, Math.min(1000, Math.round(clamp01(spec.to) * 1000)));
  const base = constrainTrim({ from, to, cut: false, cutFrom: 0, cutTo: 0 }, from, to);
  if (!spec.cut) return base;
  const cutFrom = Math.round(clamp01(spec.cut.from) * 1000), cutTo = Math.round(clamp01(spec.cut.to) * 1000);
  return constrainTrim({ ...base, cut: true, cutFrom, cutTo }, base.from, base.to);
}

function routePoints(route: readonly { x: number; y: number }[] | null | undefined): string {
  return route ? route.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") : "";
}

interface PreviewResult {
  row: Activity | null;
  detail: ActivityDetail | null;
  ok: boolean;
  noop: boolean;
}

/** The trim button on an activity's page (in the map controls beside "Show the whole route"), and its dialog. */
export function ActivityTrimMenu({ id, variant = "default" }: { id: string; variant?: "map" | "default" }) {
  const revision = useSyncRevision(["activity", "activity.detail"]);
  const [status, setStatus] = useState<TrimStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<TrimData | null>(null);
  const [trim, setTrim] = useState<TrimState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void call<TrimStatus>(`?id=${encodeURIComponent(id)}`).then((s) => { if (live) setStatus(s); }, () => { if (live) setStatus(null); });
    return () => { live = false; };
  }, [id, revision]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const base = useMemo(() => {
    if (!data) return null;
    const row = activityFromNative(id, data.activity);
    if (!row) return null;
    return { row, detail: data.detail ? detailFromBody(row, data.detail) : null };
  }, [data, id]);

  const noop = !!trim && trim.from === 0 && trim.to === 1000 && (!trim.cut || trim.cutTo <= trim.cutFrom);
  const spec = useMemo(() => {
    if (!trim) return null;
    const cut = trim.cut && trim.cutTo > trim.cutFrom ? { from: trim.cutFrom, to: trim.cutTo } : undefined;
    return trimRangeFromThousandths(trim.from, trim.to, cut);
  }, [trim]);

  const preview = useMemo((): PreviewResult | null => {
    if (!data || !trim || !spec) return null;
    if (noop) return base ? { row: base.row, detail: base.detail, ok: true, noop: true } : null;
    const bodies = trimActivity(data.activity, data.detail, spec);
    if (!bodies) return { row: null, detail: null, ok: false, noop: false };
    const row = activityFromNative(id, bodies.activity);
    if (!row) return { row: null, detail: null, ok: false, noop: false };
    return { row, detail: detailFromBody(row, bodies.detail), ok: true, noop: false };
  }, [base, data, id, noop, spec, trim]);

  // Both lines stay in the original route's frame: the kept stretch is turquoise in place, the cut-away part grey.
  const originalRoute = base?.detail?.route ?? null;
  const originalBounds = useMemo(() => {
    if (!originalRoute) return null;
    const coordinates = originalRoute.flatMap((p) => (p.lat != null && p.lon != null ? [[p.lat, p.lon] as [number, number]] : []));
    return routeBounds(coordinates);
  }, [originalRoute]);
  const previewPath = useMemo(() => {
    const route = preview?.detail?.route;
    if (!route) return null;
    if (!originalBounds) return route;
    const coordinates = route.flatMap((p) => (p.lat != null && p.lon != null ? [[p.lat, p.lon] as [number, number]] : []));
    return projectRoute(coordinates, ROUTE_BOX.width, ROUTE_BOX.height, ROUTE_BOX.pad, undefined, originalBounds);
  }, [preview, originalBounds]);

  if (!status || (!status.trimmable && !status.hasOriginal)) return null;

  const openDialog = async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await call<TrimData>(`/data?id=${encodeURIComponent(id)}`);
      setData(d);
      setTrim(initialTrim(d.trim));
      setOpen(true);
    } catch (e) {
      setNotice(said(e));
    } finally {
      setLoading(false);
    }
  };

  const closeDialog = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
  };

  const axis = data?.axis ?? status.axis;
  const position = (pos: number): string => {
    if (!data) return "";
    const fraction = pos / 1000;
    const distanceM = data.activity.distanceMeters;
    if (axis === "distance" && distanceM != null && distanceM > 0) return `${distanceIn(distanceM * fraction).toFixed(2)} ${distanceUnit()}`;
    return clock(Math.round((data.activity.durationSeconds ?? 0) * fraction));
  };

  const apply = async () => {
    if (!preview?.ok || preview.noop || !spec || !data) return;
    setBusy(true);
    setError(null);
    try {
      const next = await post<TrimStatus>("/apply", { id, trim: spec });
      setStatus(next);
      setData((d) => (d ? { ...d, ...next } : d));
      await syncNow().catch(() => {});
      setOpen(false);
      setNotice(t("Trim saved."));
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!status.hasOriginal) return;
    setBusy(true);
    setError(null);
    try {
      const next = await post<TrimStatus>("/restore", { id });
      setStatus(next);
      setData((d) => (d ? { ...d, ...next } : d));
      await syncNow().catch(() => {});
      setOpen(false);
      setNotice(t("Original restored."));
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };

  const row = preview?.row ?? base?.row ?? null;
  const stats: { label: string; value: string }[] = [];
  if (row) {
    stats.push({ label: t("Distance"), value: row.distanceM != null ? formatDistance(row) : "—" });
    stats.push({ label: t("Time"), value: clock(Math.round(row.durationS)) });
    const pace = paceOver(row.sport, row.distanceM, row.durationS);
    const unit = paceUnit(row.sport);
    if (unit && pace != null) stats.push({ label: unit === "km/h" ? t("Avg speed") : t("Avg pace"), value: formatPaceValue(row.sport, pace) });
    if (row.avgHr != null) stats.push({ label: t("Avg heart rate"), value: `${row.avgHr} bpm` });
    if (row.elevationGainM != null) stats.push({ label: t("Elevation gain"), value: `${Math.round(heightIn(row.elevationGainM))} ${heightUnit()}` });
  }
  const canApply = !!preview?.ok && !preview.noop && !busy;
  const invalidTrim = !!preview && !preview.ok;
  // Kept on screen whether or not the trim has changed: hiding it made the dialog jump in height.
  const hint = invalidTrim
    ? t("That trim leaves nothing of the recording. Keep a little more.")
    : t("Move a handle to trim the start or end, or cut out a middle section.");

  const trigger = variant === "map" ? (
    <button type="button" className="ad-map-pill at-trim-pill" data-trimmed={status.trimmed || undefined}
      onClick={() => void openDialog()} disabled={loading || busy} aria-haspopup="dialog" title={status.trimmed ? t("Trimmed") : undefined}>
      {t("Trim activity")}
    </button>
  ) : (
    <>
      {status.trimmed ? <span className="at-badge">{t("Trimmed")}</span> : null}
      <Button variant="glass" onClick={() => void openDialog()} disabled={loading || busy} aria-haspopup="dialog">
        {t("Trim activity")}
      </Button>
    </>
  );

  return (
    <>
      {trigger}
      {open && data && trim ? (
        <Dialog className="at-dlg" title={t("Trim activity")} onClose={closeDialog} mayClose={() => !busy}>
          {() => (
            <div className="at-body">
              <p className="at-desc">{t("Trim the recording's start, end or a middle section. The original stays on this computer until you restore it.")}</p>
              {originalRoute || previewPath ? (
                <div className="at-map-wrap">
                  <svg className="at-map" viewBox="0 0 760 420" role="img" aria-label={t("Route preview")}>
                    {originalRoute ? <polyline className="at-map-orig" points={routePoints(originalRoute)} /> : null}
                    {previewPath ? <polyline className="at-map-new" points={routePoints(previewPath)} /> : null}
                  </svg>
                </div>
              ) : null}
              <div className="at-slider">
                <div><span>{t("Keep from")}</span><b>{position(trim.from)}</b></div>
                <input type="range" min={0} max={1000} step={1} value={trim.from} aria-label={t("Keep from")}
                  onChange={(e) => { const value = Number(e.target.value); setTrim((t) => (t ? constrainTrim(t, Math.min(value, t.to - 1), t.to) : t)); }} />
              </div>
              <div className="at-slider">
                <div><span>{t("Keep to")}</span><b>{position(trim.to)}</b></div>
                <input type="range" min={0} max={1000} step={1} value={trim.to} aria-label={t("Keep to")}
                  onChange={(e) => { const value = Number(e.target.value); setTrim((t) => (t ? constrainTrim(t, t.from, Math.max(value, t.from + 1)) : t)); }} />
              </div>
              <label className="at-check">
                <input type="checkbox" checked={trim.cut} disabled={trim.to - trim.from < 2}
                  onChange={(e) => { const cut = e.target.checked; setTrim((t) => (t ? constrainTrim({ ...t, cut }, t.from, t.to) : t)); }} />
                {t("Cut out a middle section")}
              </label>
              {trim.cut && trim.to - trim.from >= 2 ? (
                <>
                  <div className="at-slider">
                    <div><span>{t("Cut from")}</span><b>{position(trim.cutFrom)}</b></div>
                    <input type="range" min={0} max={1000} step={1} value={trim.cutFrom} aria-label={t("Cut from")}
                      onChange={(e) => { const value = Number(e.target.value); setTrim((t) => (t ? { ...t, cutFrom: Math.max(t.from, Math.min(t.cutTo - 1, value)) } : t)); }} />
                  </div>
                  <div className="at-slider">
                    <div><span>{t("Cut to")}</span><b>{position(trim.cutTo)}</b></div>
                    <input type="range" min={0} max={1000} step={1} value={trim.cutTo} aria-label={t("Cut to")}
                      onChange={(e) => { const value = Number(e.target.value); setTrim((t) => (t ? { ...t, cutTo: Math.min(t.to, Math.max(t.cutFrom + 1, value)) } : t)); }} />
                  </div>
                </>
              ) : null}
              <div className="at-stats" aria-live="polite">
                {stats.map((s) => <div key={s.label} className="at-stat"><span>{s.label}</span><b>{s.value}</b></div>)}
              </div>
              <p className="at-hint" data-bad={invalidTrim || undefined}>{hint}</p>
              {error ? <p className="at-error" role="alert">{error}</p> : null}
              <div className="at-foot">
                {data.hasOriginal && data.trimmed ? (
                  <Button variant="glass" onClick={() => void restore()} disabled={busy}>{t("Restore original")}</Button>
                ) : null}
                <Button variant="glass" onClick={() => { setTrim(initialTrim(undefined)); setError(null); }} disabled={busy}>{t("Reset")}</Button>
                <span className="at-grow" />
                <Button variant="glass" onClick={closeDialog} disabled={busy}>{t("Cancel")}</Button>
                <Button variant="primary" onClick={() => void apply()} disabled={!canApply}>{t("Apply trim")}</Button>
              </div>
            </div>
          )}
        </Dialog>
      ) : null}
      {notice ? (
        <div className="at-note" role="status">
          <span>{notice}</span>
          <button type="button" aria-label={t("Dismiss")} onClick={() => setNotice(null)}>×</button>
        </div>
      ) : null}
    </>
  );
}
