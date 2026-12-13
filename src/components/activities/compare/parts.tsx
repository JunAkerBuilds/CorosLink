"use client";
// The pieces every compare layout shares. The activity opened is solid, in its sport's colour on the cards and in
// each measure's own colour in the charts; the one it is compared with is always grey and dashed. A change takes the
// colour of whichever did better, and its words always say which way.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button, Card, LinkButton } from "@/components/ui";
import { Icon, SPORT_ICON } from "@/components/sports/parts";
import { WORKOUT_FACTS_VERSION } from "@/lib/ai/workoutNote";
import { compareCoachReady, keptCompareNote, writeCompareNote, type CompareNote } from "@/data/compare";
import type { Origin } from "@/data/core";
import { indexAt, linePath } from "@/lib/chart";
import type { Change } from "@/lib/compare";
import { clock } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { Family } from "@/lib/sports";
import { FAMILY_COLOR, type FindingFigure, type LikeChip, type Measure } from "./model";

/** The page's own colours, set on its root: this one's sport colour and a readable ink of it. */
export const sideColors = (family: Family): CSSProperties => ({ ["--cmp-this" as string]: FAMILY_COLOR[family] });

/** The mark of a side in legends: a short solid line for this one, a dashed grey one for the other. */
export function Swatch({ side, color }: { side: "this" | "other"; color?: string }) {
  return <i aria-hidden="true" className="cmp-swatch" data-side={side} style={color ? { ["--cmp-line" as string]: color } : undefined} />;
}

const UP = "M5 17l6-6 4 4 5-7M15 8h5v5";
const DOWN = "M5 7l6 6 4-4 5 7M15 16h5v-5";

/** Which way a change went, in the colour of whoever did better. */
export function ChangeChip({ change, words }: { change: Change | null; words: string }) {
  const winner = change?.winner ?? "same";
  return (
    <span className="cmp-change" data-winner={winner}>
      {winner === "same" ? null : (
        <svg aria-hidden="true" viewBox="0 0 24 24" width={12} height={12} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><path d={winner === "this" ? UP : DOWN} /></svg>
      )}
      {words}
    </span>
  );
}

const SWAP = "M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7";
const CHIP_ICONS: Record<LikeChip["icon"], string> = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  temp: "M10 5a2 2 0 0 1 4 0v8.5a4 4 0 1 1-4 0zM12 10v6",
  wind: "M3 8h9.5a2.5 2.5 0 1 0-2.5-2.5M3 12h15.5a2.5 2.5 0 1 1-2.5 2.5M3 16h7",
  pool: "M3 17c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0M7 14V5a2 2 0 0 1 4 0M13 14V5a2 2 0 0 1 4 0M7 9h6",
  route: "M6 20a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM18 8a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7",
  distance: "M3 16l13-13 5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2",
};

export interface SideInfo { name: string; when: string; word: string }

/** The two activities as equals: sport tiles, a word above each name, one line under it, the swap button between. */
export function VsCard({ family, familyB, a, b, chips, onSwap, onChange, likeLabel }: {
  family: Family; familyB?: Family; a: SideInfo; b: SideInfo; chips: readonly LikeChip[]; onSwap: () => void; onChange?: () => void; likeLabel: string;
}) {
  const side = (s: SideInfo, which: "this" | "other") => (
    <div className="cmp-side" data-side={which}>
      <span className="cmp-tile" aria-hidden="true"><Icon name={SPORT_ICON[which === "other" ? familyB ?? family : family]} size={22} /></span>
      <div className="cmp-who">
        <span className="cmp-eyebrow"><Swatch side={which} />{s.word}</span>
        <b>{s.name}</b>
        <small>{s.when}</small>
      </div>
      {which === "other" && onChange ? <Button className="cmp-change-btn" onClick={onChange}>{t("Change")}</Button> : null}
    </div>
  );
  return (
    <Card aria-label={t("Compare")} className="cmp-vs">
      <div className="cmp-vs-row">
        {side(a, "this")}
        <button type="button" className="cmp-swap" aria-label={t("Swap the two")} title={t("Swap the two")} onClick={onSwap}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={SWAP} /></svg>
        </button>
        {side(b, "other")}
      </div>
      {chips.length ? (
        <div className="cmp-like" role="list" aria-label={likeLabel}>
          <span className="cmp-like-label">{likeLabel}</span>
          {chips.map((c) => (
            <span key={c.text} role="listitem" className="cmp-like-chip">
              <svg aria-hidden="true" viewBox="0 0 24 24" width={13} height={13} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d={CHIP_ICONS[c.icon]} /></svg>
              {c.text}
            </span>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

/** The headline figures: this one's value, what the other's was, and the change. */
export function HeadlineCard({ measures }: { measures: readonly Measure[] }) {
  return (
    <Card aria-label={t("Headline")} className="cmp-headline">
      {measures.map((m) => (
        <div key={m.key}>
          <span className="cmp-label">{m.label}</span>
          <span className="num cmp-big">{m.now}{m.unit ? <small> {m.unit}</small> : null}</span>
          <span className="cmp-was">{m.was}</span>
          <ChangeChip change={m.change} words={m.words} />
        </div>
      ))}
    </Card>
  );
}

const SPARK = ["M11 2l2 6.2L19 10l-6 1.8L11 18l-2-6.2L3 10l6-1.8z", "M19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z"];
const AGAIN = "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7";

function Figures({ figures }: { figures: readonly FindingFigure[] }) {
  if (!figures.length) return null;
  return (
    <div className="cmp-figures">
      {figures.map((f) => (
        <div key={f.label}>
          <span>{f.label}</span>
          <span className="num cmp-figure" data-winner={f.winner}>
            {f.winner === "same" ? null : <svg aria-hidden="true" viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><path d={f.winner === "this" ? UP : DOWN} /></svg>}
            {f.value}
          </span>
          <small>{f.note}</small>
        </div>
      ))}
    </div>
  );
}

/**
 * Coach's take. With an AI picked in Coach settings, the athlete's AI writes it once (kept in this browser), and it
 * is drawn as the page's one AI card. With none, nothing is asked: the same figures show in a plain card.
 */
export function CoachTake({ ids, origin, figures, footnote, askHref, style }: {
  ids: readonly string[]; origin: Origin; figures: readonly FindingFigure[]; footnote: string; askHref: string; style?: CSSProperties;
}) {
  const key = ids.join(",");
  const [ai, setAi] = useState<{ key: string; ready: boolean } | null>(null);
  const [note, setNote] = useState<{ key: string; note: CompareNote | null }>(() => ({ key, note: keptCompareNote(ids) }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const asked = useRef<string | null>(null);
  const shown = note.key === key ? note.note : keptCompareNote(ids);

  useEffect(() => {
    let live = true;
    // Only the athlete's own activities go to their AI; the sample athlete's never do.
    (origin === "synced" ? compareCoachReady() : Promise.resolve(false)).then((ready) => { if (live) setAi({ key, ready }); });
    return () => { live = false; };
  }, [origin, key]);

  const done = (n: CompareNote) => { setNote({ key, note: n }); setBusy(false); };
  const failed = (e: unknown) => { setBusy(false); setProblem(e instanceof Error ? e.message : String(e)); };
  const write = () => {
    asked.current = key;
    setBusy(true);
    setProblem(null);
    writeCompareNote(ids).then(done, failed);
  };
  useEffect(() => {
    // Written once for these activities when there is an AI and nothing kept; Write again asks for another.
    if (ai?.key !== key || !ai.ready || shown || asked.current === key) return;
    asked.current = key;
    writeCompareNote(ids).then(done, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai, key]);
  const writing = busy || (ai?.key === key && ai.ready && !shown && !problem);

  if (ai?.key === key && !ai.ready) {
    if (!figures.length) return null;
    return (
      <Card aria-label={t("What changed")} className="ad-pad cmp-plain" style={style}>
        <h2 className="h2">{t("What changed")}</h2>
        <Figures figures={figures} />
      </Card>
    );
  }
  return (
    <section aria-label={t("Coach's take")} className="ad-coach cmp-coach" style={style}>
      <div className="ad-coach-in">
        <div className="ad-between" style={{ alignItems: "center" }}>
          <span className="ad-coach-title">
            <svg viewBox="0 0 24 24" width={18} height={18} fill="var(--h-mint)" aria-hidden="true">{SPARK.map((d) => <path key={d} d={d} />)}</svg>
            <h2 className="h2">{t("Coach's take")}</h2>
          </span>
          <span className="ad-coach-ai">{t("AI")}</span>
        </div>
        <div className="ad-summary" aria-busy={writing || undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="" src="/img/coach-write.webp" />
          <div className="cmp-take">
            {shown ? <>{shown.headline ? <h3>{shown.headline}</h3> : null}<p>{shown.text}</p></> : <p className="cmp-writing">{writing ? t("Writing…") : ""}</p>}
          </div>
        </div>
        <Figures figures={figures} />
        <div className="ad-coach-foot">
          <span className="ad-sub" role={problem ? "alert" : undefined}>{problem ?? (shown && (shown.factsVersion ?? 0) < WORKOUT_FACTS_VERSION ? t("This summary may be outdated.") : footnote)}</span>
          <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <Button onClick={write} disabled={writing || ai?.ready !== true}>
              <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={AGAIN} /></svg>
              {writing ? t("Writing…") : t("Write again")}
            </Button>
            <LinkButton variant="primary" href={askHref}>{t("Ask Coach")}</LinkButton>
          </span>
        </div>
      </div>
    </section>
  );
}

/* ───────────── Charts over one axis, both activities on each ───────────── */

export interface OverlayRow {
  key: string;
  label: string;
  sub?: string;
  unit: string;
  now: readonly number[];
  was: readonly number[];
  /** This one's line: the measure's own colour. */
  color: string;
  /** Value drawn at the bottom and at the top; swapped for pace, so faster is up. */
  low: number;
  high: number;
  text: (v: number) => string;
  height?: number;
  /** Something drawn behind the lines (the elevation under a ride's speed), in the row's coordinates. */
  under?: (w: number, h: number) => ReactNode;
}

const W = 800;

/**
 * Both activities' lines on each chart, over one shared axis, with one marker: pointing or the arrow keys move it, and
 * each chart's head reads both values there. `index` is in the rows' samples.
 */
export function OverlayCharts({ rows, index, onIndex, where, labels }: {
  rows: readonly OverlayRow[]; index: number; onIndex: (i: number) => void; where: string; labels: { now: string; was: string };
}) {
  const n = rows[0]?.now.length ?? 0;
  const cx = n > 1 ? (index / (n - 1)) * W : 0;
  const point = (e: React.PointerEvent) => {
    const el = (e.target as HTMLElement).closest?.("[data-plot]");
    const rect = el?.getBoundingClientRect();
    if (rect && rect.width > 0) onIndex(indexAt(e.clientX, rect, n));
  };
  const key = (e: React.KeyboardEvent) => {
    const jump = Math.max(1, Math.round(n / 10));
    const to: Record<string, number> = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, PageDown: index - jump, PageUp: index + jump, Home: 0, End: n - 1 };
    if (!(e.key in to)) return;
    e.preventDefault();
    onIndex(Math.max(0, Math.min(n - 1, to[e.key])));
  };
  const nss = { vectorEffect: "non-scaling-stroke" } as const;
  return (
    <div className="ad-plots cmp-plots" onPointerMove={point} onPointerDown={point}>
      {rows.map((r) => {
        const h = r.height ?? 96;
        return (
          <div key={r.key} className="ad-chart" tabIndex={0} role="slider" aria-label={r.label} aria-valuemin={0} aria-valuemax={Math.max(0, n - 1)} aria-valuenow={index}
            aria-valuetext={`${where}: ${labels.now} ${r.text(r.now[index])} ${r.unit}, ${labels.was} ${r.text(r.was[index])} ${r.unit}`} onKeyDown={key}>
            <div className="ad-chart-head">
              <span>{r.label}{r.sub ? <small>{r.sub}</small> : null}</span>
              <span className="cmp-read">
                <Swatch side="this" color={r.color} /><b className="num">{r.text(r.now[index])}</b>
                <Swatch side="other" /><span className="num">{r.text(r.was[index])}</span>
                <small>{r.unit}</small>
              </span>
            </div>
            <svg data-plot aria-hidden="true" width="100%" height={h} viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none">
              {r.under ? r.under(W, h) : null}
              <path d={linePath(r.was, W, h, r.low, r.high)} fill="none" style={{ stroke: "var(--dim)", strokeWidth: 1.6, strokeDasharray: "5 4", ...nss }} />
              <path d={linePath(r.now, W, h, r.low, r.high)} fill="none" style={{ stroke: r.color, strokeWidth: 2.2, strokeLinejoin: "round", ...nss }} />
              <path d={`M${cx.toFixed(1)} 0V${h}`} fill="none" style={{ stroke: "rgba(var(--fg-rgb), 0.55)", ...nss }} />
            </svg>
          </div>
        );
      })}
    </div>
  );
}

/* ───────────── Zones, side by side ───────────── */

export interface ZonePair { name: string; range?: string; color: string; now: number; was: number }

/** Time in each zone for both, hardest first: this one's bar in the zone's colour, the other's paler under it. */
export function ZonePairsCard({ title, aside, zones, labels, shares, sets, sentence, style }: {
  title: string; aside?: string; zones: readonly ZonePair[]; labels: { now: string; was: string };
  /** Shares of each one's own time instead of minutes (two different sports). */
  shares?: boolean;
  /** Counts of sets instead of minutes (muscles). */
  sets?: boolean;
  sentence?: string; style?: CSSProperties;
}) {
  const totalNow = zones.reduce((s, z) => s + z.now, 0) || 1, totalWas = zones.reduce((s, z) => s + z.was, 0) || 1;
  const v = (z: ZonePair) => (shares ? [z.now / totalNow, z.was / totalWas] : [z.now, z.was]);
  const top = Math.max(...zones.flatMap(v), 1e-9);
  const text = (x: number) => (shares ? `${Math.round(x * 100)}%` : sets ? String(Number(x.toFixed(1))) : clock(Math.round(x)));
  return (
    <Card aria-label={title} className="ad-pad" style={style}>
      <div className="ad-between"><h2 className="h2">{title}</h2>{aside ? <span className="ad-sub">{aside}</span> : null}</div>
      {/* The bars carry each zone's colour, so the key is plain: solid for this one, faint for the other. */}
      <div className="cmp-legend"><span><i className="cmp-dot" data-side="this" data-plain="" />{labels.now}</span><span><i className="cmp-dot" data-side="other" data-plain="" />{labels.was}</span></div>
      <div className="cmp-zones">
        {[...zones].reverse().map((z) => {
          const [a, b] = v(z);
          return (
            <div key={z.name} className="cmp-zone">
              <span><b>{z.name}</b>{z.range ? <small>{z.range}</small> : null}</span>
              <span className="cmp-zone-bars" aria-hidden="true">
                <i style={{ width: `${Math.max(a > 0 ? 1.5 : 0, (a / top) * 100)}%`, background: z.color }} />
                <i data-side="other" style={{ width: `${Math.max(b > 0 ? 1.5 : 0, (b / top) * 100)}%`, background: z.color }} />
              </span>
              <span className="ad-r"><b className="num">{text(a)}</b><small>{t("was {value}", { value: text(b) })}</small></span>
            </div>
          );
        })}
      </div>
      {sentence ? <p className="ad-text">{sentence}</p> : null}
    </Card>
  );
}

/** A plain card with a title, an aside and what goes in it. */
export function Section({ title, aside, children, className, style }: { title: string; aside?: ReactNode; children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <Card aria-label={title} className={`ad-pad ${className ?? ""}`} style={style}>
      <div className="ad-between"><h2 className="h2">{title}</h2>{aside ? <span className="ad-sub">{aside}</span> : null}</div>
      {children}
    </Card>
  );
}

/** A diverging bar: faster to the right in this one's colour, slower to the left in the other's grey dashes. */
export function MiddleBar({ diff, most, lowerIsBetter = true }: { diff: number; most: number; lowerIsBetter?: boolean }) {
  const better = lowerIsBetter ? diff < 0 : diff > 0;
  const share = most > 0 ? Math.min(1, Math.abs(diff) / most) : 0;
  return (
    <span className="cmp-mid" aria-hidden="true">
      <i />
      {share > 0.004 ? <b data-side={better ? "this" : "other"} style={{ width: `${Math.max(4, share * 50)}%` }} /> : null}
    </span>
  );
}
