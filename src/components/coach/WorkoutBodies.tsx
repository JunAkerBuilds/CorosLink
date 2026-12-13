"use client";
// The middle of a workout card, one picture per sport (Restructure canvas, CK3CreateDesk): the shape as blocks, then
// every step its own filled row in its colour (warm-up gold, work in the sport's colour, rest grey, cool-down blue),
// repeats in one box, targets in pills; lifts in a table with the rest in a block of its own; HYROX stations in race
// order; a swim's sets with a bar for their metres; climbing's routes as dots. The data is built in
// `@/lib/coach/sportCard`; nothing here works a number out.
import { useState, type CSSProperties, type ReactNode } from "react";
import type { BodyExtra, BodyGroup, BodyLift, BodyNumber, BodyRow, BodyShare, BodyStepKind, CoachHue, WorkoutBody } from "@/data/coach";
import type { HubSport } from "@/data/hub";
import { stepHue } from "@/lib/coach/hues";
import { hueVar, Icon, inkVar, tint } from "./CardShell";
import { LiftEditor, type LiftEdit } from "./LiftEditor";
import { t } from "@/lib/i18n";
import { tr } from "@/lib/i18n/react";
import { weightUnit } from "@/lib/units";

/** The icon in a workout card's badge, by sport. */
export const SPORT_ICONS: Record<HubSport, string> = {
  run: "M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0ZM16 17h4M4 13h4",
  trailRun: "m8 3 4 8 5-5 5 15H2L8 3z",
  bike: "M5.5 21a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM18.5 21a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm-3 11.5V14l-3-3 4-3 2 3h2",
  swim: "M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1",
  strength: "M14.4 14.4 9.6 9.6M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829zM21.5 21.5l-1.4-1.4M3.9 3.9 2.5 2.5M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z",
  hyrox: "M6 3h12l4 6-10 13L2 9ZM11 3 8 9l4 13 4-13-3-6M2 9h20",
  xcSki: "m8 3 4 8 5-5 5 15H2L8 3zM4.14 15.08c2.62-1.57 5.24-1.43 7.86.42 2.74 1.94 5.49 2 8.23.19",
  indoorClimb: "M12 2v4M4.93 4.93l2.83 2.83M12 20a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 11v3l2 1",
  bouldering: "M12 2v4M4.93 4.93l2.83 2.83M12 20a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 11v3l2 1",
};

/** A step's bar and blocks: warm-up gold, cool-down blue, rest grey, work in the card's colour. */
function barColor(kind: BodyStepKind, hue: CoachHue): string {
  if (kind === "rest" || kind === "recovery") return "color-mix(in srgb, var(--k-fg3) 55%, transparent)";
  return hueVar(stepHue(kind, hue));
}
/** Warm-ups and cool-downs are tinted rows of their own. */
function rowStyle(kind: BodyStepKind, hue: CoachHue): CSSProperties | undefined {
  if (kind === "warmup") return { background: tint("gold", 11) };
  if (kind === "cooldown") return { background: tint(stepHue("cooldown", hue), 10) };
  return undefined;
}
const pillHue = (kind: BodyStepKind, hue: CoachHue): CoachHue => stepHue(kind, hue);

/** A target as a pill in the step's colour. */
function Pill({ hue, children }: { hue: CoachHue; children: ReactNode }) {
  return <span className="cw-pill" style={{ background: tint(hue, 15), color: inkVar(hue) }}>{children}</span>;
}

/** "2.00 km" as a bold number and a small unit; "15:00" as it is. */
function Amount({ text }: { text: string }) {
  const m = /^(.*?\d)\s+([^\d\s][^\d]*)$/.exec(text.trim());
  return <span className="cw-amt">{m ? <>{m[1]}<small>{m[2]}</small></> : text}</span>;
}

/** The target's first part goes in the pill; what follows a " · " (a zone, % FTP) reads as the effort. */
function splitTarget(target: string): { pill: string; effort: string } {
  const at = target.indexOf(" · ");
  return at < 0 ? { pill: target, effort: "" } : { pill: target.slice(0, at), effort: target.slice(at + 3) };
}

/** Dots for the routes of a climbing block, twelve at most. */
function Pips({ count, hue }: { count: number; hue: CoachHue }) {
  return <span aria-hidden="true" className="cw-pips">{Array.from({ length: Math.min(12, count) }, (_, i) => <i key={i} style={{ background: hueVar(hue) }} />)}</span>;
}

/** One step, filled, with its bar: name, target pill, effort, amount. On a narrow card the pill and effort go under the name. */
function StepRow({ row, hue, climb }: { row: BodyRow; hue: CoachHue; climb?: boolean }) {
  const { pill, effort } = splitTarget(row.target);
  const third = effort || row.rest;
  const ph = pillHue(row.kind, hue);
  if (climb) {
    // Climbing: the grade in its pill, the routes as dots, the time on the right.
    const routes = row.mark ?? 0;
    return (
      <div className="cw-step cw-climb" style={rowStyle(row.kind, hue)} data-kind={row.kind}>
        <i aria-hidden="true" style={{ background: barColor(row.kind, hue) }} />
        <span className="cw-name"><b>{row.name}</b>
          {pill || routes ? <span className="cw-sub">{pill ? <Pill hue={ph}>{pill}</Pill> : null}{routes ? <span>{row.amount}</span> : null}{routes ? <Pips count={routes} hue={ph} /> : null}</span> : null}
        </span>
        {routes ? <span className="cw-amt cw-rest-amt">{row.rest}</span> : <Amount text={row.amount} />}
      </div>
    );
  }
  return (
    <div className="cw-step" style={rowStyle(row.kind, hue)} data-kind={row.kind}>
      <i aria-hidden="true" style={{ background: barColor(row.kind, hue) }} />
      <b className="cw-name">{row.name}</b>
      <span className="cw-sub">{pill ? <Pill hue={ph}>{pill}</Pill> : null}</span>
      <span className="cw-sub cw-effort">{third}</span>
      <Amount text={row.amount} />
    </div>
  );
}

/** Editing on the card: which step is open, how to open one, its form, and the repeat count. */
export interface BodyEdit {
  open: number | null;
  onOpen: (index: number) => void;
  form: (index: number) => ReactNode;
  onRepeats: (block: number, count: number) => void;
  /** Each block's steps by their place in the whole workout, rests marked: where a swim set or a station opens. */
  blocks: readonly { at: number; rest: boolean }[][];
}

/** A row that opens its step's form when clicked, or with Return or Space. */
function Opens({ label, onOpen, className, children }: { label: string; onOpen: () => void; className?: string; children: ReactNode }) {
  return (
    <div role="button" tabIndex={0} className={className ? `cw-edit ${className}` : "cw-edit"} aria-label={label} onClick={onOpen}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}>
      {children}
    </div>
  );
}

/** A repeat: "3×", Repeat, and its rows in one box in the card's colour. Editing, the count has its own nudges. */
function Repeat({ times, hue, children, onCount }: { times: number; hue: CoachHue; children: ReactNode; onCount?: (n: number) => void }) {
  return (
    <div className="cw-rep" style={{ borderColor: tint(hue, 30), background: tint(hue, 6) }}>
      <div className="cw-rep-h">
        {onCount ? (
          <span className="se-step cw-rep-n">
            <button type="button" aria-label={t("Fewer repeats")} onClick={() => onCount(times - 1)}><Icon d="M5 12h14" size={12} width={2.6} /></button>
            <b className="num">{times}×</b>
            <button type="button" aria-label={t("More repeats")} onClick={() => onCount(times + 1)}><Icon d="M12 5v14M5 12h14" size={12} width={2.6} /></button>
          </span>
        ) : <span style={{ background: tint(hue, 20), color: inkVar(hue) }}>{times}×</span>}
        {t("Repeat")}
      </div>
      {children}
    </div>
  );
}

/** Every step in order, repeats boxed, under the table's headings. With `edit`, a step opens as its form in place. */
function StepList({ groups, hue, climb, edit }: { groups: readonly BodyGroup[]; hue: CoachHue; climb?: boolean; edit?: BodyEdit }) {
  const rows = groups.flatMap((g) => g.rows);
  const effort = rows.some((r) => splitTarget(r.target).effort) ? t("Effort") : rows.some((r) => r.rest) ? t("Rest") : "";
  let index = -1;
  return (
    <div className="cw-steps">
      {climb ? null : (
        <div aria-hidden="true" className="cw-steps-h"><span /><span>{t("Step")}</span><span>{rows.some((r) => r.target) ? t("Target") : ""}</span><span>{effort}</span><span>{t("Amount")}</span></div>
      )}
      {groups.map((g, gi) => {
        const lines = g.rows.map((r, ri) => {
          const i = ++index;
          if (!edit) return <StepRow key={ri} row={r} hue={hue} climb={climb} />;
          if (edit.open === i) return <div key={ri} className="cw-open">{edit.form(i)}</div>;
          return <Opens key={ri} label={t("Change {step}", { step: r.name })} onOpen={() => edit.onOpen(i)}><StepRow row={r} hue={hue} climb={climb} /></Opens>;
        });
        return g.repeats > 1 ? <Repeat key={gi} times={g.repeats} hue={hue} onCount={edit ? (n) => edit.onRepeats(gi, n) : undefined}>{lines}</Repeat> : lines;
      })}
    </div>
  );
}

/** Time in power zones, metres by stroke, muscles: a quiet label and a chip for each. */
function Shares({ label, shares, hue }: { label?: string; shares: readonly BodyShare[]; hue: CoachHue }) {
  return (
    <div className="cw-shares">
      {label ? <span>{label}</span> : null}
      <ul>{shares.map((s) => <li key={s.name} style={{ background: tint(hue, 12) }}><b style={{ color: inkVar(hue) }}>{s.name}</b><span>{s.value}</span></li>)}</ul>
    </div>
  );
}

/** Runs, rides, skiing: blocks as tall as they are hard and as wide as they are long; the main set labelled above it. */
export function Strip({ body, hue }: { body: WorkoutBody; hue: CoachHue }) {
  return (
    <div role="img" aria-label={body.label} className="cw-strip">
      {(body.strip ?? []).map((g, gi) => {
        const works = g.segs.some((s) => s.kind === "work");
        const drawn = Math.min(g.repeats, 12), weight = g.segs.reduce((sum, s) => sum + s.weight, 0) * g.repeats;
        const lead = body.list[gi]?.rows.find((r) => r.kind === "work");
        return (
          <div key={gi} className="cw-group" style={{ flex: `${weight} 1 0` }}>
            <span className="cw-cap">{works ? <><b>{g.amount}</b> {g.target || lead?.name}</> : null}</span>
            <span className="cw-blocks">
              {Array.from({ length: drawn }, (_, k) => g.segs.map((s, si) => (
                <i key={`${k}-${si}`} style={{ flex: `${s.weight} 1 0`, height: `${Math.max(14, Math.round(s.height * 100))}%`, background: barColor(s.kind, hue) }} />
              )))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** A swim as its sets: amount and what it is, a bar for the set's metres, the rest on the right. With `edit`, a set
 *  opens as its swim's form (CKD15SwimLift): distance, stroke, rounds and rest. */
function SwimSets({ groups, hue, edit }: { groups: readonly BodyGroup[]; hue: CoachHue; edit?: BodyEdit }) {
  return (
    <div className="cw-steps">
      {groups.map((g, gi) => {
        const at = edit?.blocks[gi]?.find((x) => !x.rest)?.at;
        if (edit && at !== undefined && edit.open === at) return <div key={gi} className="cw-open">{edit.form(at)}</div>;
        const swims = g.rows.filter((r) => r.kind !== "rest"), first = g.rows[0];
        const amount = swims.length > 1 ? `${g.repeats > 1 ? `${g.repeats} × (` : ""}${swims.map((r) => r.amount).join(" + ")}${g.repeats > 1 ? ")" : ""}` : `${g.repeats > 1 ? `${g.repeats} × ` : ""}${first.amount}`;
        const what = swims.length > 1 ? swims.map((r) => r.name).join(" + ") : first.kind === "work" ? first.name : [first.name, first.target].filter(Boolean).join(" · ");
        const pace = swims.length === 1 && first.kind === "work" ? first.target : "";
        const rest = g.rows.map((r) => r.rest).filter(Boolean).join(", ");
        const row = (
          <div key={gi} className="cw-swim" style={rowStyle(first.kind, hue)} data-kind={first.kind}>
            <i aria-hidden="true" style={{ background: barColor(first.kind, hue) }} />
            <span className="cw-swim-m">
              <span><b className="num">{amount}</b> <span>{what}</span></span>
              <span className="cw-swim-bar">
                {pace ? <Pill hue={hue}>{pace}</Pill> : null}
                <span><i style={{ width: `${Math.max(2, Math.round((first.bar ?? 0) * 100))}%`, background: barColor(first.kind, hue) }} /></span>
              </span>
            </span>
            <span className="cw-swim-rest">{rest}</span>
          </div>
        );
        return edit && at !== undefined ? <Opens key={gi} label={t("Change {step}", { step: `${amount} ${what}` })} onOpen={() => edit.onOpen(at)}>{row}</Opens> : row;
      })}
    </div>
  );
}

const RUN_ICON = "M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z";

/** HYROX in race order: each station numbered with the run before it, two to a row; warm-up and cool-down whole rows.
 *  With `edit`, a station opens its form; while one is open the workout reads as a list, runs and all (CKD15Hyrox). */
function Stations({ body, hue, edit }: { body: WorkoutBody; hue: CoachHue; edit?: BodyEdit }) {
  if (edit && edit.open !== null) return <StepList groups={body.list} hue={hue} edit={edit} />;
  type Item = { row: BodyRow; leg?: BodyRow; repeats: number; at?: number };
  const before: Item[] = [], stations: Item[] = [], after: Item[] = [];
  // The run before a station is often a block of its own: it carries over to the next station.
  let leg: BodyRow | undefined;
  body.list.forEach((g, gi) => {
    g.rows.forEach((row, ri) => {
      const at = edit?.blocks[gi]?.[ri]?.at;
      if (row.mark) { stations.push({ row, leg, repeats: g.repeats, at }); leg = undefined; }
      else if (row.kind === "warmup" && !stations.length) before.push({ row, repeats: g.repeats, at });
      else if (row.kind === "cooldown") after.push({ row, repeats: g.repeats, at });
      else leg = row;
    });
  });
  const opens = (it: Item, i: number, row: ReactNode) => (edit && it.at !== undefined ? <Opens key={i} label={t("Change {step}", { step: it.row.name })} onOpen={() => edit.onOpen(it.at!)}>{row}</Opens> : row);
  const whole = (it: Item, i: number) => opens(it, i, (
    <div key={i} className="cw-step cw-whole" style={rowStyle(it.row.kind, hue)}>
      <i aria-hidden="true" style={{ background: barColor(it.row.kind, hue) }} /><b className="cw-name">{it.row.name}</b><Amount text={it.row.amount} />
    </div>
  ));
  return (
    <div className="cw-hyrox">
      {before.map(whole)}
      {stations.length ? <span className="cw-label">{t("Stations, in race order")}</span> : null}
      <div className="cw-stations">
        {stations.map((s, i) => opens(s, i, (
          <div key={i} className="cw-station">
            <i aria-hidden="true" style={{ background: tint(hue, 18), color: inkVar(hue) }}>{s.row.mark}</i>
            <span className="cw-name"><b>{s.repeats > 1 ? `${s.repeats} × ${s.row.name}` : s.row.name}</b>
              {s.leg ? <span className="cw-sub"><Icon d={RUN_ICON} size={12} width={2.2} />{t("after {leg}", { leg: [s.leg.amount, s.leg.name.toLowerCase()].filter(Boolean).join(" ") })}</span>
                : s.row.target ? <span className="cw-sub">{s.row.target}</span> : null}
            </span>
            <Amount text={s.row.amount} />
          </div>
        )))}
      </div>
      {after.map(whole)}
    </div>
  );
}

/* ───────────── Strength ───────────── */

/** A number and its unit, and the green "+2.5" when today goes up on it. */
function Num({ n, up, className }: { n: BodyNumber; up?: string; className?: string }) {
  return (
    <span className={className ? `cw-n ${className}` : "cw-n"}>
      {n.value ? <b className="num">{n.value}</b> : null}
      {n.unit ? <small>{n.unit}</small> : null}
      {up ? <em>{up}</em> : null}
    </span>
  );
}

/** A strength warm-up or cool-down: a tinted row with a dot, its name and how long. */
function Extras({ label, items, hue }: { label: string; items: readonly BodyExtra[]; hue: CoachHue }) {
  if (!items.length) return null;
  return (
    <div className="cw-block">
      <span className="cw-label">{label}</span>
      {items.map((x, i) => (
        <div key={i} className="cw-extra" style={{ background: tint(hue, 11) }}>
          <i aria-hidden="true" style={{ background: hueVar(hue) }} />
          <span>{x.name}</span>
          <Num n={x.amount} />
        </div>
      ))}
    </div>
  );
}

const liftWords = (l: BodyLift): string => {
  if (l.kind === "rest") return t("Rest {time}", { time: l.rest });
  const each = [l.each.value, l.each.unit].filter(Boolean).join(" ");
  return [l.name, l.sets === 1 ? t("1 set of {each}", { each }) : t("{n} sets of {each}", { n: l.sets, each }),
    l.load === "bodyweight" ? t("bodyweight") : l.load ? `${l.load.value} ${l.load.unit}` : "", l.rest ? t("{time} rest", { time: l.rest }) : ""].filter(Boolean).join(", ");
};

/** What a set is, under the "Reps" heading: 6, 45 s, 1:30, to lap button. */
const perSet = (n: BodyNumber): BodyNumber => ({ value: n.value, unit: n.unit === "s hold" ? "s" : n.unit === "reps" || n.unit === "rep" || n.unit === "hold" ? "" : n.unit });

/** Warm-up, then one row per exercise (sets × reps, weight, rest in a block of its own), then cool-down. With
 *  `onLift`, a lift's row opens it as a form in the table (`edit` then holds the table being edited). */
export function StrengthBody({ body, hue, edit, onLift }: { body: WorkoutBody; hue: CoachHue; edit?: LiftEdit; onLift?: (i: number) => void }) {
  const lifts = body.lifts ?? [];
  // The weights are in the units the card was drawn in.
  const loadUnit = lifts.map((l) => (l.load && l.load !== "bodyweight" ? l.load.unit : "")).find(Boolean) || weightUnit();
  return (
    <div className="cw-strength">
      <Extras label={body.before && body.before.length > 1 ? t("Warm-ups") : t("Warm-up")} items={body.before ?? []} hue="gold" />
      {edit ? <LiftEditor edit={edit} /> : lifts.length ? (
        <div role="group" aria-label={lifts.map(liftWords).join("; ")} className="cw-lifts">
          <div aria-hidden="true" className="cw-lift cw-lift-head">
            <span className="cw-lift-name">{t("Lifts")}</span><span>{t("Sets")}</span><span /><span>{t("Reps")}</span><span>{loadUnit}</span><span className="cw-lift-rest">{t("Rest")}</span>
          </div>
          {lifts.map((l, i) => (
            <div key={i} className="cw-lift" data-kind={l.kind}>
              {onLift && l.kind === "lift"
                ? <button type="button" className="cw-lift-name cw-lift-open" aria-label={t("Change {step}", { step: l.name })} onClick={() => onLift(i)}>{l.name}</button>
                : <span className="cw-lift-name">{l.name}</span>}
              {l.kind === "lift" ? (
                <>
                  <Num n={{ value: String(l.sets), unit: "" }} className="cw-c" />
                  <span aria-hidden="true" className="cw-x">×</span>
                  <Num n={perSet(l.each)} up={l.up?.on === "each" ? l.up.by : undefined} className="cw-c" />
                  {l.load === "bodyweight" ? <span className="cw-bw">{t("Bodyweight")}</span> : l.load ? <Num n={{ value: l.load.value, unit: "" }} up={l.up?.on === "load" ? l.up.by : undefined} /> : <span />}
                </>
              ) : <><span /><span /><span /><span /></>}
              <span className="cw-lift-rest">{l.rest ? <b className="num">{l.rest}</b> : null}</span>
            </div>
          ))}
        </div>
      ) : null}
      <Extras label={body.after && body.after.length > 1 ? t("Cool-downs") : t("Cool-down")} items={body.after ?? []} hue={stepHue("cooldown", hue)} />
      {body.works?.length ? <span className="cw-works">{tr("Works {muscles}", { muscles: <b>{body.works.join(", ")}</b> })}</span> : null}
    </div>
  );
}

/** The fold under a decided card: "Show 4 steps". */
function Fold({ open, set, label }: { open: boolean; set: (v: boolean) => void; label: string }) {
  return (
    <button type="button" className="cw-fold" aria-expanded={open} onClick={() => set(!open)}>
      <span>{open ? t("Hide steps") : label}</span>
      <span style={{ transform: open ? "rotate(180deg)" : undefined }}><Icon d="M6 9l6 6 6-6" size={16} width={2.4} /></span>
    </button>
  );
}

/** "Show 8 steps" / "Show 5 exercises" for a decided card's fold. */
function foldLabel(body: WorkoutBody): string {
  const n = body.count, one = n === 1;
  switch (body.unit) {
    case "exercises": return one ? t("Show 1 exercise") : t("Show {n} exercises", { n });
    case "sets": return one ? t("Show 1 set") : t("Show {n} sets", { n });
    case "stations": return one ? t("Show 1 station") : t("Show {n} stations", { n });
    default: return one ? t("Show 1 step") : t("Show {n} steps", { n });
  }
}

/**
 * The picture and every step of one workout, by its sport. Until the athlete decides, everything shows (the desktop
 * has the room); once the card is decided (`folded`), the steps fold under the shape.
 */
export function SportBody({ body, hue, sport, folded, edit, lifts, onLift }: { body: WorkoutBody; hue: CoachHue; sport?: HubSport; folded?: boolean; edit?: BodyEdit; lifts?: LiftEdit; onLift?: (i: number) => void }) {
  const [open, setOpen] = useState(false);
  const shut = !!folded && !open;
  const shares = body.shares?.length ? <Shares label={body.sharesLabel} shares={body.shares} hue={hue} /> : null;
  const fold = folded ? <Fold open={open} set={setOpen} label={foldLabel(body)} /> : null;

  if (body.kind === "strength" && body.lifts) return <>{shut ? fold : <><StrengthBody body={body} hue={hue} edit={lifts} onLift={onLift} />{fold}</>}</>;
  if (body.kind === "simple") {
    const row = body.list[0]?.rows[0];
    if (!row) return null;
    if (edit && edit.open === 0) return <div className="cw-open">{edit.form(0)}</div>;
    const { pill, effort } = splitTarget(row.target);
    const simple = (
      <div className="cw-simple">
        <span>
          <Amount text={row.amount} />
          <span className="cw-sub">{pill ? <Pill hue={hue}>{pill}</Pill> : <span>{t("No target set")}</span>}{effort ? <span>{effort}</span> : null}</span>
        </span>
        {sport ? <span aria-hidden="true" style={{ color: inkVar(hue) }}><Icon d={SPORT_ICONS[sport]} size={30} width={2} /></span> : null}
      </div>
    );
    return edit ? <Opens label={t("Change {step}", { step: row.name })} onOpen={() => edit.onOpen(0)}>{simple}</Opens> : simple;
  }
  const list = body.kind === "swim" ? <SwimSets groups={body.list} hue={hue} edit={edit} />
    : body.kind === "hyrox" ? <Stations body={body} hue={hue} edit={edit} />
    : <StepList groups={body.list} hue={hue} climb={body.kind === "climb"} edit={edit} />;
  return (
    <div className="cw-body">
      {body.kind === "intervals" ? <Strip body={body} hue={hue} /> : null}
      {shut ? null : <div role="group" aria-label={body.kind === "intervals" ? undefined : body.label}>{list}</div>}
      {shut ? null : shares}
      {fold}
    </div>
  );
}
