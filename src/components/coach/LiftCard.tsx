"use client";
import { useState, type KeyboardEvent } from "react";
import { LinkButton } from "@/components/ui";
import type { CoachHue, LiftRow, LiftsCard } from "@/data/coach";
import { dayMonth, shortDay } from "@/lib/calendar";
import { extent, indexAt, linePath } from "@/lib/chart";
import { t } from "@/lib/i18n";
import { CardShell, Icon, ICONS, inkVar, OUT, Stat, tint } from "./CardShell";

const HUE: CoachHue = "pink";

/** "102.5 kg", or for a bodyweight lift the load added: "+12 kg". */
const kgText = (v: number, added?: true) => `${added ? "+" : ""}${v} kg`;
const pctText = (p: number) => `${p > 0 ? "+" : p < 0 ? "−" : "±"}${Math.abs(p)}%`;

function Change({ pct }: { pct?: number }) {
  if (pct === undefined) return <span className="cc-lift-chip muted">{t("1 session")}</span>;
  const hue: CoachHue | null = pct > 0 ? "mint" : pct < 0 ? "coral" : null;
  return <span className="cc-lift-chip" style={hue ? { background: tint(hue), color: inkVar(hue) } : undefined}>{pctText(pct)}</span>;
}

/** Lift progress: a row per lift with its estimated one-rep max over the sessions, or one lift as a bigger chart. */
export function LiftProgress({ card }: { card: LiftsCard }) {
  const added = card.rows.some((r) => r.added);
  return (
    <CardShell id={card.id} hue={HUE} icon={ICONS.dumbbell} eyebrow={card.eyebrow} title={card.title} read={card.read}
      actions={<LinkButton href={card.href} className="co-sm">{t("Open Strength")}<Icon d={OUT} size={14} width={2.2} /></LinkButton>}>
      <div className="cc-body">
        {card.focus && card.rows[0] ? <Focus row={card.rows[0]} /> : (
          <ul className="cc-lifts">
            {card.rows.map((r) => (
              <li key={r.name} className="cc-lift">
                <span>{r.name}<small className="muted">{r.sessions === 1 ? t("1 session") : t("{n} sessions", { n: r.sessions })}</small></span>
                <Spark values={r.values} />
                <span className="num">{kgText(r.values[r.values.length - 1], r.added)}</span>
                <Change pct={r.changePct} />
              </li>
            ))}
          </ul>
        )}
        <p className="cc-lift-note muted">
          {t("Estimated one-rep max (Epley) from each session's sets of 1 to 12 reps; warm-ups left out.")}
          {added ? ` ${t("Bodyweight lifts show the heaviest load added.")}` : null}
        </p>
      </div>
    </CardShell>
  );
}

function Spark({ values }: { values: number[] }) {
  const [lo, hi] = extent(values);
  return (
    <svg aria-hidden="true" width="72" height="22" viewBox="0 0 72 22" className="cc-lift-spark">
      {values.length > 1
        ? <path d={linePath(values, 68, 18, lo, hi)} transform="translate(2 2)" fill="none" style={{ stroke: `var(--h-${HUE})`, strokeWidth: 2, strokeLinejoin: "round", strokeLinecap: "round" }} />
        : <circle cx="36" cy="11" r="3" style={{ fill: `var(--h-${HUE})` }} />}
    </svg>
  );
}

function stepKey(e: KeyboardEvent, index: number, count: number, set: (i: number) => void) {
  const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
  if (!step) return;
  e.preventDefault();
  set(Math.max(0, Math.min(count - 1, index + step)));
}

/** One lift, session by session, with a readout of the session under the pointer. */
function Focus({ row }: { row: LiftRow }) {
  const [picked, setPicked] = useState<number | null>(null);
  const n = row.values.length, last = n - 1, i = Math.min(picked ?? last, last);
  const [lo, hi] = extent(row.values, Math.max(1, (Math.max(...row.values) - Math.min(...row.values)) * 0.15));
  const y = (v: number) => `${((1 - (v - lo) / (hi - lo || 1)) * 100).toFixed(2)}%`;
  const x = (k: number) => `${(last ? (k / last) * 100 : 50).toFixed(2)}%`;
  const best = Math.max(...row.values);
  const stats = [
    { label: row.added ? t("Added, latest") : t("Est. 1RM, latest"), value: kgText(row.values[last], row.added), hue: HUE },
    { label: t("First"), value: kgText(row.values[0], row.added) },
    { label: t("Best"), value: kgText(best, row.added) },
    { label: t("Sessions"), value: String(row.sessions) },
  ];
  const ticks = n > 1 ? [...new Set([0, Math.round(last / 3), Math.round((2 * last) / 3), last])].map((k) => dayMonth(row.days[k])) : [dayMonth(row.days[0])];
  return (
    <>
      <div className="cc-lift-top">
        <div>{stats.map((s) => <Stat key={s.label} stat={s} />)}<Change pct={row.changePct} /></div>
        <span aria-live="polite">
          <span>{shortDay(row.days[i])}</span>
          <span style={{ color: inkVar(HUE) }}>{kgText(row.values[i], row.added)}</span>
          <span className="muted">{t("Top set {set}", { set: row.tops[i] })}</span>
        </span>
      </div>
      <div className="cc-plot" style={{ height: 150 }} role="group" tabIndex={0}
        aria-label={t("{lift} session by session. Left and right arrows move the reading.", { lift: row.name })}
        onMouseMove={(e) => setPicked(indexAt(e.clientX, e.currentTarget.getBoundingClientRect(), n))}
        onMouseLeave={() => setPicked(null)}
        onKeyDown={(e) => stepKey(e, i, n, setPicked)}>
        <svg role="img" width="100%" height="150" viewBox="0 0 600 150" preserveAspectRatio="none" style={{ overflow: "visible" }}
          aria-label={t("{lift} over {n} sessions, from {first} to {last}", { lift: row.name, n, first: kgText(row.values[0], row.added), last: kgText(row.values[last], row.added) })}>
          {n > 1 ? <path d={linePath(row.values, 600, 150, lo, hi)} fill="none" style={{ stroke: `var(--h-${HUE})`, strokeWidth: 2, vectorEffect: "non-scaling-stroke", strokeLinejoin: "round", strokeLinecap: "round" }} /> : null}
        </svg>
        {row.values.map((v, k) => <span key={k} aria-hidden="true" className="cc-dot cc-lift-dot" style={{ left: x(k), top: y(v), background: `var(--h-${HUE})` }} />)}
        <span aria-hidden="true" className="cc-cursor" style={{ left: x(i) }} />
        <span aria-hidden="true" className="cc-dot" data-ring style={{ left: x(i), top: y(row.values[i]), borderColor: `var(--h-${HUE})` }} />
      </div>
      <div aria-hidden="true" className="cc-ticks cc-lift-ticks">{ticks.map((tick, k) => <span key={k}>{tick}</span>)}</div>
    </>
  );
}
