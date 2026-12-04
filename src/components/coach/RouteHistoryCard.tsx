"use client";
import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { Button, Segmented } from "@/components/ui";
import type { RouteRun, RoutesCard } from "@/data/coachRoutes";
import { msg, t } from "@/lib/i18n";
import { CardShell, ICONS } from "./CardShell";
import { useThread } from "./thread";

type Measure = "pace" | "beat";
const MEASURES = [{ value: "pace", label: msg("Pace") }, { value: "beat", label: msg("Efficiency") }] as const;

const value = (r: RouteRun, m: Measure) => (m === "beat" ? r.perBeat : r.mps);
const beat = (r: RouteRun) => (r.perBeat === undefined ? null : t("{value} m/beat", { value: r.perBeat.toFixed(4) }));

/** Where each run sits across the chart, by its date, as a share of the width (with room for the dots at the ends). */
export function timeShares(runs: readonly { at: number }[]): number[] {
  if (!runs.length) return [];
  const first = runs[0].at, span = runs[runs.length - 1].at - first;
  return runs.map((r, i) => 0.03 + 0.94 * (span > 0 ? (r.at - first) / span : runs.length > 1 ? i / (runs.length - 1) : 0.5));
}

/** The straight line that fits the dots best, as [start, end] values over the shares; null for fewer than two. */
export function fitLine(xs: readonly number[], ys: readonly number[]): [number, number] | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
  const d = n * sxx - sx * sx;
  if (!d) return null;
  const slope = (n * sxy - sx * sy) / d, at0 = (sy - slope * sx) / n;
  return [at0 + slope * xs[0], at0 + slope * xs[n - 1]];
}

/* ───────────── Route history ───────────── */

export function RouteHistory({ card }: { card: RoutesCard }) {
  const thread = useThread();
  const canBeat = card.runs.filter((r) => r.perBeat !== undefined).length >= 2;
  const [measure, setMeasure] = useState<Measure>("pace");
  const m: Measure = canBeat ? measure : "pace";
  const runs = card.runs.filter((r) => value(r, m) !== undefined);
  const n = runs.length;
  const given = Math.max(0, runs.findIndex((r) => r.given));
  const [picked, setPicked] = useState<number | null>(null);
  const i = Math.min(picked ?? given, n - 1);
  const xs = timeShares(runs), ys = runs.map((r) => value(r, m)!);
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const yShare = (v: number) => 0.1 + 0.8 * (1 - (v - lo) / span);
  const pct = (s: number) => `${(s * 100).toFixed(2)}%`;
  const fit = fitLine(xs, ys);
  const at = runs[i];
  const newest = card.runs[card.runs.length - 1], previous = card.runs[card.runs.length - 2];
  const listed = card.runs.filter((r) => r.listed).reverse();

  const pick = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const s = (e.clientX - box.left) / box.width;
    let best = 0;
    xs.forEach((x, k) => { if (Math.abs(x - s) < Math.abs(xs[best] - s)) best = k; });
    setPicked(best);
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    setPicked(Math.max(0, Math.min(n - 1, i + step)));
  };

  return (
    <CardShell id={card.id} hue="coral" icon={ICONS.route} eyebrow={card.eyebrow} title={card.title} read={card.read}
      head={canBeat ? <Segmented small label={t("Measure")} options={MEASURES.map((o) => ({ ...o, label: t(o.label) }))} value={measure} onChange={(v) => { setMeasure(v); setPicked(null); }} /> : undefined}
      actions={newest && previous ? (
        <Button className="co-sm" disabled={thread.busy}
          onClick={() => thread.send(t("Compare my {after} with the one on {before} on this route.", { after: newest.label, before: previous.label }))}>
          {t("Compare two")}
        </Button>
      ) : undefined}>
      <div className="cc-body">
        {at ? (
          <span className="cc-rh-readout" aria-live="polite">
            <span>{at.label}</span>
            <span style={{ color: "var(--h-coral-ink)" }}>{m === "beat" ? beat(at) : at.paceText}</span>
            {at.hr !== undefined ? <span className="muted">{t("{hr} bpm", { hr: at.hr })}</span> : null}
            {m === "pace" && at.perBeat !== undefined ? <span className="muted">{beat(at)}</span> : null}
            {at.given ? <span className="muted">{t("this one")}</span> : null}
          </span>
        ) : null}
        <div className="cc-plot cc-rh-plot" role="group" tabIndex={0}
          aria-label={t("{chart}. Left and right arrows move the reading.", { chart: card.chartLabel })}
          onMouseMove={pick} onMouseLeave={() => setPicked(null)} onKeyDown={key}>
          {fit ? (
            <svg aria-hidden="true" width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
              <path d={`M${xs[0] * 100} ${yShare(fit[0]) * 100}L${xs[n - 1] * 100} ${yShare(fit[1]) * 100}`} className="cc-rh-fit" />
            </svg>
          ) : null}
          {runs.map((r, k) => (
            <span key={r.id} aria-hidden="true" className="cc-dot cc-rh-dot" data-given={r.given || undefined} data-marked={r.given || undefined}
              style={{ left: pct(xs[k]), top: pct(yShare(ys[k])) }} />
          ))}
          {at ? <span aria-hidden="true" className="cc-cursor" style={{ left: pct(xs[i]) }} /> : null}
          {at ? <span aria-hidden="true" className="cc-dot" data-ring style={{ left: pct(xs[i]), top: pct(yShare(ys[i])), borderColor: "var(--h-coral)" }} /> : null}
        </div>
        <div aria-hidden="true" className="cc-rh-ends">
          <span>{runs[0]?.label}</span>
          <span>{m === "beat" ? t("Metres per heartbeat, higher is better") : t("Faster is higher")}</span>
          <span>{runs[n - 1]?.label}</span>
        </div>
        <ul className="cc-rh-list" aria-label={t("The ones that matter")}>
          {listed.map((r) => (
            <li key={r.id}>
              <span>{r.label}{r.given ? <span className="muted"> · {t("this one")}</span> : null}</span>
              <span className="num">{r.paceText}</span>
              <span className="muted">{r.hr !== undefined ? t("{hr} bpm", { hr: r.hr }) : "—"}</span>
              <span>{r.best ? <span className="cc-rh-chip">{t("best")}</span> : null}</span>
            </li>
          ))}
        </ul>
      </div>
    </CardShell>
  );
}
