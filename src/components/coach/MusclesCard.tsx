"use client";
import { Button, LinkButton } from "@/components/ui";
import type { MuscleState } from "@/data/strength";
import { freshMuscles, type MusclesCard } from "@/lib/coach/musclesCard";
import { msg, t } from "@/lib/i18n";
import { CardShell, Icon, ICONS, OUT } from "./CardShell";
import { useThread } from "./thread";

/** The Strength page's words for a muscle's state. */
const STATE_NAME: Record<MuscleState, string> = { ready: msg("Ready"), recovering: msg("Recovering"), overdue: msg("Overdue") };

/** Each muscle's fatigue as a bar with the Strength page's state, most tired first; asks Coach for a workout for the fresh ones. */
export function Muscles({ card }: { card: MusclesCard }) {
  const thread = useThread();
  const fresh = freshMuscles(card);
  return (
    <CardShell id={card.id} hue="lime" icon={ICONS.body} eyebrow={card.eyebrow} title={card.title} read={card.read}
      actions={<>
        <LinkButton href="/strength" className="co-sm">{t("Open Strength")}<Icon d={OUT} size={14} width={2.2} /></LinkButton>
        <Button variant="primary" className="co-sm" disabled={thread.busy || !fresh.length}
          onClick={() => thread.send(t("Suggest a workout for my fresh muscles: {muscles}.", { muscles: fresh.join(", ") }))}>{t("Suggest a workout")}</Button>
      </>}>
      <ul className="cc-muscles">
        {card.muscles.map((m) => (
          <li key={m.name} title={m.note}>
            <span>{m.name}</span>
            <span className="cc-muscle-bar" data-state={m.state} aria-hidden="true"><i style={{ width: `${Math.max(m.fatigue, 2)}%` }} /></span>
            <span data-state={m.state}>{t(STATE_NAME[m.state])}<span className="sr-only"> · {m.fatigue}% {t("fatigue, {note}", { note: m.note })}</span></span>
          </li>
        ))}
      </ul>
    </CardShell>
  );
}
