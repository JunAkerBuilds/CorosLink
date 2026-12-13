"use client";
// Coach thinking (Restructure canvas section 11, desktop boards CKD11Live / CKD11Done / CKD11Open): while Coach works,
// a trail of what it does (each tool with its icon, the running one ringed, a connector between them) under "Coach is
// thinking… 12 s"; once it answers, the trail folds to "Thought for 28 s" above the answer and opens to what each step
// found. The steps are the working card's (lib/coach/loop), kept with the answer (lib/coach/thought).
import { useEffect, useState } from "react";
import type { CoachHue } from "@/data/coach";
import { thoughtOf, type CoachThought, type ThoughtStep } from "@/lib/coach/thought";
import { t } from "@/lib/i18n";
import { Icon, inkVar, tint } from "./CardShell";

const P = {
  run: "M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z",
  pulse: "M22 12h-4l-3 9L9 3l-3 9H2",
  calendar: "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18",
  trend: "M22 7 13.5 15.5 8.5 10.5 2 17M16 7h6v6",
  fuel: "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7",
  lift: "M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12",
  medal: "M8 3l4 6 4-6M12 21a6 6 0 1 0 0-12 6 6 0 0 0 0 12z",
  flag: "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7",
  note: "M7 4h10v16l-5-4-5 4z",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4",
};

/** Each tool's icon and colour on the trail; tools Coach doesn't know (an MCP server's) get the plain spark. */
function toolLook(tool: string | undefined): { d: string; hue: CoachHue } {
  const n = tool ?? "";
  if (/recap|activit|interval|comparison|route/.test(n)) return { d: P.run, hue: "mint" };
  if (/health|today/.test(n)) return { d: P.pulse, hue: "cyan" };
  if (/calendar|plan/.test(n)) return { d: P.calendar, hue: "violet" };
  if (/trend|load|zones|training/.test(n)) return { d: P.trend, hue: "pink" };
  if (/fuel/.test(n)) return { d: P.fuel, hue: "honey" };
  if (/strength|lift|muscle|exercise|routine|saved_workout|read_workout/.test(n)) return { d: P.lift, hue: "pink" };
  if (/best/.test(n)) return { d: P.medal, hue: "gold" };
  if (/race/.test(n)) return { d: P.flag, hue: "gold" };
  if (/remember/.test(n)) return { d: P.note, hue: "violet" };
  return { d: P.spark, hue: tool ? "mint" : "grey" };
}

function StepIcon({ tool, running }: { tool?: string; running?: boolean }) {
  const look = toolLook(tool);
  return (
    <span aria-hidden="true" className="ct-ic" data-running={running || undefined} style={{ background: tint(look.hue, 16), color: inkVar(look.hue) }}>
      <Icon d={look.d} size={14} width={2.2} />
    </span>
  );
}

/** Seconds since `from`, ticking once a second. */
function useSeconds(from: number, ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking]);
  return Math.max(0, Math.round((now - from) / 1000));
}

const secs = (n: number) => t("{n} s", { n });

/** While Coach works: the header with its seconds, then every step, the running one ringed. */
export function ThinkingLive({ steps, startedAt }: { steps: readonly ThoughtStep[]; startedAt: number }) {
  const seconds = useSeconds(startedAt, true);
  const tools = steps.filter((s) => !s.live);
  const line = steps.length && steps[steps.length - 1].live ? steps[steps.length - 1].text : null;
  return (
    <div className="ct-trail" role="status" aria-live="polite">
      <div className="ct-head">
        <i aria-hidden="true" className="ct-spin" />
        <b className="ct-shimmer">{t("Coach is thinking…")}</b>
        <span className="ct-secs">{secs(seconds)}</span>
      </div>
      {tools.length ? (
        <ol className="ct-steps">
          {tools.map((s) => (
            <li key={s.text} data-running={s.done ? undefined : ""}>
              <StepIcon tool={s.tool} running={!s.done} />
              <span>{s.done ? s.text : `${s.text}…`}<span className="sr-only">{s.done ? t(", done") : t(", in progress")}</span></span>
            </li>
          ))}
        </ol>
      ) : null}
      {line && tools.length ? <span className="ct-line">{line}</span> : null}
    </div>
  );
}

/** Once Coach has answered: "Thought for 28 s", opening to each step and what it found. */
export function ThoughtFold({ thought }: { thought: CoachThought }) {
  const [open, setOpen] = useState(false);
  const steps = thought.steps;
  return (
    <div className="ct-trail" data-done="">
      <button type="button" className="ct-head ct-fold" aria-expanded={open} disabled={!steps.length} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true" className="ct-spark"><Icon d={P.spark} size={14} width={2.2} /></span>
        <b>{t("Thought for")}</b>
        <span className="ct-secs">{secs(thought.seconds)}</span>
        {steps.length ? <span aria-hidden="true" className="ct-chev" style={{ transform: open ? "rotate(90deg)" : undefined }}><Icon d="m9 18 6-6-6-6" size={14} width={2.4} /></span> : null}
      </button>
      {open ? (
        <ol className="ct-steps" data-open="">
          {steps.map((s) => (
            <li key={s.text}>
              <StepIcon tool={s.tool} />
              <span><span>{s.text}</span>{s.found ? <small>{s.found}</small> : null}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

/** Words have started: the trail so far, folded, with the seconds it took to get here. */
export function ThoughtSoFar({ steps, startedAt }: { steps: readonly ThoughtStep[]; startedAt: number }) {
  const seconds = useSeconds(startedAt, false);
  const thought = thoughtOf(steps, seconds);
  return thought ? <ThoughtFold thought={thought} /> : null;
}

/** The app's own Coach at the top of a conversation: searching while it works, idle otherwise (the phone's moods). */
export function CoachMood({ busy, size = 44 }: { busy: boolean; size?: number }) {
  return (
    <picture className="ct-bot" aria-hidden="true">
      <source srcSet="/img/coach-head.webp" media="(prefers-reduced-motion: reduce)" />
      <img src={busy ? "/img/coach-mood-searching.webp" : "/img/coach-mood-idle.webp"} alt="" width={size} height={size} />
    </picture>
  );
}
