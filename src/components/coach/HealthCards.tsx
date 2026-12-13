"use client";
// Coach's health cards (Restructure canvas sections 13–14, desktop boards CKD13Ready, CKD13ReadyCapped, CKD14Cards):
// one number in its metric's own colours, three tiles beside it, the metric's picture under them, one button. No
// Coach note inside: Coach's message above says it. The data is built in `@/lib/coach/healthCards`.
import { useId } from "react";
import { LinkButton } from "@/components/ui";
import type { CoachHue, MetricCard, ReadinessCard } from "@/data/coach";
import { msg, t } from "@/lib/i18n";
import { Icon, inkVar, OUT } from "./CardShell";

const ICON = {
  gauge: "M12 14l4-4M3.34 19a10 10 0 1 1 17.32 0",
  heart: "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z",
  pulse: "M22 12h-4l-3 9L9 3l-3 9H2",
  shoe: "M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z",
  body: "M12 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM12 7v7M8 21l4-7 4 7M6 10l6 1 6-1",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  warn: "M12 9v4M12 17h.01M10.3 4.2L2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z",
};

/* ───────────── Readiness ───────────── */

/** The app's readiness colours (ReadinessHue): 85+ green, 65–84 yellow, 50–64 orange, under 50 red. */
const bandColor = (s: number) => (s >= 85 ? "var(--h-mint)" : s >= 65 ? "var(--h-yellow)" : s >= 50 ? "var(--h-orange)" : "var(--h-rose)");
const bandInk = (s: number) => (s >= 85 ? "var(--h-mint-ink)" : s >= 65 ? "var(--h-yellow-ink)" : s >= 50 ? "var(--h-orange-ink)" : "var(--h-rose-ink)");
/** A part's bar: green from 75, orange from 55, red under. */
const partColor = (s: number) => (s >= 75 ? "var(--h-mint)" : s >= 55 ? "var(--h-orange)" : "var(--h-rose)");
const partInk = (s: number) => (s >= 75 ? "var(--h-mint-ink)" : s >= 55 ? "var(--h-orange-ink)" : "var(--h-rose-ink)");
const BAND_WORDS: Record<string, string> = { primed: msg("Primed"), ready: msg("Ready"), steady: msg("Steady"), low: msg("Low") };
const R = 52, C = 2 * Math.PI * R;

function Ring({ score, cap }: { score: number; cap?: number }) {
  const f = Math.max(0, Math.min(1, score / 100));
  const capAt = cap != null ? -Math.PI / 2 + (cap / 100) * 2 * Math.PI : null;
  return (
    <svg aria-hidden="true" width="120" height="120" viewBox="0 0 120 120" className="hc-ring">
      <circle cx="60" cy="60" r={R} fill="none" style={{ stroke: `color-mix(in srgb, ${bandColor(score)} 18%, transparent)`, strokeWidth: 10 }} />
      <circle cx="60" cy="60" r={R} fill="none" transform="rotate(-90 60 60)" style={{ stroke: bandColor(score), strokeWidth: 10, strokeLinecap: "round", strokeDasharray: `${(f * C).toFixed(1)} ${C.toFixed(1)}` }} />
      {capAt != null ? <line x1={60 + (R - 9) * Math.cos(capAt)} y1={60 + (R - 9) * Math.sin(capAt)} x2={60 + (R + 9) * Math.cos(capAt)} y2={60 + (R + 9) * Math.sin(capAt)} style={{ stroke: "var(--h-yellow)", strokeWidth: 2, strokeDasharray: "3 2" }} /> : null}
      <text x="60" y="60" textAnchor="middle" dominantBaseline="central" className="hc-ring-n">{score}</text>
    </svg>
  );
}

/** Today's readiness, compact: the ring, the band, why, seven mornings, then the three parts moving it most. */
export function Readiness({ card }: { card: ReadinessCard }) {
  const s = card.score;
  const spoken = [t("Readiness {n}", { n: s }), t(BAND_WORDS[card.band] ?? card.band), card.why, ...card.parts.map((p) => `${p.name} ${p.score}, ${p.reading}`)].join(". ");
  return (
    <article className="cc-card hc-card" aria-label={spoken}>
      <div className="hc-cap"><span style={{ color: bandInk(s) }}><Icon d={ICON.gauge} size={15} width={2.3} /><b>{t("Readiness")}</b></span><span>{t("This morning")}</span></div>
      {card.cap ? <div className="hc-capped" role="note"><Icon d={ICON.warn} size={14} width={2.3} /><span><b>{t("Capped at {n}:", { n: card.cap.limit })}</b> {card.cap.why}.</span></div> : null}
      <div className="hc-ready" aria-hidden="true">
        <div className="hc-ready-l">
          <Ring score={s} cap={card.cap?.limit} />
          <div>
            <b style={{ color: bandInk(s) }}>{t(BAND_WORDS[card.band] ?? card.band)}</b>
            <span>{card.why}</span>
            <div className="hc-week">
              {card.week.map((d, i) => (
                <span key={d.day} data-today={i === card.week.length - 1 || undefined}>
                  <i style={{ height: `${Math.max(14, d.score ?? 0) * 0.22}px`, background: d.score == null ? "var(--k-well2)" : bandColor(d.score) }} />
                  <small>{new Date(`${d.day}T12:00:00`).toLocaleDateString(undefined, { weekday: "narrow" })}</small>
                </span>
              ))}
              {card.change != null ? <em style={{ color: card.change >= 0 ? "var(--h-mint-ink)" : "var(--h-orange-ink)" }}>{card.change > 0 ? `+${card.change}` : card.change < 0 ? `−${-card.change}` : "0"}</em> : null}
            </div>
          </div>
        </div>
        <div className="hc-parts">
          {card.parts.map((p) => (
            <div key={p.name}>
              <span><b>{p.name}</b><small>{p.reading}</small></span>
              <span className="hc-bar"><i style={{ width: `${p.score}%`, background: partColor(p.score) }} /><u style={{ left: "80%" }} /></span>
              <b className="num" style={{ color: partInk(p.score) }}>{p.score}</b>
            </div>
          ))}
        </div>
      </div>
      <div className="hc-foot"><LinkButton href="/health" className="co-sm">{t("Open readiness")}<Icon d={OUT} size={14} width={2.2} /></LinkButton></div>
    </article>
  );
}

/* ───────────── The metric cards ───────────── */

const LOOK: Record<MetricCard["metric"], { icon: string; hue: CoachHue }> = {
  resting_hr: { icon: ICON.heart, hue: "rose" }, stress: { icon: ICON.pulse, hue: "orange" }, daily_activity: { icon: ICON.shoe, hue: "orange" },
  body: { icon: ICON.body, hue: "mint" }, sleep_night: { icon: ICON.moon, hue: "violet" },
};

const W = 640;

/**
 * Values over days as a line fading down to the axis (resting HR) or dots with a trend (body), the usual band behind.
 * The chart stretches to the card's width; dots are round caps on zero-length strokes, so they stay round.
 */
function Line({ line }: { line: NonNullable<MetricCard["line"]> }) {
  const fade = `hc-fade${useId().replace(/[^\w-]/g, "")}`;
  const H = 96, vals = line.values.filter((v): v is number => v != null);
  const low = Math.min(...vals, ...(line.band ?? [])), high = Math.max(...vals, ...(line.band ?? []));
  const room = Math.max(high - low, 1);
  const lo = low - room * 0.4, hi = high + room * 0.25;
  const n = line.values.length, x = (i: number) => (n > 1 ? 4 + (i / (n - 1)) * (W - 8) : W / 2), y = (v: number) => H - 6 - ((v - lo) / (hi - lo)) * (H - 14);
  const pts = line.values.map((v, i) => (v == null ? null : [x(i), y(v)] as const)).filter((p): p is readonly [number, number] => !!p);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  const hue = `var(--h-${line.hue})`;
  const dot = (p: readonly [number, number], width: number, color: string, key?: number) => (
    <line key={key} x1={p[0]} x2={p[0]} y1={p[1]} y2={p[1]} style={{ stroke: color, strokeWidth: width, strokeLinecap: "round", vectorEffect: "non-scaling-stroke" }} />
  );
  return (
    <div className="hc-pic">
      <svg aria-hidden="true" width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ overflow: "visible" }}>
        <defs>
          <linearGradient id={fade} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: hue, stopOpacity: 0.22 }} /><stop offset="1" style={{ stopColor: hue, stopOpacity: 0 }} /></linearGradient>
        </defs>
        {line.band ? <rect x="0" width={W} y={y(line.band[1])} height={Math.max(1, y(line.band[0]) - y(line.band[1]))} rx="6" style={{ fill: "var(--k-well)" }} /> : null}
        {line.dots ? (
          <>
            {pts.map((p, i) => dot(p, 6, `color-mix(in srgb, ${hue} 45%, transparent)`, i))}
            {line.trend ? <line x1={x(0)} x2={x(n - 1)} y1={y(line.trend[0])} y2={y(line.trend[1])} style={{ stroke: hue, strokeWidth: 2.4, strokeLinecap: "round", vectorEffect: "non-scaling-stroke" }} /> : null}
          </>
        ) : (
          <>
            <path d={`M${pts[0]?.[0] ?? 0} ${H} ${d.replace(/^M/, "L")} L${last?.[0] ?? W} ${H} Z`} style={{ fill: `url(#${fade})` }} />
            <path d={d} fill="none" style={{ stroke: hue, strokeWidth: 2.2, vectorEffect: "non-scaling-stroke", strokeLinejoin: "round", strokeLinecap: "round" }} />
          </>
        )}
        {last ? <>{dot(last, 15, "var(--cc-ring)")}{dot(last, 10, hue)}</> : null}
      </svg>
      {line.band ? <span className="hc-usual" style={{ top: `${(y(line.band[1]) / H) * 100}%` }}>{t("usual")}</span> : null}
      <div className="hc-ticks"><span>{line.ticks[0]}</span><span>{line.ticks[1]}</span><span>{line.ticks[2]}</span></div>
    </div>
  );
}

/** Days as bars in their colour, the goal as a dashed line, today bright. */
function Bars({ bars, goal }: { bars: NonNullable<MetricCard["bars"]>; goal?: number }) {
  const top = Math.max(goal ?? 0, ...bars.map((b) => b.value)) * 1.08 || 1;
  return (
    <div className="hc-bars">
      {goal ? <i className="hc-goal" style={{ bottom: `calc(${(goal / top) * 100}% * 70 / 92 + 22px)` }} /> : null}
      {bars.map((b) => (
        <span key={b.label} data-now={b.now || undefined}>
          <i style={{ height: `${Math.max(3, (b.value / top) * 70)}px`, background: `var(--h-${b.hue})`, opacity: b.now ? 1 : 0.55 }} />
          <small>{b.label}</small>
        </span>
      ))}
    </div>
  );
}

const RINGS_R = [52, 40, 28];

/** Daily activity: three rings, each its share of its target, with the numbers beside them. */
function Rings({ rings }: { rings: NonNullable<MetricCard["rings"]> }) {
  return (
    <div className="hc-rings">
      <svg aria-hidden="true" width="124" height="124" viewBox="0 0 124 124">
        {rings.map((r, i) => {
          const c = 2 * Math.PI * RINGS_R[i], f = Math.min(1, r.value / Math.max(1, r.target));
          return (
            <g key={r.label}>
              <circle cx="62" cy="62" r={RINGS_R[i]} fill="none" style={{ stroke: `color-mix(in srgb, var(--h-${r.hue}) 18%, transparent)`, strokeWidth: 10 }} />
              <circle cx="62" cy="62" r={RINGS_R[i]} fill="none" transform="rotate(-90 62 62)" style={{ stroke: `var(--h-${r.hue})`, strokeWidth: 10, strokeLinecap: "round", strokeDasharray: `${(f * c).toFixed(1)} ${c.toFixed(1)}` }} />
            </g>
          );
        })}
      </svg>
      <ul>
        {rings.map((r) => (
          <li key={r.label}><i style={{ background: `var(--h-${r.hue})` }} /><b className="num">{r.value.toLocaleString()}</b><span>{t("of {n} {what}", { n: r.target.toLocaleString(), what: r.label })}</span></li>
        ))}
      </ul>
    </div>
  );
}

const STRESS_WORDS = [msg("Rest"), msg("Low"), msg("Medium"), msg("High")];
const LANES = ["awake", "rem", "light", "deep"] as const;
const LANE_HUE: Record<(typeof LANES)[number], string> = { awake: "var(--h-orange)", rem: "var(--h-cyan)", light: "color-mix(in srgb, var(--h-violet) 55%, white)", deep: "var(--h-violet)" };
const LANE_WORDS: Record<(typeof LANES)[number], string> = { awake: msg("Awake"), rem: msg("REM"), light: msg("Light"), deep: msg("Deep") };

/** One night: the sky with the time asleep and the score, then the stages in four lanes from bed to wake. */
function Night({ card, night }: { card: MetricCard; night: NonNullable<MetricCard["night"]> }) {
  const span = Math.max(1, night.wake - night.bed), at = (ms: number) => ((ms - night.bed) / span) * 100;
  const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const hhmm = (ms: number) => clock.format(ms);
  // Advance wall-clock hours, so 30/45-minute offsets and a repeated DST hour keep one local tick per label.
  const step = span <= 5 * 3_600_000 ? 1 : span <= 10 * 3_600_000 ? 2 : 3;
  const hours: number[] = [];
  const tick = new Date(night.bed);
  tick.setMinutes(0, 0, 0);
  for (; tick.getTime() < night.wake && hours.length < 12; tick.setHours(tick.getHours() + 1)) {
    const h = tick.getTime();
    if (tick.getMinutes() === 0 && tick.getHours() % step === 0 && at(h) > 12 && at(h) < 88) hours.push(h);
  }
  const sc = night.score;
  return (
    <>
      <div className="hc-sky" aria-hidden="true">
        <div>
          <span className="hc-big num">{card.value}<small>{card.unit}</small> {card.more?.value}<small>{card.more?.unit}</small></span>
          {card.status ? <span className="hc-sky-sub">{card.status}</span> : null}
        </div>
        {sc != null ? (
          <svg width="92" height="92" viewBox="0 0 92 92" className="hc-sky-ring">
            <circle cx="46" cy="46" r="38" fill="none" style={{ stroke: "rgba(255,255,255,0.14)", strokeWidth: 8 }} />
            <circle cx="46" cy="46" r="38" fill="none" transform="rotate(-90 46 46)" style={{ stroke: "#a594ff", strokeWidth: 8, strokeLinecap: "round", strokeDasharray: `${((sc / 100) * 2 * Math.PI * 38).toFixed(1)} ${(2 * Math.PI * 38).toFixed(1)}` }} />
            <text x="46" y="42" textAnchor="middle" className="hc-sky-n">{sc}</text>
            <text x="46" y="60" textAnchor="middle" className="hc-sky-w">{night.word}</text>
          </svg>
        ) : null}
      </div>
      <div className="hc-lanes" aria-hidden="true">
        {LANES.map((l) => (
          <div key={l}>
            <small>{t(LANE_WORDS[l])}</small>
            <span>{night.spans.filter((s) => s.stage === l).map((s, i) => <i key={i} style={{ left: `${at(s.start)}%`, width: `${Math.max(0.6, at(s.end) - at(s.start))}%`, background: LANE_HUE[l] }} />)}</span>
          </div>
        ))}
        <div className="hc-lane-ticks"><small /><span><span>{hhmm(night.bed)}</span>{hours.map((h) => <span key={h} style={{ left: `${at(h)}%` }}>{hhmm(h)}</span>)}<span>{hhmm(night.wake)}</span></span></div>
      </div>
    </>
  );
}

export function Metric({ card }: { card: MetricCard }) {
  const look = LOOK[card.metric];
  const spoken = [card.eyebrow, `${card.value}${card.unit ? ` ${card.unit}` : ""}${card.more ? ` ${card.more.value} ${card.more.unit}` : ""}`, card.status, ...card.tiles.map((x) => `${x.label} ${x.value}${x.unit ? ` ${x.unit}` : ""}`)].filter(Boolean).join(". ");
  const night = card.metric === "sleep_night" && card.night;
  return (
    <article className="cc-card hc-card" aria-label={spoken}>
      <div className="hc-cap"><span style={{ color: inkVar(look.hue) }}><Icon d={look.icon} size={15} width={2.3} /><b>{card.eyebrow}</b></span><span>{card.when}</span></div>
      {night ? <Night card={card} night={night} /> : (
        <div className="hc-top" aria-hidden="true">
          {card.rings ? <Rings rings={card.rings} /> : (
            <div className="hc-num">
              <span className="hc-big num">{card.value}{card.unit ? <small>{card.unit}</small> : null}{card.more ? <> {card.more.value}<small>{card.more.unit}</small></> : null}</span>
              {card.status ? <span className="hc-status" style={{ color: inkVar(card.statusHue ?? look.hue) }}>{card.status}</span> : null}
            </div>
          )}
          {card.rings && card.bars ? <Bars bars={card.bars} goal={card.goal} /> : card.tiles.length ? (
            <div className="hc-tiles">
              {card.tiles.map((x) => <div key={x.label}><b className="num" style={x.hue ? { color: inkVar(x.hue) } : undefined}>{x.value}{x.unit ? <small>{x.unit}</small> : null}</b><span>{x.label}</span></div>)}
            </div>
          ) : null}
        </div>
      )}
      {card.rings && card.status ? <span className="hc-status" style={{ color: inkVar(card.statusHue ?? look.hue) }}>{card.status}</span> : null}
      {card.line ? <Line line={card.line} /> : null}
      {card.bars && !card.rings ? <Bars bars={card.bars} goal={card.goal} /> : null}
      {card.metric === "stress" ? (
        <div className="hc-legend" aria-hidden="true">{(["cyan", "gold", "orange", "rose"] as const).map((h, i) => <span key={h}><i style={{ background: `var(--h-${h})` }} />{t(STRESS_WORDS[i])}</span>)}</div>
      ) : null}
      {night && card.tiles.length ? (
        <div className="hc-tiles hc-tiles-wide">
          {card.tiles.map((x) => <div key={x.label}><b className="num" style={x.hue ? { color: inkVar(x.hue) } : undefined}>{x.value}{x.unit ? <small>{x.unit}</small> : null}</b><span>{x.label}</span></div>)}
        </div>
      ) : null}
      <div className="hc-foot"><LinkButton href={card.href} className="co-sm">{card.hrefLabel}<Icon d={OUT} size={14} width={2.2} /></LinkButton></div>
    </article>
  );
}
