"use client";
import type { ReactNode } from "react";
import type { CardStat, CoachHue } from "@/data/coach";
import { CARDS_EMPTY, cardStore, setFolded } from "@/data/local/coach";
import { useStore } from "@/data/local/store";
import { t } from "@/lib/i18n";

export const hueVar = (h: CoachHue) => `var(--h-${h})`;
export const inkVar = (h: CoachHue) => `var(--h-${h}-ink)`;
/** A hue as the soft wash behind an icon or a chosen row. */
export const tint = (h: CoachHue, percent = 16) => `color-mix(in srgb, var(--h-${h}) ${percent}%, transparent)`;

/** The icon each kind of card carries in its header tile. */
export const ICONS = {
  run: "M3 12h4l3-8 4 16 3-8h4",
  compare: "M7 20V4M17 4v16M3 8l4-4 4 4M13 16l4 4 4-4",
  fuel: "M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z",
  trend: "M4 18l5-6 4 3 7-9M15 6h5v5",
  today: "M5 17a8 8 0 1 1 14 0M12 13l4-5",
  check: "M4 7l2 2 3-4M4 15l2 2 3-4M13 7h7M13 16h7",
  page: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  question: "M9.5 9a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8M12 17h.01M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18z",
  warn: "M12 9v4M12 17h.01M10.3 4.2L2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z",
  bookmark: "M7 4h10v16l-5-4-5 4z",
  dumbbell: "M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12",
  medal: "M8 3l4 6 4-6M12 21a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 13v3",
  flag: "M5 21V4h11l-2 4 2 4H5",
  body: "M12 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 8h8l-1 6H9zM10 14l-1 7M14 14l1 7",
  bars: "M5 20V12M10 20V5M15 20v-7M20 20V9",
  route: "M6 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 19h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7",
  intervals: "M3 18h3V8h4v10h3V8h4v10h4",
} as const;

export function Icon({ d, size = 17, width = 2.1 }: { d: string; size?: number; width?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      style={{ flex: "none", strokeWidth: width, strokeLinecap: "round", strokeLinejoin: "round" }}>
      <path d={d} />
    </svg>
  );
}

export const TICK = "M5 12l5 5 9-10";
export const CROSS = "M6 6l12 12M18 6L6 18";
export const ARROW = "M5 12h14M13 6l6 6-6 6";
export const OUT = "M8 16L16 8M9 8h7v7";
export const UNDO = "M3 7v6h6M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13";

/** A rounded figure over its label, the way every card writes a number (kcore facts). */
export function Stat({ stat, size }: { stat: CardStat; size?: number }) {
  return (
    <div className="cc-stat">
      <span>
        <span className="num" style={{ fontSize: size, color: stat.hue ? inkVar(stat.hue) : undefined }}>{stat.value}</span>
        {stat.unit ? <small>{stat.unit}</small> : null}
      </span>
      <span>{stat.label}</span>
    </div>
  );
}

/** The one-line read at the foot of a card, behind a dot in the card's colour. */
export function Read({ hue, children }: { hue: CoachHue; children: ReactNode }) {
  return <p className="cc-read"><i aria-hidden="true" style={{ background: hueVar(hue) }} /><span>{children}</span></p>;
}

/** What happened to something a card asked for: a round mark, the outcome and its detail, then buttons. */
export function Outcome({ kind, title, detail, children }: { kind: "done" | "none" | "failed"; title: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="cc-outcome" data-kind={kind} role="status">
      <i aria-hidden="true"><Icon d={kind === "done" ? TICK : kind === "failed" ? CROSS : "M6 12h12"} size={15} width={3} /></i>
      <span><strong>{title}</strong>{detail ? <small>{detail}</small> : null}</span>
      {children ? <span className="cc-outcome-actions">{children}</span> : null}
    </div>
  );
}

/** A small label in a hue, at the right of a card's kicker: "Needs you", "96 % of plan". */
export function Chip({ hue, icon, children }: { hue: CoachHue; icon?: string; children: ReactNode }) {
  return <span className="cc-chip" style={{ background: tint(hue, 15), color: inkVar(hue) }}>{icon ? <Icon d={icon} size={12} width={2.6} /> : null}{children}</span>;
}

export const HAND = "M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15";
/** The gold chip on a card that waits for the athlete. */
export const NeedsYou = () => <Chip hue="gold" icon={HAND}>{t("Needs you")}</Chip>;

/** Coach's own words on a card: the head, "Coach", then two sentences at most. Mint whatever the card's colour. */
export function CoachNote({ children, when, action, live }: { children: ReactNode; when?: string; action?: ReactNode; live?: boolean }) {
  return (
    <div className="cc-ai" aria-live={live ? "polite" : undefined}>
      <span className="cc-ai-by"><img src="/img/coach-head.webp" alt="" width={18} height={18} />{t("Coach")}{when ? <span>{when}</span> : null}{action ? <span className="cc-ai-act">{action}</span> : null}</span>
      <p>{children}</p>
    </div>
  );
}

/**
 * One Coach card: a badge in the card's colour, a grey kicker (chips at its right) and the title, one quiet line,
 * the body, Coach's note, and the buttons at the right. `wait` draws the gold rim of a card that needs the athlete.
 * A foldable card shuts down to its title and Coach's note; the choice is kept in this browser.
 */
export function CardShell({ id, hue, icon, eyebrow, kicker, title, subtitle, label, foldable = true, startsFolded = false, head, chips, wait, read, actions, footer, note, busy, children }: {
  id: string; hue: CoachHue; icon: string; eyebrow: string;
  /** The kicker drawn by the card itself (a workout's sport and day pill), in place of `eyebrow`. */
  kicker?: ReactNode;
  title: string;
  /** One quiet line under the title. */
  subtitle?: ReactNode;
  /** The card's accessible name when the title alone is not enough. */
  label?: string;
  foldable?: boolean; startsFolded?: boolean;
  /** Extra controls in the header, before the fold button. */
  head?: ReactNode;
  /** Chips at the right of the kicker. */
  chips?: ReactNode;
  wait?: boolean;
  /** Coach's read of the card, in Coach's note at the foot of the body. */
  read?: string;
  /** Buttons at the foot of the card, shown while it is open. */
  actions?: ReactNode;
  /** A footer of the card's own instead of the buttons. */
  footer?: ReactNode;
  /** What the data layer said when a button could not do its job. */
  note?: string;
  busy?: boolean;
  children?: ReactNode;
}) {
  const choices = useStore(cardStore, CARDS_EMPTY);
  const folded = foldable && (choices.folded?.[id] ?? startsFolded);
  return (
    <article className="cc-card" aria-label={label ?? title} aria-busy={busy || undefined} data-wait={wait || undefined}>
      <header className="cc-head">
        <span aria-hidden="true" className="cc-tile" style={{ background: tint(hue, 15), color: inkVar(hue) }}><Icon d={icon} size={20} width={2.2} /></span>
        <div className="cc-titles">
          <div className="cc-kickrow">
            {kicker ?? <span className="cc-kick">{eyebrow}</span>}
            {chips ? <span className="cc-chips">{chips}</span> : null}
          </div>
          <h3>{title}</h3>
          {subtitle ? <span className="cc-sub">{subtitle}</span> : null}
        </div>
        {folded ? null : head}
        {foldable ? (
          <button type="button" className="cc-icon" aria-expanded={!folded} aria-label={folded ? t("Show {title}", { title }) : t("Fold {title}", { title })} onClick={() => setFolded(id, !folded)}>
            <span style={{ transform: folded ? "rotate(-90deg)" : undefined }}><Icon d="M6 9l6 6 6-6" size={18} width={2.2} /></span>
          </button>
        ) : null}
      </header>
      {folded ? null : children}
      {read ? <div className="cc-body"><CoachNote>{read}</CoachNote></div> : null}
      {footer ?? (actions && !folded ? <footer className="cc-foot"><div className="cc-actions">{actions}</div></footer> : null)}
      {note ? <p className="cc-note" role="status">{note}</p> : null}
    </article>
  );
}

/** One tile under a hero number: a figure with its unit and a quiet label. */
export interface HeroTile { value: string; unit?: string; label: string; hue?: CoachHue }

/** Coach's note on a number-first card: the head and two sentences, no "Coach" label. */
export function SlimNote({ children }: { children: ReactNode }) {
  return <div className="cc-ai cc-ai-slim"><img src="/img/coach-head.webp" alt="" width={22} height={22} /><p>{children}</p></div>;
}

/**
 * A number-first card (Look B, board CK2Balance): the metric's name in its colour with when it's from at the right,
 * one big number and its status word, the picture beside it, tiles, Coach's slim note, then the buttons.
 */
export function HeroShell({ hue, icon, label, right, value, unit, status, statusHue, picture, tiles, read, foot, actions, aria, children }: {
  hue: CoachHue; icon: string; label: string; right?: ReactNode;
  value: string; unit?: string;
  status?: ReactNode; statusHue?: CoachHue;
  picture?: ReactNode;
  tiles?: readonly HeroTile[];
  read?: string;
  /** Controls at the left of the buttons (a range picker). */
  foot?: ReactNode;
  actions?: ReactNode;
  aria?: string;
  children?: ReactNode;
}) {
  return (
    <article className="cc-card cc-herocard" aria-label={aria ?? label}>
      <div className="cc-hl">
        <span style={{ color: inkVar(hue) }}><Icon d={icon} size={16} width={2.2} />{label}</span>
        {right ? <span aria-live="polite">{right}</span> : null}
      </div>
      <div className="cc-hero" data-pic={picture ? "" : undefined}>
        <div>
          <span className="cc-big num">{value}{unit ? <small>{unit}</small> : null}</span>
          {status ? <span className="cc-status" style={{ color: inkVar(statusHue ?? hue) }}>{status}</span> : null}
        </div>
        {picture ? <div className="cc-hero-pic">{picture}</div> : null}
      </div>
      {tiles?.length ? (
        <div className="cc-tiles" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
          {tiles.map((x) => (
            <div key={x.label}><b className="num" style={x.hue ? { color: inkVar(x.hue) } : undefined}>{x.value}{x.unit ? <small>{x.unit}</small> : null}</b><span>{x.label}</span></div>
          ))}
        </div>
      ) : null}
      {children}
      {read ? <SlimNote>{read}</SlimNote> : null}
      {foot || actions ? <div className="cc-hero-foot">{foot}<div className="cc-actions">{actions}</div></div> : null}
    </article>
  );
}
