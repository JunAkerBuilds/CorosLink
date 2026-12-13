"use client";
import { LinkButton } from "@/components/ui";
import type { BestsCard } from "@/data/coach";
import { t } from "@/lib/i18n";
import { HeroShell, Icon, inkVar, OUT, tint } from "./CardShell";

const MEDAL = "M7.21 15 2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15M11 12 5.12 2.2M13 12l5.88-9.8M8 7h8M12 22a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 18v-2h-.5";

/**
 * A period's best efforts beside the all-time bests, number then detail (board CK3PerformanceDesk, "Records"):
 * the headline effort big (a new best first), then the table with each new personal best marked.
 */
export function Bests({ card }: { card: BestsCard }) {
  const lead = card.rows.find((r) => r.pb && r.period) ?? card.rows.find((r) => r.period);
  return (
    <HeroShell hue="gold" icon={MEDAL} label={lead ? t("Fastest {effort}", { effort: lead.label }) : card.eyebrow} right={lead?.when} aria={card.title}
      value={lead?.period ?? "–"} status={card.title} statusHue="gold" read={card.read}
      actions={card.href ? <LinkButton href={card.href} className="co-sm">{t("Open activity")}<Icon d={OUT} size={14} width={2.2} /></LinkButton> : undefined}>
      <div className="scroll-x">
        <div className="cc-btable" role="table" aria-label={card.title}>
          <div className="cc-brow" data-head role="row">
            <span role="columnheader">{t("Distance")}</span>
            <span role="columnheader">{card.periodLabel}</span>
            <span role="columnheader">{t("All-time")}</span>
            <span role="columnheader">{t("When")}</span>
          </div>
          {card.rows.map((r) => (
            <div key={r.label} className="cc-brow" role="row">
              <span role="cell">{r.label}</span>
              <span role="cell" className="num" style={r.pb ? { color: inkVar("gold") } : undefined}>{r.period ?? "–"}</span>
              <span role="cell" className="num">{r.pb ? r.period : r.allTime ?? "–"}</span>
              <span role="cell">{r.when ?? r.allTimeWhen ?? "–"}{r.pb ? <span className="cc-chip" style={{ background: tint("gold", 15), color: inkVar("gold") }}>{t("New PB")}</span> : null}</span>
            </div>
          ))}
        </div>
      </div>
    </HeroShell>
  );
}
