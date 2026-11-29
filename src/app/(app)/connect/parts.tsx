"use client";
// The pieces of the Profile and connections page (/connect): areas, one row per connection, and the board that
// counts them for the filters and the jump bar. The desktop's own areas (desktop/renderer/parts) are built from these.
import { createContext, useContext, useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { Button, LinkButton } from "@/components/ui";
import { shownUnder, tally, toneOf, type ConnectFilter, type MonoHue, type Standing, type Tally } from "@/lib/connections";
import { msg, t } from "@/lib/i18n";

// MARK: The board

interface AreaEntry { id: string; title: string }

/** Every area and row on the page, as they mount, and the filter the athlete picked. */
class Board {
  private rows = new Map<string, { area: string; standing: Standing }>();
  private areaList = new Map<string, AreaEntry>();
  private listeners = new Set<() => void>();
  private snapshot: { filter: ConnectFilter; counts: Tally; areas: AreaEntry[] } = { filter: "all", counts: tally([]), areas: [] };
  private filter: ConnectFilter = "all";

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  get = () => this.snapshot;

  private changed() {
    this.snapshot = { filter: this.filter, counts: tally(this.rows.values()), areas: [...this.areaList.values()] };
    for (const listener of this.listeners) listener();
  }
  setFilter(filter: ConnectFilter) { this.filter = filter; this.changed(); }
  putArea(entry: AreaEntry) { this.areaList.set(entry.id, entry); this.changed(); }
  dropArea(id: string) { this.areaList.delete(id); this.changed(); }
  putRow(key: string, area: string, standing: Standing) {
    const now = this.rows.get(key);
    if (now?.area === area && now.standing === standing) return;
    this.rows.set(key, { area, standing });
    this.changed();
  }
  dropRow(key: string) { if (this.rows.delete(key)) this.changed(); }
}

const BoardContext = createContext<Board | null>(null);
const AreaContext = createContext<string>("");

export function ConnectBoard({ children }: { children: ReactNode }) {
  const [board] = useState(() => new Board());
  return <BoardContext.Provider value={board}>{children}</BoardContext.Provider>;
}

const EMPTY = new Board();
function useBoard() {
  const board = useContext(BoardContext) ?? EMPTY;
  const state = useSyncExternalStore(board.subscribe, board.get, board.get);
  return { board, ...state };
}

// MARK: Small parts

export function Pill({ standing = "quiet", children }: { standing?: Standing; children: ReactNode }) {
  return <span className="cn-pill" data-tone={toneOf(standing)}>{children}</span>;
}

export function Mono({ hue, children }: { hue: MonoHue; children: string }) {
  return <span aria-hidden="true" className="cn-mono" data-hue={hue}>{children}</span>;
}

export function Problem({ text }: { text: string | null | undefined }) {
  return text ? <p role="alert" className="cn-problem">{text}</p> : null;
}

// MARK: Filters and the jump bar

const FILTERS: { id: ConnectFilter; label: string }[] = [
  { id: "all", label: msg("All") }, { id: "ok", label: msg("Connected") }, { id: "warn", label: msg("Needs attention") }, { id: "off", label: msg("Not set up") },
];

export function ConnectFilters() {
  const { board, filter, counts } = useBoard();
  return (
    <div role="group" aria-label={t("Show")} className="cn-filters">
      {FILTERS.map((f) => (
        <button key={f.id} type="button" aria-pressed={filter === f.id} data-filter={f.id} onClick={() => board.setFilter(f.id)}>
          <span aria-hidden="true" className="cn-dot" />{t(f.label)}<span className="cn-filter-n">{counts[f.id]}</span>
        </button>
      ))}
    </div>
  );
}

export function ConnectJump() {
  const { areas, counts } = useBoard();
  if (areas.length < 2) return null;
  return (
    <nav aria-label={t("Jump to")} className="cn-jump">
      {areas.map((area) => {
        const n = counts.areas[area.id];
        return (
          <a key={area.id} href={`#cn-${area.id}`}>
            {area.title}{n?.of ? <span>{n.on}/{n.of}</span> : null}
          </a>
        );
      })}
    </nav>
  );
}

// MARK: Areas and rows

/** One area card (Training data, Maps…): an icon, its title, perhaps one action, then its rows. */
export function ConnectArea({ id, title, icon, action, children }: { id: string; title: string; icon: string; action?: ReactNode; children: ReactNode }) {
  const board = useContext(BoardContext);
  const heading = useId();
  useEffect(() => {
    board?.putArea({ id, title });
    return () => board?.dropArea(id);
  }, [board, id, title]);
  return (
    <AreaContext.Provider value={id}>
      <section className="card cn-area" id={`cn-${id}`} aria-labelledby={heading}>
        <header className="cn-area-head">
          <span aria-hidden="true" className="cn-area-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }}><path d={icon} /></svg>
          </span>
          <h3 id={heading}>{title}</h3>
          {action}
        </header>
        {children}
      </section>
    </AreaContext.Provider>
  );
}

/** A link in an area's head, such as Coach settings. */
export function AreaLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className="cn-area-action" href={href}>{children}</Link>;
}

export interface RowAction {
  label: string;
  /** Goes there. */
  href?: string;
  /** Does it. */
  run?: () => void;
  disabled?: boolean;
}

/**
 * One connection: its monogram, name, how it connects, where it stands and one action. With `children` and no
 * action of its own, the action opens the row to show them (its sign-in, key or settings); `control` takes the
 * action's place (a switch).
 */
export function ConnectRow({ id, mono, hue, name, how, standing, status, action, control, busy, children, openLabel }: {
  id: string; mono: string; hue: MonoHue; name: string; how: string; standing: Standing; status: string;
  action?: RowAction | null; control?: ReactNode; busy?: boolean; children?: ReactNode;
  /** The opening action's word; "Manage" when the row is set up, "Set up" when it isn't. */
  openLabel?: string;
}) {
  const { board, filter } = useBoard();
  const area = useContext(AreaContext);
  const key = `${area}:${id}`;
  const [open, setOpen] = useState(false);
  const panel = useId();
  useEffect(() => { board.putRow(key, area, standing); }, [board, key, area, standing]);
  useEffect(() => () => board.dropRow(key), [board, key]);

  const primary = standing === "off" || standing === "warn";
  const variant = primary ? "primary" : "glass";
  let act: ReactNode = null;
  if (control) act = control;
  else if (action?.href) act = <LinkButton href={action.href} variant={variant} aria-label={`${action.label}, ${name}`}>{action.label}</LinkButton>;
  else if (action?.run) act = <Button variant={variant} disabled={action.disabled} onClick={action.run} aria-label={`${action.label}, ${name}`}>{action.label}</Button>;
  else if (children) {
    const label = open ? t("Close") : openLabel ?? (primary ? t("Set up") : t("Manage"));
    act = <Button variant={open ? "glass" : variant} aria-expanded={open} aria-controls={panel} aria-label={`${label}, ${name}`} onClick={() => setOpen(!open)}>{label}</Button>;
  }

  return (
    <div className="cn-row" hidden={!shownUnder(filter, standing)} aria-busy={busy}>
      <div className="cn-row-main">
        <Mono hue={hue}>{mono}</Mono>
        <span className="cn-row-name"><b>{name}</b><span className="cn-how">{how}</span></span>
        <Pill standing={standing}>{status}</Pill>
        <span className="cn-row-act">{act}</span>
      </div>
      {open && children ? <div className="cn-row-panel" id={panel}>{children}</div> : null}
    </div>
  );
}

/** Choices that aren't set up yet, as small chips under an area's rows; shown only under All. */
export function ConnectChips({ label, chips }: { label: string; chips: readonly { id: string; name: string; standing: Standing; href?: string }[] }) {
  const { filter } = useBoard();
  if (!chips.length) return null;
  return (
    <div className="cn-chips" hidden={filter !== "all"}>
      <span className="cn-chips-label">{label}</span>
      <span className="cn-chips-list">
        {chips.map((chip) => chip.href
          ? <Link key={chip.id} href={chip.href} data-tone={chip.standing}><span aria-hidden="true" className="cn-dot" />{chip.name}</Link>
          : <span key={chip.id} data-tone={chip.standing}><span aria-hidden="true" className="cn-dot" />{chip.name}</span>)}
      </span>
    </div>
  );
}
