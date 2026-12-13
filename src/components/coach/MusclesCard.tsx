"use client";
import { lazy, Suspense } from "react";
import { Button, ErrorBoundary, LinkButton } from "@/components/ui";
import type { MuscleState } from "@/data/strength";
import { freshMuscles, type MusclesCard } from "@/lib/coach/musclesCard";
import { fatiguePaint } from "@/lib/muscleFigure";
import { msg, t } from "@/lib/i18n";
import { Icon, OUT, SlimNote } from "./CardShell";
import { shownWeekday } from "@/lib/coach/items";
import { useThread } from "./thread";

// The Strength page's 3D figure, loaded with three.js only when a strength card is on screen.
const MuscleFigure3D = lazy(() => import("@/components/viz/MuscleFigure3D"));

/** The Strength page's words for a muscle's state. */
const STATE_NAME: Record<MuscleState, string> = { ready: msg("Ready"), recovering: msg("Recovering"), overdue: msg("Overdue") };

const LIFT = "M14.4 14.4 9.6 9.6M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829zM21.5 21.5l-1.4-1.4M3.9 3.9 2.5 2.5M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z";
const STATE_HUE: Record<MuscleState, string> = { ready: "mint", recovering: "violet", overdue: "gold" };

/**
 * Strength right now (board CKD14Cards, "Strength"): the athlete's muscles on the 3D figure, how many groups are
 * ready, the most tired one, the Strength page's three counts and this week's sessions. Asks Coach for a workout for
 * the fresh ones.
 */
export function Muscles({ card }: { card: MusclesCard }) {
  const thread = useThread();
  const fresh = freshMuscles(card);
  const count = (s: MuscleState) => card.muscles.filter((m) => m.state === s).length;
  const tired = card.muscles[0];
  const w = card.week;
  // The Strength page's colours (mint ready, violet recovering, amber overdue), close up where the fatigue is.
  const paint = { dark: fatiguePaint(card.muscles, true), light: fatiguePaint(card.muscles, false) };
  const week = w ? [
    w.sessions === 0 ? t("no sessions") : w.sessions === 1 ? t("1 session") : t("{n} sessions", { n: w.sessions }),
    w.sets ? (w.sets === 1 ? t("1 working set") : t("{n} working sets", { n: w.sets })) : "",
    w.last ? t("last, {name} on {day}", { name: w.last.name, day: shownWeekday(w.last.day) }) : "",
  ].filter(Boolean).join(" · ") : "";
  return (
    <article className="cc-card hc-card hc-strength" aria-label={card.title}>
      <div className="hc-fig">
        <div className="hc-fig-3d">
          <ErrorBoundary fallback={() => null}>
            <Suspense fallback={null}>
              <MuscleFigure3D paint={paint.dark} lightPaint={paint.light} label={t("The muscle figure coloured by state: mint ready, violet recovering, amber overdue.")} />
            </Suspense>
          </ErrorBoundary>
        </div>
        <div className="hc-cap"><span style={{ color: "var(--h-pink-ink)" }}><Icon d={LIFT} size={15} width={2.1} /><b>{t("Strength")}</b></span><span>{t("Right now")}</span></div>
      </div>
      <div className="hc-strength-top">
        <div className="hc-num">
          <span className="hc-big hc-big-words">{card.title}</span>
          {tired ? <span className="hc-sub">{t("Most fatigue: {name} · {note}", { name: tired.name.toLowerCase(), note: tired.note })}</span> : null}
        </div>
        <div className="hc-counts">
          {(["ready", "recovering", "overdue"] as const).map((s) => (
            <div key={s}><b className="num" style={{ color: `var(--h-${STATE_HUE[s]}-ink)` }}>{count(s)}</b><span>{t(STATE_NAME[s])}</span></div>
          ))}
        </div>
      </div>
      {week ? <p className="hc-week-line"><b>{t("This week")}</b> <span className="num">{week}</span></p> : null}
      {/* Each muscle's state and fatigue, for a screen reader; the figure shows them. */}
      <ul className="sr-only">
        {card.muscles.map((m) => <li key={m.name}>{m.name}: {t(STATE_NAME[m.state])}, {m.fatigue}% {t("fatigue, {note}", { note: m.note })}</li>)}
      </ul>
      {card.read ? <SlimNote>{card.read}</SlimNote> : null}
      <div className="hc-foot cc-actions">
        <LinkButton href="/strength" className="co-sm">{t("Open strength")}<Icon d={OUT} size={14} width={2.2} /></LinkButton>
        <Button variant="primary" className="co-sm" disabled={thread.busy || !fresh.length}
          onClick={() => thread.send(t("Suggest a workout for my fresh muscles: {muscles}.", { muscles: fresh.join(", ") }))}>{t("Suggest a workout")}</Button>
      </div>
    </article>
  );
}
