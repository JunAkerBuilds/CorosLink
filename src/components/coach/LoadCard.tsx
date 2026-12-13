"use client";
import { useState, type KeyboardEvent } from "react";
import { LinkButton } from "@/components/ui";
import type { LoadCard } from "@/data/coach";
import { addDays, shortDay } from "@/lib/calendar";
import { extent, indexAt, linePath } from "@/lib/chart";
import { formOf, weekLabels } from "@/lib/coach/loadShape";
import { t } from "@/lib/i18n";
import { HeroShell, Icon, OUT } from "./CardShell";

const W = 600, H = 120;

/** Signed, to one decimal: "+9", "−2.5". */
const signed = (v: number) => { const r = Math.round(v * 10) / 10; return r > 0 ? `+${r}` : r < 0 ? `−${-r}` : "0"; };

const TREND = "M22 7 13.5 15.5 8.5 10.5 2 17M16 7h6v6";

/** Fitness number first, fitness and fatigue as lines with form about zero beside it (board CK3PerformanceDesk, "Training load"). */
export function Load({ card }: { card: LoadCard }) {
  const n = card.fitness.length, last = n - 1;
  const [picked, setPicked] = useState<number | null>(null);
  const i = Math.min(picked ?? last, last);
  const form = card.fitness.map((v, k) => formOf(v, card.fatigue[k]));
  // The picture is fitness and fatigue; form is a tile under it, so the lines get the whole height.
  const [lo, hi] = extent([...card.fitness, ...card.fatigue], 3);
  const yOf = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const pct = (v: number) => `${((yOf(v) / H) * 100).toFixed(2)}%`;
  const x = (k: number) => `${(last ? (k / last) * 100 : 0).toFixed(2)}%`;
  const change = card.fitness[last] - card.fitness[0];
  const weeks = Math.max(1, Math.round(n / 7));
  const day = addDays(card.firstDay, i);
  const step = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    setPicked(Math.max(0, Math.min(last, i + d)));
  };
  const picture = (
    <div className="cc-chart">
      <div className="cc-plot" style={{ height: H }} role="group" tabIndex={0}
        aria-label={t("Fitness, fatigue and form day by day. Left and right arrows move the reading.")}
        onMouseMove={(e) => setPicked(indexAt(e.clientX, e.currentTarget.getBoundingClientRect(), n))}
        onMouseLeave={() => setPicked(null)}
        onKeyDown={step}>
        <svg role="img" width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ overflow: "visible" }}
          aria-label={t("Fitness from {from} to {to}, fatigue from {fatigueFrom} to {fatigueTo}, form {form} on the last day", { from: card.fitness[0], to: card.fitness[last], fatigueFrom: card.fatigue[0], fatigueTo: card.fatigue[last], form: signed(form[last]) })}>
          <defs><linearGradient id="cc-fit-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--h-blue)" stopOpacity="0.22" /><stop offset="1" stopColor="var(--h-blue)" stopOpacity="0" /></linearGradient></defs>
          <path d={`${linePath(card.fitness, W, H, lo, hi)} L${W} ${H} L0 ${H} Z`} style={{ fill: "url(#cc-fit-fade)" }} />
          <path d={linePath(card.fatigue, W, H, lo, hi)} fill="none" style={{ stroke: "var(--h-pink)", strokeWidth: 2, vectorEffect: "non-scaling-stroke", strokeLinejoin: "round" }} />
          <path d={linePath(card.fitness, W, H, lo, hi)} fill="none" style={{ stroke: "var(--h-blue)", strokeWidth: 2.5, vectorEffect: "non-scaling-stroke", strokeLinejoin: "round" }} />
        </svg>
        {picked != null ? <span aria-hidden="true" className="cc-cursor" style={{ left: x(i) }} /> : null}
        <span aria-hidden="true" className="cc-dot" data-ring style={{ left: x(i), top: pct(card.fatigue[i]), borderColor: "var(--h-pink)" }} />
        <span aria-hidden="true" className="cc-dot" data-ring style={{ left: x(i), top: pct(card.fitness[i]), borderColor: "var(--h-blue)" }} />
      </div>
      <div aria-hidden="true" className="cc-load-weeks">
        {weekLabels(card.firstDay, n).map((w) => <span key={w.at} style={{ left: x(w.at) }}>{w.label}</span>)}
      </div>
      <div className="cc-legend">
        <span>
          <span><i data-line style={{ background: "var(--h-blue)" }} />{t("Fitness")}</span>
          <span><i data-line style={{ background: "var(--h-pink)" }} />{t("Fatigue")}</span>
        </span>
      </div>
    </div>
  );
  return (
    <HeroShell hue="blue" icon={TREND} label={t("Fitness")} aria={card.title}
      right={picked == null ? (weeks === 1 ? t("Last week") : t("Last {n} weeks", { n: weeks })) : shortDay(day)}
      value={String(card.fitness[i])}
      status={picked == null ? `${t("{change} in {n} weeks", { change: signed(change), n: weeks })}${card.ratioStatus ? ` · ${card.ratioStatus}` : ""}` : t("Form {value}", { value: signed(form[i]) })}
      statusHue={change >= 0 ? "mint" : "gold"}
      picture={picture}
      tiles={[
        { value: String(card.fatigue[i]), label: t("Fatigue"), hue: "pink" },
        { value: signed(form[i]), label: t("Form") },
        { value: card.ratio != null ? String(card.ratio) : "—", label: t("Load ratio") },
      ]}
      read={card.read}
      actions={<LinkButton href="/" className="co-sm">{t("Open Training")}<Icon d={OUT} size={14} width={2.2} /></LinkButton>} />
  );
}
