"use client";
// Our own drop-down: the same pill and glass menu on macOS, Windows, Linux and the web, where <select> opens the
// system's menu. `Select` keeps the <select> API (option/optgroup children, onChange with e.target.value), so pages
// written for a native select work unchanged; `Dropdown` takes a plain list. With `flyout`, a `Select`'s optgroups
// open side by side: the groups on the left, the open group's choices beside them.
import {
  Children, forwardRef, isValidElement, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState,
  type ChangeEvent, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";

interface Item { value: string; label: string; disabled?: boolean; group?: string }

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

interface MenuProps {
  items: Item[];
  value: string;
  onPick: (value: string) => void;
  label?: string;
  labelledBy?: string;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  id?: string;
  title?: string;
  /** Shown on the button while no item is chosen (a drop-down of actions, such as Export). */
  placeholder?: string;
  /** Groups open as a fly-out: their names in one column, the open group's items in the next. */
  flyout?: boolean;
}

const Menu = forwardRef<HTMLButtonElement, MenuProps>(function Menu({ items, value, onPick, label, labelledBy, disabled, className, style, id, title, placeholder, flyout }, ref) {
  const listId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => button.current as HTMLButtonElement);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{ left: number; top: number; minWidth: number; up: boolean; host: HTMLElement } | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const chosen = items.findIndex((o) => o.value === value);
  const shown = items[chosen]?.label ?? placeholder ?? "";
  const groupNames = [...new Set(items.map((o) => o.group).filter((g): g is string => !!g))];
  const groups = groupNames.length;
  // A fly-out needs every choice in a group; otherwise the groups stay headings in one list.
  const split = !!flyout && groups > 1 && items.every((o) => o.group);
  /** The most rows a column shows: the whole list, or in a fly-out its longest group (or the groups themselves). */
  const longest = split ? Math.max(groups, ...groupNames.map((g) => items.filter((o) => o.group === g).length)) : items.length;
  /** Fly-out: whether the arrow keys walk the groups (left column) or the open group's choices. */
  const [inGroups, setInGroups] = useState(false);
  /** Fly-out: the group the pointer rests on, opened after a short wait so it can cross a row on its way to the choices. */
  const [hovered, setHovered] = useState<string | null>(null);
  const usable = (k: number) => !!items[k] && !items[k].disabled;
  const pane = split ? items[active]?.group ?? groupNames[0] : undefined;
  const step = (from: number, by: 1 | -1) => {
    // In a fly-out the arrows stay inside the open group.
    const within = split ? items[from]?.group ?? pane : undefined;
    for (let k = from + by; k >= 0 && k < items.length; k += by) if (usable(k) && (!split || items[k].group === within)) return k;
    return from;
  };
  const groupHasUsable = (group: string) => items.some((o, k) => o.group === group && usable(k));
  /** Opens a group: on its current choice when that is in it, else on its first choice. */
  const openGroup = (group: string) => {
    const first = items.findIndex((o, k) => o.group === group && usable(k));
    if (first < 0) return;
    const landing = items[chosen]?.group === group && usable(chosen) ? chosen : first;
    setActive((a) => (items[a]?.group === group ? a : landing));
  };
  const stepGroup = (by: 1 | -1) => {
    for (let i = groupNames.indexOf(pane ?? "") + by; i >= 0 && i < groupNames.length; i += by) {
      if (groupHasUsable(groupNames[i])) { openGroup(groupNames[i]); return; }
    }
  };
  const edgeGroup = (by: 1 | -1) => {
    for (let i = by === 1 ? 0 : groupNames.length - 1; i >= 0 && i < groupNames.length; i += by) {
      if (groupHasUsable(groupNames[i])) { openGroup(groupNames[i]); return; }
    }
  };

  const show = () => {
    if (disabled) return;
    setActive(usable(chosen) ? chosen : items.findIndex((_, k) => usable(k)));
    setInGroups(false);
    setHovered(null);
    setOpen(true);
  };
  const hide = (focus = true) => { setOpen(false); setHovered(null); if (focus) button.current?.focus(); };
  const pick = (k: number) => {
    if (!usable(k)) return;
    hide();
    if (items[k].value !== value) onPick(items[k].value);
  };

  // Inside an open modal <dialog> so top-layer inertness doesn't block the menu, else on <body> so cards don't clip it.
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const tall = Math.min(332, longest * 34 + (split ? 0 : groups * 28) + 14);
    const up = r.bottom + 6 + tall > window.innerHeight && r.top - 6 - tall > 0;
    const host = button.current.closest("dialog") ?? document.body;
    setPlace({ left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 180) - 8)), top: up ? r.top - 6 : r.bottom + 6, minWidth: r.width, up, host });
  }, [open, longest, groups, split]);

  // Once drawn, a menu wider than the room to its right (a fly-out's two columns) slides back inside the window.
  useLayoutEffect(() => {
    if (!open || !place || !box.current) return;
    const most = Math.max(8, window.innerWidth - box.current.offsetWidth - 8);
    if (place.left > most) setPlace({ ...place, left: most });
  }, [open, place, pane]);

  useEffect(() => {
    if (!open || hovered === null) return;
    const wait = setTimeout(() => { openGroup(hovered); setHovered(null); }, 110);
    return () => clearTimeout(wait);
    // Only the group under the pointer while open restarts the wait.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hovered]);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !button.current?.contains(t)) hide(false);
    };
    const moved = (e: Event) => { if (!box.current?.contains(e.target as Node)) hide(false); };
    const left = () => hide(false);
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", left);
    window.addEventListener("blur", left);
    menu.current?.focus();
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", left);
      window.removeEventListener("blur", left);
    };
  }, [open]);

  useEffect(() => { if (open) menu.current?.querySelector(`[data-k="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [open, active]);

  // Typing jumps to a choice starting with the letters, as a native select does; one letter again moves to the next.
  const jump = (key: string, from: number, now: number) => {
    const text = (now - typed.current.at < 700 ? typed.current.text : "") + key.toLowerCase();
    typed.current = { text, at: now };
    const start = text.length === 1 ? from + 1 : Math.max(0, from);
    for (let i = 0; i < items.length; i++) {
      const k = (start + i) % items.length;
      if (usable(k) && items[k].label.toLowerCase().startsWith(text)) return k;
    }
    return -1;
  };
  const isLetter = (e: KeyboardEvent) => e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey;

  const onButtonKey = (e: KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(); }
    // A drop-down of actions acts only from its open menu.
    else if (isLetter(e) && placeholder === undefined) {
      const k = jump(e.key, chosen, e.timeStamp);
      if (k >= 0 && items[k].value !== value) onPick(items[k].value);
    }
  };
  const onMenuKey = (e: KeyboardEvent) => {
    // A fly-out: Left goes to the groups, where Up and Down change group; Right or Enter comes back to its choices.
    if (split && e.key === "ArrowLeft") { e.preventDefault(); setInGroups(true); return; }
    if (split && inGroups) {
      if (e.key === "ArrowDown") { e.preventDefault(); stepGroup(1); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); stepGroup(-1); return; }
      if (e.key === "Home") { e.preventDefault(); edgeGroup(1); return; }
      if (e.key === "End") { e.preventDefault(); edgeGroup(-1); return; }
      if (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ") { e.preventDefault(); setInGroups(false); return; }
    }
    const inPane = (k: number) => !split || items[k]?.group === pane;
    const edge = (by: 1 | -1) => { for (let k = by === 1 ? 0 : items.length - 1; k >= 0 && k < items.length; k += by) if (usable(k) && inPane(k)) return k; return active; };
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => step(a, 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => step(a, -1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(edge(1)); }
    else if (e.key === "End") { e.preventDefault(); setActive(edge(-1)); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(active); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); hide(); }
    else if (isLetter(e)) { const k = jump(e.key, active, e.timeStamp); if (k >= 0) { setActive(k); setInGroups(false); } }
  };

  const check = <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  const arrow = <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="M4.5 2.5L8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  const rows: ReactNode[] = [];
  items.forEach((o, k) => {
    if (split && o.group !== pane) return;
    if (!split && o.group && o.group !== items[k - 1]?.group) rows.push(<li key={`g${k}`} role="presentation" className="dd-group">{o.group}</li>);
    rows.push(
      <li key={k} id={`${listId}-${k}`} data-k={k} role="option" aria-selected={k === chosen} aria-disabled={o.disabled || undefined}
        data-active={k === active && !o.disabled && !(split && inGroups) ? "" : undefined}
        onMouseEnter={() => { setHovered(null); if (!o.disabled) { setActive(k); setInGroups(false); } }} onClick={() => pick(k)}>
        <span>{o.label}</span>{check}
      </li>,
    );
  });
  // The groups, each opening its choices beside it.
  const activeGroupIndex = split && pane ? groupNames.indexOf(pane) : -1;
  const groupRows = split ? groupNames.map((g, gi) => (
    <li key={g} id={`${listId}-g-${gi}`} role="option" aria-selected={g === pane} aria-disabled={!groupHasUsable(g) || undefined}
      data-open={g === pane ? "" : undefined} data-active={g === pane && inGroups ? "" : undefined}
      data-chosen={items[chosen]?.group === g ? "" : undefined}
      onMouseEnter={() => { if (groupHasUsable(g)) setHovered(g); }} onMouseLeave={() => setHovered(null)}
      onClick={() => { if (!groupHasUsable(g)) return; setHovered(null); openGroup(g); setInGroups(false); menu.current?.focus(); }}>
      <span>{g}</span>{arrow}
    </li>
  )) : null;

  return (
    <>
      <button ref={button} type="button" id={id} title={title} style={style} className={cx("select", "dd", className)}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-label={label ? `${label}: ${shown}` : undefined} aria-labelledby={labelledBy}
        disabled={disabled} onClick={() => (open ? hide() : show())} onKeyDown={onButtonKey}>
        <span>{shown}</span>
      </button>
      {open && place ? createPortal(
        // The glass and its rim sit on the outer box so they stay put while a long list scrolls inside.
        <div ref={box} className="dd-menu" data-up={place.up || undefined} data-flyout={split ? "" : undefined}
          style={{ left: place.left, top: place.top, minWidth: place.minWidth }}>
          {groupRows ? <ul role="presentation" className="dd-list dd-groups">{groupRows}</ul> : null}
          <ul ref={menu} id={listId} role="listbox" aria-label={split && pane ? (label ? `${label}: ${pane}` : pane) : label} tabIndex={-1} className="dd-list"
            aria-activedescendant={split && inGroups && activeGroupIndex >= 0 ? `${listId}-g-${activeGroupIndex}` : usable(active) ? `${listId}-${active}` : undefined} onKeyDown={onMenuKey}>
            {rows}
          </ul>
        </div>,
        place.host,
      ) : null}
    </>
  );
});

export interface DropdownOption<T extends string | number> { value: T; label: string; disabled?: boolean }

/** A drop-down over a plain list of choices; with `value` null and a `placeholder`, a drop-down of actions. */
export function Dropdown<T extends string | number>({ label, value, options, onChange, disabled, small, className, placeholder }: {
  /** Read out for the button and the menu. */
  label: string;
  value: T | null;
  placeholder?: string;
  options: readonly DropdownOption<T>[];
  onChange: (next: T) => void;
  disabled?: boolean;
  small?: boolean;
  className?: string;
}) {
  const items = options.map((o) => ({ value: String(o.value), label: o.label, disabled: o.disabled }));
  return (
    <Menu items={items} value={value === null ? "" : String(value)} label={label} disabled={disabled} className={cx(small && "dd-small", className)}
      placeholder={placeholder} onPick={(v) => { const o = options.find((x) => String(x.value) === v); if (o) onChange(o.value); }} />
  );
}

/** The text of an option's children, as a native select shows it. */
function textOf(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

type ChildProps = { children?: ReactNode; value?: string | number | readonly string[]; label?: string; disabled?: boolean };

/** Reads <option> and <optgroup> children (through fragments and arrays) into a list. */
function itemsOf(children: ReactNode, group?: string, out: Item[] = []): Item[] {
  Children.forEach(children, (child) => {
    if (!isValidElement<ChildProps>(child)) return;
    const { props } = child;
    if (child.type === "option") {
      const label = textOf(props.children);
      out.push({ value: props.value !== undefined ? String(props.value) : label, label, disabled: props.disabled, group });
    } else if (child.type === "optgroup") {
      itemsOf(props.children, props.label, out);
    } else {
      itemsOf(props.children, group, out);
    }
  });
  return out;
}

type SelectProps = Omit<ComponentProps<"select">, "onChange" | "ref"> & {
  field?: boolean;
  /** Optgroups open as a fly-out (groups, then the open group's options) instead of headings in one list. */
  flyout?: boolean;
  onChange?: (e: ChangeEvent<HTMLSelectElement>) => void;
};

/** Drop-in for <select>: the same props and children, drawn as our own menu. */
export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select(
  { className, field, flyout, children, value, defaultValue, onChange, disabled, style, id, title, "aria-label": ariaLabel, "aria-labelledby": labelledBy },
  ref,
) {
  const items = itemsOf(children);
  const [own, setOwn] = useState(() => String(defaultValue ?? items[0]?.value ?? ""));
  const current = value !== undefined ? String(value) : own;
  const pick = (next: string) => {
    if (value === undefined) setOwn(next);
    // Pages read e.target.value, as from a native select.
    const target = { value: next } as HTMLSelectElement;
    onChange?.({ target, currentTarget: target } as ChangeEvent<HTMLSelectElement>);
  };
  return (
    <Menu ref={ref} items={items} value={current} onPick={pick} label={ariaLabel} labelledBy={labelledBy}
      disabled={disabled} style={style} id={id} title={title} flyout={flyout} className={cx(field && "select-field", className)} />
  );
});
