"use client";
// Compare two pool swims: the main set rep by rep, every set beside its twin, and the mix of strokes.
import { useMemo } from "react";
import { Card } from "@/components/ui";
import type { Stroke, SwimData } from "@/data/activities";
import { swimNumbers, swimSets, swimSetText, type SwimSet } from "@/lib/activityDetail";
import { change, mainSwimSet, matchSwimSets, repSpread } from "@/lib/compare";
import { clock, thousands } from "@/lib/format";
import { msg, t, tx } from "@/lib/i18n";
import { swimIn, swimUnit } from "@/lib/units";
import { dayOf, secondsText, type Pair } from "./model";
import { ChangeChip, MiddleBar, Section, Swatch } from "./parts";

const STROKE_NAME: Record<Stroke, string> = {
  Freestyle: msg("Freestyle"), Breaststroke: msg("Breaststroke"), Backstroke: msg("Backstroke"), Butterfly: msg("Butterfly"), Medley: msg("Medley"), Drill: msg("Drill"),
};
const STROKE_HUE: Record<Stroke, string> = { Freestyle: "var(--sport-swim)", Breaststroke: "var(--h-violet)", Backstroke: "var(--h-gold)", Butterfly: "var(--h-coral)", Medley: "var(--h-pink)", Drill: "var(--dim)" };

/** Both swims' sets, worked out once: each side's, the main set's place, and the sets lined up. */
export function useSwimSets(a: SwimData | null | undefined, b: SwimData | null | undefined) {
  return useMemo(() => {
    if (!a?.lengths.length || !b?.lengths.length) return null;
    const now = swimSets(a), was = swimSets(b);
    const pairs = matchSwimSets(now, was);
    const main = mainSwimSet(now);
    const mainPair = main >= 0 ? pairs.find((x) => x.now === now[main] && x.alike) ?? null : null;
    return { now, was, pairs, main: mainPair };
  }, [a, b]);
}

const shortRep = (s: number) => clock(Math.round(s));

/** The main set: each rep beside the same rep of the other swim, higher being faster. */
export function MainSetCard({ p, now, was, style }: { p: Pair; now: SwimSet; was: SwimSet; style?: React.CSSProperties }) {
  const reps = Math.min(now.reps.length, was.reps.length);
  const all = [...now.reps.slice(0, reps), ...was.reps.slice(0, reps)].map((r) => r.seconds);
  const lo = Math.min(...all) - 1.5, hi = Math.max(...all) + 1.5;
  const W = 640, H = 150, x = (i: number) => (reps === 1 ? W / 2 : 24 + (i / (reps - 1)) * (W - 48)), y = (s: number) => ((s - lo) / (hi - lo || 1)) * H;
  const title = swimSetText(now).title;
  const avg = change(now.avgRepS, was.avgRepS, "lower", 0.25);
  const last2 = (set: SwimSet) => { const r = set.reps.slice(-2); return r.reduce((s, x) => s + x.seconds, 0) / Math.max(1, r.length); };
  const first2 = (set: SwimSet) => { const r = set.reps.slice(0, 2); return r.reduce((s, x) => s + x.seconds, 0) / Math.max(1, r.length); };
  const fade = (set: SwimSet) => last2(set) - first2(set);
  return (
    <Card aria-label={t("Main set")} className="ad-pad" style={style}>
      <div className="ad-between">
        <h2 className="h2">{t("Main set, {set}", { set: title })}</h2>
        <span className="cmp-legend"><span><Swatch side="this" />{dayOf(p.a)}</span><span><Swatch side="other" />{dayOf(p.b)}</span></span>
      </div>
      <div className="cmp-mainset">
        <div className="cmp-mainset-figs">
          <span><small>{t("Average")}</small><b className="num cmp-huge-s">{shortRep(now.avgRepS)}</b><small>{t("was {value}", { value: shortRep(was.avgRepS) })} · <ChangeChip change={avg} words={avg.winner === "same" ? t("Same") : avg.diff < 0 ? t("{amount} faster", { amount: `${Math.abs(avg.diff).toFixed(1)} s` }) : t("{amount} slower", { amount: `${Math.abs(avg.diff).toFixed(1)} s` })} /></small></span>
          <span><small>{t("Spread, fastest to slowest")}</small><b className="num">{secondsText(repSpread(now))}</b><small>{t("was {value}", { value: secondsText(repSpread(was)) })}</small></span>
          <span><small>{t("Last two reps")}</small><b>{fade(now) <= 1 ? t("Held") : t("{amount} slower", { amount: secondsText(fade(now)) })}</b><small>{fade(was) > 1 ? t("On {day} you faded to {time}", { day: dayOf(p.b), time: shortRep(last2(was)) }) : t("On {day} you held too", { day: dayOf(p.b) })}</small></span>
        </div>
        <div className="cmp-reps">
          <svg role="img" aria-label={t("Main set")} width="100%" height={H + 16} viewBox={`0 -8 ${W} ${H + 16}`} preserveAspectRatio="none">
            {Array.from({ length: reps }, (_, i) => {
              const a = now.reps[i].seconds, b = was.reps[i].seconds;
              return (
                <g key={i}>
                  <path d={`M${x(i)} ${y(a)}V${y(b)}`} style={{ stroke: a < b ? "var(--cmp-this)" : "var(--dim)", strokeWidth: 2.5, vectorEffect: "non-scaling-stroke" }} />
                  <circle cx={x(i)} cy={y(b)} r={5} style={{ fill: "var(--page)", stroke: "var(--dim)", strokeWidth: 2, strokeDasharray: "3 2", vectorEffect: "non-scaling-stroke" }} />
                  <circle cx={x(i)} cy={y(a)} r={6} style={{ fill: "var(--cmp-this)", stroke: "var(--page)", strokeWidth: 2, vectorEffect: "non-scaling-stroke" }} />
                </g>
              );
            })}
          </svg>
          <div className="cmp-rep-row" style={{ gridTemplateColumns: `repeat(${reps}, minmax(0, 1fr))` }}>
            {Array.from({ length: reps }, (_, i) => <span key={i}><small>{t("Rep {n}", { n: i + 1 })}</small><b className="num">{shortRep(now.reps[i].seconds)}</b><small className="num">{shortRep(was.reps[i].seconds)}</small></span>)}
          </div>
        </div>
      </div>
      <p className="ad-text">{t("Higher is faster.")}</p>
    </Card>
  );
}

/** Every set beside the other swim's of the same reps, distance and stroke. */
export function SetsCard({ p, pairs, style }: { p: Pair; pairs: ReturnType<typeof matchSwimSets>; style?: React.CSSProperties }) {
  const time = (s: SwimSet) => (s.reps.length > 1 ? s.avgRepS : s.seconds);
  const most = Math.max(1, ...pairs.filter((x) => x.alike && x.now && x.was).map((x) => Math.abs(time(x.now!) - time(x.was!))));
  const grid = { gridTemplateColumns: "minmax(150px, 2fr) minmax(64px, 1fr) minmax(64px, 1fr) minmax(96px, 1fr) minmax(100px, 1fr)" };
  return (
    <Card aria-label={t("Set by set")} className="ad-table" style={style}>
      <div className="ad-head"><h2 className="h2">{t("Set by set")}</h2><span className="ad-sub">{t("Matched by what you swam")}</span></div>
      <div role="table" aria-label={t("Set by set")} style={{ minWidth: 520 }}>
        <div className="ad-th" role="row" style={grid}>
          <span role="columnheader">{t("Set")}</span><span role="columnheader" className="ad-r">{dayOf(p.a)}</span><span role="columnheader" className="ad-r">{dayOf(p.b)}</span>
          <span role="columnheader" className="cmp-mid-head">{t("Slower · faster")}</span><span role="columnheader" className="ad-r">{tx("difference", "Change")}</span>
        </div>
        {pairs.map((x, i) => {
          const set = x.now ?? x.was!;
          const text = swimSetText(set);
          const d = x.now && x.was ? time(x.now) - time(x.was) : 0;
          const c = x.alike && x.now && x.was ? change(time(x.now), time(x.was), "lower", 0.25) : null;
          return (
            <div key={i} className="ad-tr" role="row" style={{ ...grid, minHeight: 48 }}>
              <span role="cell" className="cmp-cell2"><b>{text.title}</b><small>{x.now && x.was && !x.alike ? t("was {value}", { value: swimSetText(x.was).title }) : set.reps.length > 1 ? t("Average a rep") : text.detail}</small></span>
              <span role="cell" className="ad-r ad-b num">{x.now ? shortRep(time(x.now)) : "—"}</span>
              <span role="cell" className="ad-r num cmp-dim">{x.was ? shortRep(time(x.was)) : "—"}</span>
              <span role="cell">{c ? <MiddleBar diff={d} most={most} /> : null}</span>
              <span role="cell" className="ad-r">
                {c ? <ChangeChip change={c} words={c.winner === "same" ? t("Same") : d < 0 ? t("{amount} faster", { amount: secondsText(d) }) : t("{amount} slower", { amount: secondsText(d) })} />
                  : <span className="cmp-change" data-winner="same">{!x.was ? t("New") : !x.now ? t("Not this time") : t("Not alike")}</span>}
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** How far each swim went in each stroke, and the stroke rate. */
export function StrokeMixCard({ p, a, b, style }: { p: Pair; a: SwimData; b: SwimData; style?: React.CSSProperties }) {
  const na = swimNumbers(a), nb = swimNumbers(b);
  const strokes = [...new Set([...na.mix.map((m) => m.stroke), ...nb.mix.map((m) => m.stroke)])];
  const metres = (n: typeof na, s: Stroke) => n.mix.find((m) => m.stroke === s)?.distanceM ?? 0;
  const top = Math.max(na.distanceM, nb.distanceM, 1);
  const bar = (n: typeof na, other: boolean) => (
    <span className="cmp-mix-bar" data-side={other ? "other" : undefined} style={{ width: `${(n.distanceM / top) * 100}%` }}>
      {strokes.map((s) => (metres(n, s) > 0 ? <i key={s} style={{ flex: `${metres(n, s)} 1 0`, background: STROKE_HUE[s] }} /> : null))}
    </span>
  );
  const rate = na.strokeRate != null && nb.strokeRate != null ? change(na.strokeRate, nb.strokeRate, "none") : null;
  return (
    <Section title={t("Stroke mix")} style={style}>
      <div className="cmp-mix">
        <span><b>{dayOf(p.a)}</b><small className="num">{thousands(Math.round(swimIn(na.distanceM)))} {swimUnit()}</small></span>{bar(na, false)}
        <span><b>{dayOf(p.b)}</b><small className="num">{thousands(Math.round(swimIn(nb.distanceM)))} {swimUnit()}</small></span>{bar(nb, true)}
      </div>
      <div className="cmp-mix-keys">
        {strokes.map((s) => {
          const x = metres(na, s), y = metres(nb, s);
          const note = x > 0 && y > 0 ? (x === y ? "" : t("was {value}", { value: `${thousands(Math.round(swimIn(y)))} ${swimUnit()}` })) : x > 0 ? t("New") : t("Not this time");
          return <span key={s}><i style={{ background: STROKE_HUE[s] }} />{t(STROKE_NAME[s])} {thousands(Math.round(swimIn(x || y)))} {swimUnit()}{note ? ` · ${note}` : ""}</span>;
        })}
      </div>
      {rate && na.strokeRate != null && nb.strokeRate != null ? (
        <div className="cmp-form">
          <div>
            <span><b>{t("Stroke rate")}</b><small>{t("was {value}", { value: `${Math.round(nb.strokeRate)} spm` })}</small></span>
            <span className="num cmp-form-v">{Math.round(na.strokeRate)} <small>spm</small></span>
            <ChangeChip change={rate} words={Math.round(rate.diff) === 0 ? t("Same") : rate.diff > 0 ? t("{amount} higher", { amount: `${Math.round(Math.abs(rate.diff))} spm` }) : t("{amount} lower", { amount: `${Math.round(Math.abs(rate.diff))} spm` })} />
          </div>
        </div>
      ) : null}
    </Section>
  );
}
