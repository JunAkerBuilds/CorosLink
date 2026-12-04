"use client";
import { LinkButton } from "@/components/ui";
import type { OutlookCard } from "@/data/coach";
import { clock } from "@/lib/format";
import { t } from "@/lib/i18n";
import { CardShell, hueVar, Icon, ICONS, inkVar, OUT, Stat } from "./CardShell";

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

/** The phone's race prediction against the athlete's goal race and time. */
export function RaceOutlook({ card }: { card: OutlookCard }) {
  const goal = card.goalSeconds;
  const marks = goal !== undefined ? trackMarks(card.seconds, goal) : null;
  const pct = (f: number) => `${(f * 100).toFixed(2)}%`;
  return (
    <CardShell id={card.id} hue="blue" icon={ICONS.flag} eyebrow={card.eyebrow} title={card.title} read={card.read}
      actions={<LinkButton href="/calendar" className="co-sm">{t("Open calendar")}<Icon d={OUT} size={14} width={2.2} /></LinkButton>}>
      <div className="cc-body">
        <div className="cc-outlook-top">
          <Stat stat={{ label: t("Predicted {distance}", { distance: card.distance }), value: clock(card.seconds), hue: "blue" }} size={30} />
          {goal !== undefined ? <Stat stat={{ label: t("Goal"), value: clock(goal) }} /> : null}
          {card.daysToGo !== undefined ? <Stat stat={{ label: t("Days to go"), value: String(card.daysToGo) }} /> : null}
        </div>
        {marks && goal !== undefined ? (
          <div className="cc-outlook-track">
            <div role="img" aria-label={t("{distance}: predicted {today}, goal {goal}", { distance: card.distance, today: clock(card.seconds), goal: clock(goal) })}>
              <span style={{ left: pct(marks.today), background: hueVar("blue") }} />
              <span style={{ left: pct(marks.goal), background: "var(--fg)" }} />
            </div>
            <div aria-hidden="true">
              <span style={{ left: pct(marks.today), color: inkVar("blue") }}>{t("Today")}</span>
              <span style={{ left: pct(marks.goal) }}>{t("Goal")}</span>
            </div>
          </div>
        ) : null}
        {card.others.length ? (
          <div className="cc-outlook-tiles">
            {card.others.map((o) => (
              <span key={o.name} className="cc-inset"><span className="muted">{o.name}</span><b className="num">{clock(o.seconds)}</b></span>
            ))}
          </div>
        ) : null}
      </div>
    </CardShell>
  );
}
