"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button, Card, CountUp, LinkButton } from "@/components/ui";
import type { ActivityExtras, RecordRow, Sport, WeekShare } from "@/data/activities";
import { parseStart } from "@/lib/activities";
import { EFFORT_LEVELS, effortPosition, exact, type RelativeEffort } from "@/lib/activityDetail";
import { clock } from "@/lib/format";
import { t, tx } from "@/lib/i18n";
import { speedIn, speedUnit, temp as deg } from "@/lib/units";

/** A sport's name in the app's language. */
export function sportWord(sport: Sport): string {
  switch (sport) {
    case "Run": return tx("sport", "Run");
    case "Walk": return tx("sport", "Walk");
    case "Hike": return tx("sport", "Hike");
    case "Ride": return tx("sport", "Ride");
    case "Swim": return tx("sport", "Swim");
    case "Strength": return tx("sport", "Strength");
    default: return tx("sport", "Other");
  }
}

/** A section the phone has sent nothing for, kept at about the section's usual size so the page keeps its shape. */
export function MissingCard({ title, style }: { title: string; style?: React.CSSProperties }) {
  return (
    <Card aria-label={title} className="ad-pad ad-missing" style={style}>
      <h2 className="h2">{title}</h2>
      <p>{t("Nothing from your phone yet")}</p>
    </Card>
  );
}

/** What a figure measures: its icon and the colour it is drawn in. */
export const STAT_ICONS = {
  pace: { d: "M3 19h18M4 19l6-10 3 5 2.5-3.5L20 19", hue: "mint" },
  climb: { d: "M3 19l6.5-11 4 6.5 2.5-3.5L21 19zM9.5 8V4M7.5 6l2-2 2 2", hue: "mint" },
  heart: { d: "M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5a4 4 0 0 1 7 2.5c0 5.5-7 10-7 10z", hue: "rose" },
  pulse: { d: "M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5a4 4 0 0 1 7 2.5c0 5.5-7 10-7 10zM12 15.5V10M9.7 12.2L12 9.9l2.3 2.3", hue: "rose" },
  speed: { d: "M4 17a8 8 0 1 1 16 0M12 17l4-6", hue: "blue" },
  flame: { d: "M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z", hue: "coral" },
  load: { d: "M5 20V11M12 20V4M19 20v-6", hue: "pink" },
  cadence: { d: "M10 4h4l3 16H7zM8 15h8M12 15l5-8.5", hue: "blue" },
  power: { d: "M13 3L5 14h6l-1 7 8-11h-6z", hue: "gold" },
  stride: { d: "M3 16L16 3l5 5L8 21zM7.5 11.5l2 2M10.5 8.5l2 2M13.5 5.5l2 2", hue: "cyan" },
  contact: { d: "M12 4v10M8 10.5l4 4 4-4M5 19h14", hue: "cyan" },
  temp: { d: "M10 5a2 2 0 0 1 4 0v8.5a4 4 0 1 1-4 0zM12 10v6", hue: "coral" },
  drop: { d: "M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z", hue: "blue" },
  wind: { d: "M3 8h9.5a2.5 2.5 0 1 0-2.5-2.5M3 12h15.5a2.5 2.5 0 1 1-2.5 2.5M3 16h7", hue: "cyan" },
  flag: { d: "M6 21V4M6 4h11l-2 4 2 4H6", hue: "mint" },
  clock: { d: "M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18zM12 7.5V12l3 2", hue: "mint" },
  stopwatch: { d: "M12 21a8 8 0 1 0 0-16a8 8 0 0 0 0 16zM12 9v4M10 2h4M18.5 6.5L20 5", hue: "blue" },
} as const;
export type StatIcon = keyof typeof STAT_ICONS;

export interface Stat { label: string; value: string; note?: string; icon?: StatIcon }

/** Labelled figures in a grid of `cols` columns (two on a phone). */
export function StatGrid({ items, cols = 2, fit, keep }: { items: readonly Stat[]; cols?: number; fit?: boolean; keep?: boolean }) {
  return (
    <div className="ad-stats" data-fit={fit || undefined} data-keep={keep || undefined} style={{ ["--ad-cols" as string]: cols }}>
      {items.map((d, i) => {
        const icon = d.icon ? STAT_ICONS[d.icon] : null;
        if (!icon) return <div key={d.label} className="ad-stat"><span>{d.label}</span><span className="num">{d.value}</span><small>{d.note ?? ""}</small></div>;
        // In two columns an odd last figure takes the row, so its divider runs all the way across.
        const alone = cols === 2 && !fit && items.length % 2 === 1 && i === items.length - 1;
        return (
          <div key={d.label} className="ad-stat" data-icon style={alone ? { gridColumn: "1 / -1" } : undefined}>
            <span className="ad-stat-ico" aria-hidden="true" style={{ background: `color-mix(in srgb, var(--h-${icon.hue}) 14%, transparent)`, color: `var(--h-${icon.hue}-ink)` }}>
              <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={icon.d} /></svg>
            </span>
            <span className="ad-stat-txt"><span>{d.label}</span><span className="num">{d.value}</span><small>{d.note ?? ""}</small></span>
          </div>
        );
      })}
    </div>
  );
}

/** The threshold meter in the headline: five effort bands with a tick at the activity's average heart rate. */
export function ThresholdMeter({ percent, label }: { percent: number; label: string }) {
  const x = (p: number) => Math.max(0, Math.min(100, p / 1.5));
  const bands = EFFORT_LEVELS.map((l, i) => ({ from: x(l.from), to: i < EFFORT_LEVELS.length - 1 ? x(EFFORT_LEVELS[i + 1].from) : 100, hue: l.hue }));
  return (
    <svg role="img" aria-label={label} width="100%" height="12" viewBox="0 0 100 12" preserveAspectRatio="none">
      {bands.map((b, i) => (
        <rect key={b.hue} x={b.from + (i ? 0.5 : 0)} y="3" width={Math.max(0.5, b.to - b.from - (i ? 0.5 : 0))} height="6" rx={i === 0 || i === bands.length - 1 ? 3 : 1} style={{ fill: `var(--h-${b.hue})` }} />
      ))}
      <rect x={x(percent) - 0.6} y="0" width="1.2" height="12" rx="0.6" style={{ fill: "var(--fg)" }} />
    </svg>
  );
}

export interface ZoneLine { name: string; range: string; seconds: number; share: number; color: string }

/**
 * Time in zones: one bar split by zone, the zone most time went to in a sentence, then a row per zone
 * (hardest first, as the phone lists them).
 */
export function ZoneCard({ title, aside, sentence, zones, dot, className, style }: {
  title: string; aside?: string; sentence?: string; /** Easiest first. */ zones: readonly ZoneLine[]; dot?: boolean; className?: string; style?: React.CSSProperties;
}) {
  const top = Math.max(...zones.map((z) => z.share), 0.0001);
  return (
    <Card aria-label={title} className={`ad-pad ${className ?? ""}`} style={style}>
      <div className="ad-between"><h2 className="h2">{title}</h2>{aside ? <span className="ad-sub">{aside}</span> : null}</div>
      <ZoneBar zones={zones} />
      {sentence ? <span className="ad-text">{sentence}</span> : null}
      <ZoneRows zones={zones} dot={dot} top={top} />
    </Card>
  );
}

export function ZoneBar({ zones }: { zones: readonly Pick<ZoneLine, "seconds" | "color" | "name">[] }) {
  return (
    <div aria-hidden="true" className="ad-zonebar">
      {zones.map((z) => (z.seconds > 0 ? <div key={z.name} style={{ flex: `${z.seconds} 1 0`, background: z.color }} /> : null))}
    </div>
  );
}

export function ZoneRows({ zones, dot, top }: { zones: readonly ZoneLine[]; dot?: boolean; top?: number }) {
  const most = top ?? Math.max(...zones.map((z) => z.share), 0.0001);
  return (
    <>
      {[...zones].reverse().map((z) => (
        <div key={z.name} className="ad-zone" data-dot={dot || undefined}>
          {dot ? (
            <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><rect width="10" height="10" rx="3" style={{ fill: z.color }} /></svg>
          ) : (
            <svg aria-hidden="true" width="30" height="18" viewBox="0 0 30 18"><rect width="30" height="18" rx="6" style={{ fill: z.color, opacity: 0.2 }} /><rect x="4" y="6" width="6" height="6" rx="2" style={{ fill: z.color }} /></svg>
          )}
          <span><b>{z.name}</b><small>{z.range}</small></span>
          <svg aria-hidden="true" width="100%" height="8" viewBox="0 0 100 8" preserveAspectRatio="none">
            <rect width="100" height="8" rx="4" style={{ fill: "rgba(var(--fg-rgb), 0.08)" }} />
            {z.seconds > 0 ? <rect width={Math.max(2, (z.share / most) * 100)} height="8" rx="4" style={{ fill: z.color }} /> : null}
          </svg>
          <span className="ad-r">{clock(Math.round(z.seconds))}</span>
          <span className="ad-r ad-b">{Math.round(z.share * 100)}%</span>
        </div>
      ))}
    </>
  );
}

const SPARK = ["M11 2l2 6.2L19 10l-6 1.8L11 18l-2-6.2L3 10l6-1.8z", "M19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z"];
const AGAIN = "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7";

/**
 * What Coach wrote about the workout. It is the one AI card on the page, so it has its own edge and glow. `onAgain`
 * has the note written again; `askHref` opens Coach on this workout. Both are left out for the sample athlete.
 */
export function CoachCard({ text, outdated, style, onAgain, askHref }: { text: string; outdated?: boolean; style?: React.CSSProperties; onAgain?: () => Promise<void>; askHref?: string }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const again = () => {
    if (!onAgain) return;
    setBusy(true);
    setProblem(null);
    onAgain().then(() => setBusy(false), (e: unknown) => { setBusy(false); setProblem(e instanceof Error ? e.message : String(e)); });
  };
  return (
    <section aria-label={t("Coach's take")} className="ad-coach" style={style}>
      <div className="ad-coach-in">
        <div className="ad-between" style={{ alignItems: "center" }}>
          <span className="ad-coach-title">
            <svg viewBox="0 0 24 24" width={18} height={18} fill="var(--h-mint)" aria-hidden="true">{SPARK.map((d) => <path key={d} d={d} />)}</svg>
            <h2 className="h2">{t("Coach's take")}</h2>
          </span>
          <span className="ad-coach-ai">{t("AI")}</span>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <div className="ad-summary" aria-busy={busy || undefined}><img alt="" src="/img/coach-write.webp" /><p>{text}</p></div>
        {onAgain || askHref ? (
          <div className="ad-coach-foot">
            <span className="ad-sub" role={problem ? "alert" : undefined}>{problem ?? (outdated ? t("This summary may be outdated.") : t("Written from this workout's numbers"))}</span>
            <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {onAgain ? (
                <Button onClick={again} disabled={busy}>
                  <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={AGAIN} /></svg>
                  {busy ? t("Writing…") : t("Write again")}
                </Button>
              ) : null}
              {askHref ? <LinkButton variant="primary" href={askHref}>{t("Ask Coach")}</LinkButton> : null}
            </span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** One figure of the analysis. `good` marks it as an improvement. */
export interface FindingTile { label: string; value: string; note?: string; good?: boolean }

const TREND = "M5 17l6-6 4 4 5-7M15 8h5v5";

/** The analysis as figures, like Details, with the kind of workout as a chip. An odd last figure takes the row. */
export function FindingsCard({ kind, tiles, style }: { kind?: { text: string; hue: string }; tiles: readonly FindingTile[]; style?: React.CSSProperties }) {
  return (
    <Card aria-label={t("Analysis")} clip style={{ display: "flex", flexDirection: "column", ...style }}>
      <div className="ad-head" style={{ alignItems: "center", paddingBottom: 12 }}>
        <h2 className="h2">{t("Analysis")}</h2>
        {kind ? <span className="ad-chip" title={t("Workout type")} style={{ background: `color-mix(in srgb, var(--h-${kind.hue}) 16%, transparent)`, color: `var(--h-${kind.hue}-ink)` }}>{kind.text}</span> : null}
      </div>
      <div className="ad-stats" data-keep style={{ flex: 1 }}>
        {tiles.map((f, i) => (
          <div key={f.label} className="ad-stat" style={tiles.length % 2 === 1 && i === tiles.length - 1 ? { gridColumn: "1 / -1" } : undefined}>
            <span>{f.label}</span>
            <span className="num ad-finding">
              {f.good ? <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="var(--h-mint)" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={TREND} /></svg> : null}
              {f.value}
            </span>
            <small>{f.note ?? ""}</small>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function RelativeEffortCard({ effort, style, link }: { effort: RelativeEffort; style?: React.CSSProperties; link?: boolean }) {
  return (
    <Card aria-label={t("Relative Effort")} className="ad-pad" style={{ padding: "20px 22px", ...style }}>
      <div className="ad-between"><h2 className="h2">{t("Relative Effort")}</h2>{effort.basis ? <span className="ad-sub">{effort.basis}</span> : null}</div>
      <CountUp className="num" style={{ fontSize: 52, fontWeight: 900, lineHeight: 1 }} text={String(effort.score)} />
      {effort.harderThanPct != null ? (
        <>
          <span className="ad-text" style={{ fontSize: 14, lineHeight: "21px" }}>{t("Harder than {pct}% of your similar workouts in the 3 months before.", { pct: effort.harderThanPct })}</span>
          <div aria-hidden="true" className="ad-scale"><span style={{ left: `${Math.max(3, Math.min(97, effort.harderThanPct))}%` }} /></div>
        </>
      ) : null}
      {link ? <Link href="/" style={{ marginTop: "auto", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>{t("Fitness & Freshness")}</Link> : null}
    </Card>
  );
}

/** What the Time card leads with: seconds moving, seconds from start to finish when known, and the start. */
export interface TimeFacts { movingS: number; elapsedS?: number; start?: string }

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/**
 * Time. With `facts` it leads with the moving time, shows it against the time stopped, and closes with the clock
 * times it started and finished at; `rows` are then the other figures (the watch's temperature). Without, the rows.
 * `compact` is for a column beside taller cards: the clock times move up beside the title, so the card stays short.
 */
export function TimeCard({ rows, facts, compact, style }: { rows: readonly Stat[]; facts?: TimeFacts; compact?: boolean; style?: React.CSSProperties }) {
  if (!facts) {
    return (
      <Card aria-label={t("Time")} clip style={style}>
        <div className="ad-head"><h2 className="h2">{t("Time")}</h2></div>
        <StatGrid items={rows} cols={Math.min(rows.length, 2)} keep />
      </Card>
    );
  }
  const [whole, parts] = exact(facts.movingS).split(".");
  const stopped = facts.elapsedS != null && facts.elapsedS - facts.movingS >= 0.5 ? facts.elapsedS - facts.movingS : null;
  const started = facts.start ? parseStart(facts.start) : null;
  const finished = started ? new Date(started.getTime() + (facts.elapsedS ?? facts.movingS) * 1000) : null;
  return (
    <Card aria-label={t("Time")} clip style={{ display: "flex", flexDirection: "column", ...style }}>
      <div className="ad-lead" style={{ flex: 1 }}>
        <div className="ad-between" style={{ alignItems: "center" }}>
          <h2 className="h2">{t("Time")}</h2>
          {compact && started && finished ? <span className="ad-sub">{hhmm(started)} – {hhmm(finished)}</span> : null}
        </div>
        <div className="ad-big"><span className="num">{whole}{parts ? <small>.{parts}</small> : null}</span><span className="ad-sub">{t("Moving time")}</span></div>
        {stopped != null && facts.elapsedS ? (
          <>
            <div className="ad-meter" role="img" aria-label={t("Moving {moving} of {elapsed}", { moving: clock(Math.round(facts.movingS)), elapsed: clock(Math.round(facts.elapsedS)) })}>
              <span style={{ width: `${(facts.movingS / facts.elapsedS) * 100}%`, background: "var(--h-mint)" }} />
            </div>
            <div className="ad-legend">
              <span><i style={{ background: "var(--h-mint)" }} />{t("Moving")}<b>{clock(Math.round(facts.movingS))}</b></span>
              <span><i style={{ background: "var(--line-strong, var(--line))" }} />{t("Stopped")}<b>{clock(Math.round(stopped))}</b></span>
            </div>
          </>
        ) : null}
        {!compact && started && finished ? <div className="ad-span"><span>{hhmm(started)}</span><i aria-hidden="true" /><span>{hhmm(finished)}</span></div> : null}
      </div>
      {rows.length > 0 ? <StatGrid items={rows} cols={Math.min(rows.length, 2)} keep /> : null}
    </Card>
  );
}

/** A figure under the Effort card's scale. */
export interface EffortFigure { label: string; value: string; note: string }

export function EffortCard({ percent, level, sentence, figures, style }: { percent: number; level: number; sentence?: string | null; figures?: readonly EffortFigure[]; style?: React.CSSProperties }) {
  const l = EFFORT_LEVELS[level];
  return (
    <Card aria-label={t("Effort")} className="ad-lead" style={style}>
      <div className="ad-between" style={{ alignItems: "center" }}>
        <h2 className="h2">{t("Effort")}</h2>
        <span className="ad-chip" style={{ background: `color-mix(in srgb, var(--h-${l.hue}) 16%, transparent)`, color: `var(--h-${l.hue}-ink)` }}>{t("{pct}% of threshold HR", { pct: Math.round(percent) })}</span>
      </div>
      <div className="ad-big"><span className="num" style={{ color: `var(--h-${l.hue}-ink)` }}>{t(l.title)}</span><span className="ad-text">{t(l.meaning)}</span></div>
      <div className="ad-effort-scale">
        <i aria-hidden="true" style={{ left: `${effortPosition(percent) * 100}%` }} />
        <div aria-hidden="true" className="ad-effort-steps">
          {EFFORT_LEVELS.map((e, i) => <span key={e.title} data-on={i === level || undefined} style={{ background: `var(--h-${e.hue})` }} />)}
        </div>
        <div className="ad-effort-names">{EFFORT_LEVELS.map((e, i) => <span key={e.title} data-on={i === level || undefined}>{t(e.title)}</span>)}</div>
      </div>
      {figures?.length ? (
        <div className="ad-effort-figs">
          {figures.map((f) => <div key={f.label}><span className="ad-sub">{f.label}</span><span className="num">{f.value}</span><span className="ad-sub">{f.note}</span></div>)}
        </div>
      ) : sentence ? <span className="ad-text">{sentence}</span> : null}
    </Card>
  );
}

/** At most this many workouts are drawn one by one; a busier week gets a bar. */
const MAX_PIPS = 10;

export function WeekCard({ week, style }: { week: WeekShare; style?: React.CSSProperties }) {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const bar = (share: number, hue: string) => <div className="ad-meter" data-thin aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%`, background: `var(--h-${hue})` }} /></div>;
  return (
    <Card aria-label={t("In the week")} className="ad-lead" style={style}>
      <h2 className="h2">{t("In the week")}</h2>
      <div className="ad-week">
        <div className="ad-between"><span>{t("Workout")}</span><span className="num">{t("{n} of {total}", { n: week.index, total: week.count })}</span></div>
        {week.count <= MAX_PIPS ? (
          <div className="ad-pips" aria-hidden="true">
            {Array.from({ length: week.count }, (_, i) => <span key={i} data-at={i + 1 === week.index ? "this" : i + 1 < week.index ? "before" : undefined} />)}
          </div>
        ) : bar(week.index / week.count, "mint")}
      </div>
      {week.time != null ? <div className="ad-week"><div className="ad-between"><span>{t("Of the week's time")}</span><span className="num">{pct(week.time)}</span></div>{bar(week.time, "blue")}</div> : null}
      {week.load != null ? <div className="ad-week"><div className="ad-between"><span>{t("Of the week's load")}</span><span className="num">{pct(week.load)}</span></div>{bar(week.load, "pink")}</div> : null}
    </Card>
  );
}

/** Records set or approached in this activity. `pace` adds a fifth column for runs. */
export function RecordsCard({ title, rows, medal, link, style }: {
  title: string; rows: readonly RecordRow[]; medal?: boolean; link?: { href: string; label: string }; style?: React.CSSProperties;
}) {
  const prs = rows.filter((r) => r.best).length;
  const withPace = rows.some((r) => r.pace);
  const columns = `${medal ? "22px " : ""}minmax(0, 1fr) minmax(0, 1fr) ${withPace ? "84px 70px" : "110px"}`;
  return (
    <Card aria-label={title} clip style={style}>
      <div className="ad-head"><h2 className="h2">{title}</h2>{prs > 0 ? <span className="ad-pr">{t("PRs: {n}", { n: prs })}</span> : null}</div>
      {rows.map((e) => (
        <div key={e.what} className="ad-rec" style={{ gridTemplateColumns: columns }}>
          {medal ? (
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
              <circle cx="9" cy="9" r="8" style={{ fill: e.best ? "var(--h-gold)" : "var(--muted)", opacity: 0.22 }} /><circle cx="9" cy="9" r="4" style={{ fill: e.best ? "var(--h-gold)" : "var(--muted)" }} />
            </svg>
          ) : null}
          <span style={{ fontWeight: 600 }}>{e.what}</span>
          <span className="muted">{e.rank}</span>
          <span className="ad-r ad-b">{e.value}</span>
          {withPace ? <span className="ad-r soft">{e.pace ?? ""}</span> : null}
        </div>
      ))}
      {link ? <Link className="ad-foot" href={link.href}>{link.label}</Link> : null}
    </Card>
  );
}


const SMALL_CLOUD = "M7 14h10a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7.5 7.3A3.8 3.8 0 0 0 7 14z";
/** The sky's icon, by its kind. */
const SKY_ICONS: Record<NonNullable<NonNullable<ActivityExtras["weather"]>["skyKind"]>, string> = {
  clear: "M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  cloud: "M7 18h10.5a4 4 0 0 0 .4-8A5.5 5.5 0 0 0 7.2 9.2A4.4 4.4 0 0 0 7 18z",
  fog: `${SMALL_CLOUD}M5 18h14M8 21h8`,
  rain: `${SMALL_CLOUD}M8 17l-1 3M12 17l-1 3M16 17l-1 3`,
  snow: `${SMALL_CLOUD}M8 18v.01M12 20.5v.01M16 18v.01`,
  storm: `${SMALL_CLOUD}M13 15l-3 4h3l-1 3`,
};

export function WeatherCard({ weather: w, style }: { weather: NonNullable<ActivityExtras["weather"]>; style?: React.CSSProperties }) {
  const items: Stat[] = [{ icon: "temp", label: t("Temperature"), value: deg(w.tempC), note: w.feelsC != null ? t("Feels like {temp}", { temp: deg(w.feelsC) }) : "" }];
  if (w.humidityPct != null) items.push({ icon: "drop", label: t("Humidity"), value: `${Math.round(w.humidityPct)}%`, note: w.dewPointC != null ? t("Dew point {temp}", { temp: deg(w.dewPointC) }) : "" });
  if (w.windKmh != null) items.push({ icon: "wind", label: t("Wind"), value: `${Math.round(speedIn(w.windKmh))} ${speedUnit()}`, note: [w.windFrom ? t("From {dir}", { dir: w.windFrom }) : "", w.gustKmh != null ? t("gusts {n}", { n: Math.round(speedIn(w.gustKmh)) }) : ""].filter(Boolean).join(", ") });
  // The sky is the start's: it sits in the header, not under the finish.
  if (w.finishTempC != null) items.push({ icon: "flag", label: t("At the finish"), value: deg(w.finishTempC), note: "" });
  return (
    <Card aria-label={t("Weather")} clip style={style}>
      <div className="ad-head" style={{ alignItems: "center" }}>
        <h2 className="h2">{t("Weather")}</h2>
        {w.sky ? (
          <span className="ad-sky">
            {w.skyKind ? <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={SKY_ICONS[w.skyKind]} /></svg> : null}
            {w.sky}
          </span>
        ) : null}
      </div>
      <StatGrid items={items} keep />
      {w.note ? <p className="ad-foot">{w.note}</p> : null}
      {w.source ? <p className="ad-foot ad-source">{w.source}</p> : null}
    </Card>
  );
}

export function JournalCard({ journal, children, style }: { journal: NonNullable<ActivityExtras["journal"]>; children?: ReactNode; style?: React.CSSProperties }) {
  return (
    <Card aria-label={t("How it went")} className="ad-pad" style={{ padding: "16px 20px", gap: 8, ...style }}>
      <div className="ad-between"><h2 className="h2">{t("How it went")}</h2>{journal.felt != null ? <span style={{ fontSize: 13, fontWeight: 700, color: "var(--h-mint-ink)" }}>{t("Felt {n} of 5", { n: journal.felt })}</span> : null}</div>
      {journal.tags?.length ? <span className="ad-note">{journal.tags.join(" · ")}</span> : null}
      {journal.note ? <p className="ad-text" style={{ fontSize: 14, lineHeight: "21px" }}>{journal.note}</p> : null}
      {children}
    </Card>
  );
}

export function GearCard({ gear }: { gear: NonNullable<ActivityExtras["gear"]> }) {
  return (
    <Card aria-label={t("Gear")} style={{ padding: "14px 20px", display: "flex", flexDirection: "column", gap: 2 }}>
      <span className="ad-sub">{t("Gear")}</span><span style={{ fontWeight: 600 }}>{gear.name}</span>{gear.note ? <span className="ad-sub">{gear.note}</span> : null}
    </Card>
  );
}
