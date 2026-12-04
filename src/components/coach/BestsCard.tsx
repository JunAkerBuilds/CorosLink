"use client";
import { LinkButton } from "@/components/ui";
import type { BestsCard } from "@/data/coach";
import { t } from "@/lib/i18n";
import { CardShell, Icon, ICONS, OUT, tint } from "./CardShell";

/** A period's best efforts beside the all-time bests, with each new personal best marked. */
export function Bests({ card }: { card: BestsCard }) {
  return (
    <CardShell id={card.id} hue="orange" icon={ICONS.medal} eyebrow={card.eyebrow} title={card.title} read={card.read}
      actions={card.href ? <LinkButton href={card.href} className="co-sm">{t("Open activity")}<Icon d={OUT} size={14} width={2.2} /></LinkButton> : undefined}>
      <div className="cc-body">
        <div className="scroll-x">
          <div className="cc-table cc-bests" role="table" aria-label={card.title} style={{ minWidth: 420 }}>
            <div className="cc-tr" data-head role="row">
              <span role="columnheader"><span className="sr-only">{t("Effort")}</span></span>
              <span role="columnheader" style={{ color: "var(--h-orange-ink)" }}>{card.periodLabel}</span>
              <span role="columnheader">{t("All-time")}</span>
              <span role="columnheader">{t("When")}</span>
            </div>
            {card.rows.map((r) => (
              <div key={r.label} className="cc-tr cc-row" role="row">
                <span role="cell" style={{ fontWeight: 600 }}>{r.label}</span>
                <span role="cell" className="num" style={{ fontWeight: 800, color: r.pb ? "var(--h-orange-ink)" : undefined }}>{r.period ?? "–"}</span>
                <span role="cell">
                  {r.pb
                    ? <span className="cc-bests-pb" style={{ background: tint("orange", 18), color: "var(--h-orange-ink)" }}>{t("New PB")}</span>
                    : <span className="soft">{r.allTime}{r.allTimeWhen ? <small className="muted">{r.allTimeWhen}</small> : null}</span>}
                </span>
                <span role="cell" className="muted">{r.when ?? "–"}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </CardShell>
  );
}
