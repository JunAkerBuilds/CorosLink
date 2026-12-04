"use client";
// The Zones card (show_zones): the easy / middle / hard split of time in heart rate zones over a period, then one
// stacked bar a week with its date and total time. Each part keeps its own lightness, so the bars read without hue.
import { LinkButton } from "@/components/ui";
import { secondsOf, shareOf, type ZoneSplit, type ZonesCard } from "@/data/coachZones";
import { dayMonth } from "@/lib/calendar";
import { clock } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { CardShell, Icon, ICONS, OUT } from "./CardShell";

const PARTS = [
  { key: "easy", label: msg("Easy Z1–2"), name: msg("easy") },
  { key: "middle", label: msg("Middle Z3"), name: msg("middle") },
  { key: "hard", label: msg("Hard Z4+"), name: msg("hard") },
] as const satisfies readonly { key: keyof ZoneSplit; label: string; name: string }[];

/** "Week of 9 Nov: 5:10:00, easy 70%, middle 22%, hard 8%." */
function weekLabel(monday: string, s: ZoneSplit): string {
  const day = dayMonth(monday);
  if (!secondsOf(s)) return t("Week of {day}: no heart rate time counted", { day });
  return t("Week of {day}: {time}, {parts}", { day, time: clock(secondsOf(s)), parts: PARTS.map((p) => `${t(p.name)} ${shareOf(s, p.key)}%`).join(", ") });
}

export function Zones({ card }: { card: ZonesCard }) {
  return (
    <CardShell id={card.id} hue="violet" icon={ICONS.bars} eyebrow={card.eyebrow} title={card.title} read={card.read}
      actions={<LinkButton href={card.href} className="co-sm">{card.hrefLabel}<Icon d={OUT} size={14} width={2.2} /></LinkButton>}>
      <div className="cc-body">
        <div className="cz-stats">
          {PARTS.map((p) => (
            <div key={p.key} className="cc-stat" data-part={p.key}>
              <span><i aria-hidden="true" className="cz-swatch" />{t(p.label)}</span>
              <span><span className="num cz-ink" style={{ fontSize: 19 }}>{shareOf(card.total, p.key)}</span><small>%</small></span>
            </div>
          ))}
        </div>
        <ul className="cz-weeks" aria-label={t("Time in zones by week")}>
          {card.weeks.map((w) => {
            const all = secondsOf(w);
            return (
              <li key={w.monday} role="img" aria-label={weekLabel(w.monday, w)}>
                <span aria-hidden="true" className="muted">{dayMonth(w.monday)}</span>
                <span aria-hidden="true" className="cz-bar">
                  {all ? PARTS.map((p) => (w[p.key] > 0 ? <span key={p.key} data-part={p.key} style={{ width: `${(w[p.key] / all) * 100}%` }} /> : null)) : null}
                </span>
                <span aria-hidden="true" className="num">{all ? clock(all) : "—"}</span>
              </li>
            );
          })}
        </ul>
        {card.weeksInRange ? <p className="cz-more muted">{t("The newest {n} of {total} weeks", { n: card.weeks.length, total: card.weeksInRange })}</p> : null}
      </div>
    </CardShell>
  );
}
