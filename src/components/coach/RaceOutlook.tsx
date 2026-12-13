"use client";
import { LinkButton } from "@/components/ui";
import type { OutlookCard } from "@/data/coach";
import { clock } from "@/lib/format";
import { t } from "@/lib/i18n";
import { HeroShell, hueVar, Icon, inkVar, OUT } from "./CardShell";
import { shortDay } from "@/lib/calendar";

const FLAG = "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7";

/**
 * Where today's prediction sits against the goal on a track, slower to the left. The ends sit half the gap again
 * beyond the two marks (at least 1% of the time), so neither mark touches an edge.
 */
export function trackMarks(seconds: number, goal: number): { today: number; goal: number } {
  const slow = Math.max(seconds, goal), fast = Math.min(seconds, goal);
  const pad = Math.max((slow - fast) / 2, slow * 0.01);
  const at = (s: number) => (slow + pad - s) / (slow - fast + 2 * pad);
  return { today: at(seconds), goal: at(goal) };
}

/** The phone's race prediction against the athlete's goal race and time, number first (board CK3PerformanceDesk). */
export function RaceOutlook({ card }: { card: OutlookCard }) {
  const goal = card.goalSeconds;
  const marks = goal !== undefined ? trackMarks(card.seconds, goal) : null;
  const pct = (f: number) => `${(f * 100).toFixed(2)}%`;
  const gap = goal !== undefined ? card.seconds - goal : 0;
  const status = goal === undefined ? card.title
    : gap > 0 ? t("{gap} off your {goal} goal", { gap: clock(gap), goal: clock(goal) })
    : gap < 0 ? t("{gap} inside your {goal} goal", { gap: clock(-gap), goal: clock(goal) })
    : t("Right on your {goal} goal", { goal: clock(goal) });
  const right = [card.day ? shortDay(card.day) : "", card.daysToGo !== undefined ? (card.daysToGo === 1 ? t("1 day") : t("{n} days", { n: card.daysToGo })) : ""].filter(Boolean).join(" · ");
  const picture = marks && goal !== undefined ? (
    <div className="cc-outlook-track">
      <div role="img" aria-label={t("{distance}: predicted {today}, goal {goal}", { distance: card.distance, today: clock(card.seconds), goal: clock(goal) })}>
        <span style={{ left: pct(marks.goal), background: "var(--fg)" }} />
        <span style={{ left: pct(marks.today), background: hueVar("gold") }} />
      </div>
      <div aria-hidden="true">
        <span style={{ left: pct(marks.goal) }}><b>{t("Goal {time}", { time: clock(goal) })}</b></span>
        <span style={{ left: pct(marks.today), color: inkVar("gold") }}>{t("Now")}</span>
      </div>
    </div>
  ) : null;
  return (
    <HeroShell hue="gold" icon={FLAG} label={card.race || card.distance} right={right} aria={card.title}
      value={clock(card.seconds)} status={status} statusHue="gold" picture={picture}
      tiles={card.others.slice(0, 4).map((o) => ({ value: clock(o.seconds), label: o.name }))}
      read={card.read}
      actions={<LinkButton href="/calendar" className="co-sm">{t("Open calendar")}<Icon d={OUT} size={14} width={2.2} /></LinkButton>} />
  );
}
