"use client";
import { useState, type KeyboardEvent } from "react";
import { LinkButton } from "@/components/ui";
import type { TrainingTrendCard } from "@/data/coach";
import { extent, indexAt, linePath } from "@/lib/chart";
import { shareOf } from "@/lib/coach";
import { t } from "@/lib/i18n";
import { CardShell, Icon, ICONS, OUT, Stat } from "./CardShell";

/** A read_trend metric per week, month or year: no usual range, the first and last period and the change. */
export function TrainingTrend({ card }: { card: TrainingTrendCard }) {
  const { periods, shown, group, change, better, invert } = card.training;
  const [picked, setPicked] = useState<number | null>(null);
  const n = card.values.length, last = n - 1;
  const i = Math.min(picked ?? last, last);
  // A pace draws upside down, so faster is up.
  const drawn = invert ? card.values.map((v) => -v) : card.values;
  const [mn, mx] = extent(drawn), pad = (mx - mn) * 0.12;
  const lo = mn - pad, hi = mx + pad;
  const y = (v: number) => `${((1 - shareOf(v, lo, hi)) * 100).toFixed(2)}%`;
  const x = (k: number) => `${(last ? (k / last) * 100 : 0).toFixed(2)}%`;
  const top = drawn.indexOf(mx), bottom = drawn.indexOf(mn);
  const label = (k: number) => (group === "week" ? t("Week of {day}", { day: periods[k] }) : periods[k]);
  const stats = [
    { label: label(0), value: shown[0], unit: card.unit },
    { label: label(last), value: shown[last], unit: card.unit, hue: "mint" as const },
    { label: t("Change"), value: change, hue: better === undefined ? undefined : better ? ("mint" as const) : ("coral" as const) },
  ];
  const ticks = [...new Set([0, 1, 2, 3].map((k) => Math.round((last * k) / 3)))];
  const step = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    setPicked(Math.max(0, Math.min(last, i + d)));
  };
  return (
    <CardShell id={card.id} hue="mint" icon={ICONS.trend} eyebrow={card.eyebrow} title={card.title} read={card.read}
      actions={<LinkButton href={card.href} className="co-sm">{card.hrefLabel}<Icon d={OUT} size={14} width={2.2} /></LinkButton>}>
      <div className="cc-body">
        <div className="cc-trend-top">
          <div>{stats.map((s) => <Stat key={s.label} stat={s} />)}</div>
          <span aria-live="polite">
            <span>{label(i)}</span>
            <span style={{ color: "var(--h-mint-ink)" }}>{shown[i]} {card.unit}</span>
          </span>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <div className="cc-plot" style={{ flex: 1, minWidth: 0, height: 150 }} role="group" tabIndex={0}
            aria-label={t("{metric} {by}. Left and right arrows move the reading.", { metric: card.metric, by: group === "week" ? t("by week") : group === "month" ? t("by month") : t("by year") })}
            onMouseMove={(e) => setPicked(indexAt(e.clientX, e.currentTarget.getBoundingClientRect(), n))}
            onMouseLeave={() => setPicked(null)}
            onKeyDown={step}>
            <svg role="img" width="100%" height="150" viewBox="0 0 600 150" preserveAspectRatio="none" style={{ overflow: "visible" }}
              aria-label={t("{metric} from {first} to {last}: {from} to {to} {unit}, {change}", { metric: card.metric, first: label(0), last: label(last), from: shown[0], to: shown[last], unit: card.unit, change })}>
              <path d={linePath(drawn, 600, 150, lo, hi)} fill="none" style={{ stroke: "var(--h-mint)", strokeWidth: 2, vectorEffect: "non-scaling-stroke", strokeLinejoin: "round", strokeLinecap: "round" }} />
            </svg>
            <span aria-hidden="true" className="cc-dot" style={{ left: x(last), top: y(drawn[last]), background: "var(--h-mint)" }} />
            <span aria-hidden="true" className="cc-cursor" style={{ left: x(i) }} />
            <span aria-hidden="true" className="cc-dot" data-ring style={{ left: x(i), top: y(drawn[i]), borderColor: "var(--h-mint)" }} />
          </div>
          <div aria-hidden="true" className="cc-axis" data-wide>
            <span style={{ top: y(mx) }}>{shown[top]}</span>
            {bottom !== top ? <span style={{ top: y(mn) }}>{shown[bottom]}</span> : null}
          </div>
        </div>
        <div aria-hidden="true" className="cc-ticks" data-wide>{ticks.map((k) => <span key={k}>{periods[k]}</span>)}</div>
      </div>
    </CardShell>
  );
}
