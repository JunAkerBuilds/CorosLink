"use client";
import { useState } from "react";
import { LinkButton } from "@/components/ui";
import type { IntervalsCard } from "@/data/coach";
import { msg, t } from "@/lib/i18n";
import { CardShell, Icon, ICONS, OUT, Stat } from "./CardShell";

const LEGEND: Record<IntervalsCard["measure"], string> = { time: msg("Rep time"), pace: msg("Rep pace"), speed: msg("Rep speed"), power: msg("Rep power") };

/** The reps of one session: a bar each, taller for harder, its time or pace under it and its peak heart rate over it. */
export function Intervals({ card }: { card: IntervalsCard }) {
  const n = card.reps.length;
  const [picked, setPicked] = useState<number | null>(null);
  const efforts = card.reps.map((r) => r.effort);
  const lo = Math.min(...efforts), hi = Math.max(...efforts);
  // The slowest rep still stands a third of the way up, so every bar can be seen and compared.
  const height = (e: number) => (hi > lo ? 0.34 + (0.66 * (e - lo)) / (hi - lo) : 0.8);
  const shown = picked === null ? null : card.reps[picked];
  const step = (by: number) => setPicked((p) => Math.max(0, Math.min(n - 1, (p ?? (by > 0 ? -1 : n)) + by)));
  const columns = { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` };
  return (
    <CardShell id={card.id} hue="rose" icon={ICONS.intervals} eyebrow={card.eyebrow} title={card.title} read={card.read}
      actions={<LinkButton href={`/activities/${encodeURIComponent(card.activityId)}`} className="co-sm">{t("Open activity")}<Icon d={OUT} size={14} width={2.2} /></LinkButton>}>
      <div className="cc-body">
        <div className="cc-stats">{card.stats.map((s) => <Stat key={s.label} stat={s} />)}</div>
        <div className="cc-chart">
          <div className="cc-legend">
            <span><span><i aria-hidden="true" style={{ background: "var(--h-rose)" }} />{t(LEGEND[card.measure])}</span></span>
            <span aria-live="polite">
              {shown && picked !== null
                ? <><span>{t("Rep {n}", { n: picked + 1 })}</span><span>{shown.label}</span>{shown.peakHr !== undefined ? <span style={{ color: "var(--h-rose-ink)" }}>{t("peak {hr} bpm", { hr: shown.peakHr })}</span> : null}</>
                : <span style={{ color: "var(--muted)", fontWeight: 400 }}>{t("Peak heart rate per rep")}</span>}
            </span>
          </div>
          {/* Each rep keeps its time to the hundredth: with many reps the chart scrolls sideways rather than squeeze them. */}
          <div className="cc-plotwrap"><div style={{ minWidth: n * 58 }}>
            <div className="cc-reps" role="group" tabIndex={0} aria-label={`${card.chartLabel}. ${t("Left and right arrows move from rep to rep.")}`}
              onKeyDown={(e) => { const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (by) { e.preventDefault(); step(by); } }}
              onMouseLeave={() => setPicked(null)} onBlur={() => setPicked(null)}>
              <ol style={columns}>
                {card.reps.map((r, k) => (
                  <li key={k} data-picked={picked === k || undefined} onMouseEnter={() => setPicked(k)}
                    aria-label={r.peakHr !== undefined ? t("Rep {n}: {value}, peak {hr} bpm", { n: k + 1, value: r.label, hr: r.peakHr }) : t("Rep {n}: {value}", { n: k + 1, value: r.label })}>
                    <span aria-hidden="true">{r.peakHr ?? ""}</span>
                    <i aria-hidden="true" style={{ height: `calc((100% - 18px) * ${height(r.effort).toFixed(4)})` }} />
                  </li>
                ))}
              </ol>
              <div aria-hidden="true" className="cc-rep-labels" style={columns}>{card.reps.map((r, k) => <span key={k}>{r.label}</span>)}</div>
            </div>
          </div></div>
        </div>
      </div>
    </CardShell>
  );
}
