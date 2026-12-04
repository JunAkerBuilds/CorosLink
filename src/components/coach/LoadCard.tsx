"use client";
import { useState, type KeyboardEvent } from "react";
import { LinkButton } from "@/components/ui";
import type { LoadCard } from "@/data/coach";
import { addDays, shortDay } from "@/lib/calendar";
import { extent, indexAt, linePath } from "@/lib/chart";
import { formOf, weekLabels } from "@/lib/coach/loadShape";
import { t } from "@/lib/i18n";
import { CardShell, Icon, ICONS, inkVar, OUT, Stat, tint } from "./CardShell";

const W = 600, H = 150;

/** Signed, to one decimal: "+9", "−2.5". */
const signed = (v: number) => { const r = Math.round(v * 10) / 10; return r > 0 ? `+${r}` : r < 0 ? `−${-r}` : "0"; };

/** Fitness and fatigue as lines, form (fitness − fatigue) as a filled area about zero, with a readout per day. */
export function Load({ card }: { card: LoadCard }) {
  const n = card.fitness.length, last = n - 1;
  const [picked, setPicked] = useState<number | null>(null);
  const i = Math.min(picked ?? last, last);
  const form = card.fitness.map((v, k) => formOf(v, card.fatigue[k]));
  const [lo, hi] = extent([0, ...card.fitness, ...card.fatigue, ...form], 4);
  const yOf = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const pct = (v: number) => `${((yOf(v) / H) * 100).toFixed(2)}%`;
  const x = (k: number) => `${(last ? (k / last) * 100 : 0).toFixed(2)}%`;
  const zero = yOf(0).toFixed(1);
  const formLine = linePath(form, W, H, lo, hi);
  const change = card.fitness[last] - card.fitness[0];
  const stats = [
    { label: t("Fitness"), value: String(card.fitness[last]), unit: signed(change), hue: "cyan" as const },
    { label: t("Fatigue"), value: String(card.fatigue[last]), hue: "rose" as const },
    { label: t("Load ratio"), value: card.ratio != null ? String(card.ratio) : "—", unit: card.ratioStatus },
  ];
  const day = addDays(card.firstDay, i);
  const step = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    setPicked(Math.max(0, Math.min(last, i + d)));
  };
  return (
    <CardShell id={card.id} hue="cyan" icon={ICONS.trend} eyebrow={card.eyebrow} title={card.title} read={card.read}
      actions={<LinkButton href="/" className="co-sm">{t("Open Training")}<Icon d={OUT} size={14} width={2.2} /></LinkButton>}>
      <div className="cc-body">
        <div className="cc-load-stats">{stats.map((s) => <Stat key={s.label} stat={s} />)}</div>
        <div className="cc-chart">
          <div className="cc-legend">
            <span>
              <span><i data-line style={{ background: "var(--h-cyan)" }} />{t("Fitness")}</span>
              <span><i data-line style={{ background: "var(--h-rose)" }} />{t("Fatigue")}</span>
              <span><i style={{ background: tint("mint", 30) }} />{t("Form")}</span>
            </span>
            <span aria-live="polite" className="cc-load-read">
              <span>{shortDay(day)}</span>
              <span style={{ color: inkVar("cyan") }}>{card.fitness[i]}</span>
              <span style={{ color: inkVar("rose") }}>{card.fatigue[i]}</span>
              <span style={{ color: inkVar("mint") }}>{t("Form {value}", { value: signed(form[i]) })}</span>
            </span>
          </div>
          <div className="cc-plot" style={{ height: H }} role="group" tabIndex={0}
            aria-label={t("Fitness, fatigue and form day by day. Left and right arrows move the reading.")}
            onMouseMove={(e) => setPicked(indexAt(e.clientX, e.currentTarget.getBoundingClientRect(), n))}
            onMouseLeave={() => setPicked(null)}
            onKeyDown={step}>
            <svg role="img" width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ overflow: "visible" }}
              aria-label={t("Fitness from {from} to {to}, fatigue from {fatigueFrom} to {fatigueTo}, form {form} on the last day", { from: card.fitness[0], to: card.fitness[last], fatigueFrom: card.fatigue[0], fatigueTo: card.fatigue[last], form: signed(form[last]) })}>
              <path d={`${formLine} L${W} ${zero} L0 ${zero} Z`} style={{ fill: tint("mint", 22) }} />
              <line x1="0" x2={W} y1={zero} y2={zero} className="cc-load-zero" />
              <path d={linePath(card.fatigue, W, H, lo, hi)} fill="none" style={{ stroke: "var(--h-rose)", strokeWidth: 2, vectorEffect: "non-scaling-stroke", strokeLinejoin: "round" }} />
              <path d={linePath(card.fitness, W, H, lo, hi)} fill="none" style={{ stroke: "var(--h-cyan)", strokeWidth: 2.5, vectorEffect: "non-scaling-stroke", strokeLinejoin: "round" }} />
            </svg>
            <span aria-hidden="true" className="cc-cursor" style={{ left: x(i) }} />
            <span aria-hidden="true" className="cc-dot" data-ring style={{ left: x(i), top: pct(card.fatigue[i]), borderColor: "var(--h-rose)" }} />
            <span aria-hidden="true" className="cc-dot" data-ring style={{ left: x(i), top: pct(card.fitness[i]), borderColor: "var(--h-cyan)" }} />
          </div>
          <div aria-hidden="true" className="cc-load-weeks">
            {weekLabels(card.firstDay, n).map((w) => <span key={w.at} style={{ left: x(w.at) }}>{w.label}</span>)}
          </div>
        </div>
      </div>
    </CardShell>
  );
}
