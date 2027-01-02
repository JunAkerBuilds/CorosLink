// One workout, one activity. The same run can reach the store twice: from the phone (COROS's id, with COROS's
// detail) and read from the watch (Local mode's `coros-<start>-<type>` id, with a FIT file), or from CorosLink's
// watch archive by the move. COROS and the watch round a start differently, so a copy is the same workout when the
// sport matches and the starts are within two minutes.
//
// The rule, kept here only (LocalStore runs it on every write, the launch runs it over everything once):
// - Keep COROS's id when one copy has it (the phone and Training Hub know the workout by it); between watch copies,
//   the one with more data (detail with a route, streams, laps), then the earlier id.
// - Before a copy goes, the kept one takes what only it had: summary fields, detail (its missing parts), Coach's
//   notes, strength corrections, the FIT file. Nothing only one copy has is lost.
// - Merged ids are remembered, so a later watch sync writing the old id again goes straight to the kept one.
// A watch workout with a FIT file and no detail gets its detail from the FIT, as the watch sync makes it.
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { compareNotes, readNote } from "@/lib/ai/workoutNote";
import type { ActivityDetailBody } from "@/data/sync/native";
import { untouched, watchOrder } from "@/data/sync/strengthCorrections";
import type { LocalStore } from "../localStore";
import { activityDetailBody } from "../watch/engine/activityItems";
import { recordingFromFit } from "../watch/engine/activityRecording";
import type { Sport } from "../watch/engine/workoutSummary";

/** Two copies are one workout when their starts are this close (seconds). */
export const SAME_START_S = 120;
const FIT_ID = /^[A-Za-z0-9._-]{1,80}$/;

type Body = Record<string, unknown>;
type Sets = ActivityDetailBody["sets"];
export interface Change { collection: string; id: string; body?: object; deleted?: true }
export interface Copy { id: string; body: Body; detail?: Body }

/** COROS's own activity ids are numbers; the watch's are `coros-<start>-<type>`. */
export const isCorosId = (id: string): boolean => /^\d+$/.test(id);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** The same sport (COROS's code when both have one) and starts within SAME_START_S. */
export function sameWorkout(a: Body, b: Body): boolean {
  const sa = num(a.start), sb = num(b.start);
  if (sa === undefined || sb === undefined || Math.abs(sa - sb) > SAME_START_S) return false;
  const ca = num(a.sportCode), cb = num(b.sportCode);
  return ca !== undefined && cb !== undefined ? ca === cb : a.sport === b.sport;
}

const filled = (v: unknown) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0);

/** How much a detail shows: a map, then streams (charts), then laps (splits), then zones. */
export function detailScore(detail: Body | undefined): number {
  if (!detail) return 0;
  return (filled(detail.route) ? 8 : 0) + (filled(detail.streams) ? 4 : 0) + (filled(detail.laps) ? 2 : 0) + (filled(detail.zones) ? 1 : 0);
}

/** The copy to keep: COROS's id first, then more detail, then more summary fields, then the smaller id. */
export function keeper(copies: readonly Copy[]): Copy {
  const fields = (c: Copy) => Object.values(c.body).filter(filled).length;
  return [...copies].sort((a, b) =>
    Number(isCorosId(b.id)) - Number(isCorosId(a.id)) || detailScore(b.detail) - detailScore(a.detail) || fields(b) - fields(a) || a.id.localeCompare(b.id))[0];
}

/** `kept` with what only `other` has added; nothing of `kept` is replaced. */
export function fillIn(kept: Body, other: Body): Body {
  const out = { ...kept };
  for (const [k, v] of Object.entries(other)) if (!filled(out[k]) && filled(v)) out[k] = v;
  const a = kept.streams as Body | undefined, b = other.streams as Body | undefined;
  if (a && b && (a.axis === "time" || a.axis === "distance") && a.axis === b.axis && Array.isArray(a.x) && sameNumbers(a.x, b.x)) {
    const streams = { ...a };
    for (const [key, values] of Object.entries(b)) {
      if (!filled(a[key]) && Array.isArray(values) && values.length === a.x.length) streams[key] = values;
    }
    out.streams = streams;
  }
  return out;
}

/** The detail from a watch FIT file, as the watch sync makes it; null when the file can't be read. */
export function detailFromFit(fit: Uint8Array, sport: string, thresholdHR?: number): Body | null {
  try {
    const recording = recordingFromFit(fit);
    return recording ? activityDetailBody(recording, sport as Sport, thresholdHR) : null;
  } catch {
    return null;
  }
}

/** The store as the rule reads it. */
export interface Items {
  get(collection: string, id: string): Body | undefined;
  list(collection: string): { id: string; body: Body }[];
}

/**
 * The changes that fold `drop` into `keep`: the kept activity and detail filled in, notes and corrections moved,
 * then the dropped copy's items deleted.
 */
export function mergeChanges(keep: Copy, drop: Copy, items: Items): Change[] {
  const out: Change[] = [];
  const body = fillIn(keep.body, { ...drop.body, id: keep.id });
  if (JSON.stringify(body) !== JSON.stringify(keep.body)) out.push({ collection: "activity", id: keep.id, body });
  if (drop.detail) {
    const detail = keep.detail ? fillIn(keep.detail, drop.detail) : drop.detail;
    if (JSON.stringify(detail) !== JSON.stringify(keep.detail)) out.push({ collection: "activity.detail", id: keep.id, body: detail });
    out.push({ collection: "activity.detail", id: drop.id, deleted: true });
  }
  // Coach's notes on the workout: `workout.<activity id>.<language>`.
  for (const note of items.list("ai.note")) {
    const m = /^workout\.(.+)\.([^.]+)$/.exec(note.id);
    if (!m || m[1] !== drop.id) continue;
    const id = `workout.${keep.id}.${m[2]}`;
    const existing = items.get("ai.note", id);
    const held = readNote(existing), incoming = readNote(note.body);
    if (!existing || (incoming && (!held || compareNotes(incoming, held) > 0))) {
      out.push({ collection: "ai.note", id, body: { ...note.body, key: keep.id } });
    }
    out.push({ collection: "ai.note", id: note.id, deleted: true });
  }
  const correction = items.get("strength.correction", drop.id);
  if (correction) {
    if (!items.get("strength.correction", keep.id)) out.push({ collection: "strength.correction", id: keep.id, body: correction });
    out.push({ collection: "strength.correction", id: drop.id, deleted: true });
  }
  const journal = items.get("activity.journal", drop.id);
  if (journal) {
    if (!items.get("activity.journal", keep.id)) out.push({ collection: "activity.journal", id: keep.id, body: journal });
    out.push({ collection: "activity.journal", id: drop.id, deleted: true });
  }
  // The same workout, so the part kept is the same part (activityTrim.ts places it on the kept copy's recording).
  const trim = items.get("activity.trim", drop.id);
  if (trim) {
    if (!items.get("activity.trim", keep.id)) out.push({ collection: "activity.trim", id: keep.id, body: trim });
    out.push({ collection: "activity.trim", id: drop.id, deleted: true });
  }
  out.push({ collection: "activity", id: drop.id, deleted: true });
  return out;
}

/** Groups of two or more copies of one workout among `activities`, each sorted by start. */
export function duplicateGroups(activities: readonly { id: string; body: Body }[]): { id: string; body: Body }[][] {
  const timed = activities.filter((a) => num(a.body.start) !== undefined).sort((a, b) => num(a.body.start)! - num(b.body.start)!);
  const groups: { id: string; body: Body }[][] = [];
  const used = new Set<string>();
  for (let i = 0; i < timed.length; i++) {
    if (used.has(timed[i].id)) continue;
    const group = [timed[i]];
    for (let j = i + 1; j < timed.length && num(timed[j].body.start)! - num(timed[i].body.start)! <= SAME_START_S; j++) {
      if (!used.has(timed[j].id) && sameWorkout(timed[i].body, timed[j].body)) group.push(timed[j]);
    }
    if (group.length > 1) { groups.push(group); group.forEach((a) => used.add(a.id)); }
  }
  return groups;
}

export interface RulesHost {
  /** Local mode's FIT files (watch/fit/<id>.fit). */
  fitFolder: string;
  /** Where merged ids are remembered. */
  ledger: string;
  parseFit?: (request: { fit: Uint8Array; sport: string; thresholdHR?: number }) => Promise<Body | null>;
  log?: (line: string) => void;
}

/**
 * How a FIT file's strength sets are read (activityRecording's `setsFrom`): 2 counts every set that isn't a rest, as a
 * phone does; 1 counted only those marked active. Sets read under an older rule are read again once (`fillSets`).
 */
export const SETS_RULE = 2;

/**
 * The streams a detail carries only from a FIT file read here (activityItems' streams): 1 adds the running dynamics
 * (ground contact, vertical oscillation, stride length); 2 the watch's clock along a distance axis (`elapsedS`), which
 * best efforts are timed by. A detail made before carries none of them, so each run's or swim's is read again from its
 * FIT file once (`fillDynamics`).
 */
export const DYNAMICS_RULE = 2;
const FIT_STREAMS = ["groundContactMs", "verticalOscillationCm", "strideM", "elapsedS"] as const;
/**
 * The sports those streams are read again for: the runs the activity page charts running dynamics for, and swims,
 * whose best efforts are timed by the clock too.
 */
const FIT_STREAM_SPORTS = new Set<string>(["run", "indoorRun", "trailRun", "track", "poolSwim", "openWater"]);

/**
 * How a FIT file's records are read (activityRecording's `timedRecords`): 1 makes one sample of the records sharing a
 * time. Before, each was a sample of its own, so a file that splits a moment over several left every chart mostly
 * empty. Those details are made again from their FIT file once (`refillSplit`).
 */
export const RECORDS_RULE = 1;
const CHARTED = ["speedMps", "hr", "elevationM", "cadence", "powerW"] as const;

/** The share of a detail's samples each charted stream has a reading at. */
function coverage(streams: Body): number[] {
  const n = Array.isArray(streams.x) ? streams.x.length : 0;
  return n ? CHARTED.flatMap((k) => (Array.isArray(streams[k]) ? [(streams[k] as unknown[]).filter((v) => num(v) !== undefined).length / n] : [])) : [];
}

/** Whether two readings end at the same point of one recording: on the watch's clock, or at the same distance. */
function sameEnd(had: Body, made: Body): boolean {
  const end = (v: unknown) => (Array.isArray(v) ? num(v[v.length - 1]) : undefined);
  const a = end(had.x), b = had.axis === "time" && made.axis === "distance" ? end(made.elapsedS) : had.axis === made.axis ? end(made.x) : undefined;
  return a !== undefined && a === b;
}

/** The same numbers in the same order. */
function sameNumbers(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Whether `next` is `had` read again under a newer rule: every set of `had` (by its start) and more. Sets from
 * elsewhere (COROS's, a phone's under the same rule) aren't.
 */
export function widens(had: unknown, next: unknown): boolean {
  const before = watchOrder(had as Sets), after = watchOrder(next as Sets);
  if (after.length <= before.length) return false;
  const starts = new Set(after.map((s) => s.startS));
  return before.every((s) => starts.has(s.startS));
}

/**
 * A correction made over `had` laid over `next` instead: each set keeps its own fix, found by its start, and a set
 * only `next` has comes in as the watch logged it, where it was done. Null when the correction wasn't made over `had`
 * (a phone's, counted as `next` already is).
 */
export function remapCorrection(correction: unknown, had: unknown, next: unknown): Body | null {
  const c = correction as { sets?: unknown; count?: unknown } | null;
  const before = watchOrder(had as Sets), after = watchOrder(next as Sets);
  if (!c || !Array.isArray(c.sets) || c.count !== before.length) return null;
  const indexAt = new Map(after.map((s, k) => [s.startS, k]));
  const moved = before.map((s) => indexAt.get(s.startS));
  if (moved.some((k) => k === undefined)) return null;
  const logged = untouched(next as Sets);
  const taken = new Set(moved);
  const fresh = after.map((_, k) => k).filter((k) => !taken.has(k));
  const sets: unknown[] = [];
  for (const fix of c.sets as unknown[]) {
    const source = (fix as { source?: unknown } | null)?.source;
    // A set added by hand stays where it was; a fix for no set of the old reading never applied, and still doesn't.
    if (source === undefined) { sets.push(fix); continue; }
    if (!Number.isInteger(source) || (source as number) < 0 || (source as number) >= moved.length) continue;
    const k = moved[source as number]!;
    while (fresh.length && fresh[0] < k) sets.push(logged[fresh.shift()!]);
    sets.push({ ...(fix as Body), source: k });
  }
  for (const k of fresh) sets.push(logged[k]);
  return { ...(correction as Body), sets, count: after.length };
}

/** The rule, run by the store (LocalStore.attachRules) and once at launch. */
export class ActivityRules {
  private aliases: Record<string, string>;
  private busy = false;
  private readonly pending = new Set<string>();
  private repairs = Promise.resolve();

  /** Parse one FIT at a time. A phone may have supplied the missing recording while we waited. */
  private repair(id: string, file: string, sport: string, setsOnly: boolean): void {
    if (this.pending.has(id)) return;
    this.pending.add(id);
    this.repairs = this.repairs.then(async () => {
      try {
        const detail = await this.host.parseFit!({ fit: await readFile(file), sport, thresholdHR: this.thresholdHR() });
        const current = this.store.get("activity", id);
        if (!current || (current.sport ?? "other") !== sport || !detail) return;
        const had = this.store.get("activity.detail", id);
        if (!setsOnly && !had && Object.values(detail).some(filled)) {
          this.store.write([{ collection: "activity.detail", id, body: detail }]);
        } else if (sport === "strength" && had && !filled(had.sets) && filled(detail.sets)) {
          this.store.write([{ collection: "activity.detail", id, body: { ...had, sets: detail.sets } }]);
        } else if (setsOnly && !filled(detail.sets)) {
          this.noSets.add(id);
          this.saveNoSets();
        }
      } catch { this.host.log?.("A FIT detail could not be restored. It will be retried on launch."); }
      finally { this.pending.delete(id); }
    });
  }

  whenRepaired(): Promise<void> { return this.repairs; }
  /** Strength workouts whose FIT file holds no sets: never read again (kept beside the ledger). */
  private readonly noSets = new Set<string>();
  private readonly noSetsFile: string;
  /** The SETS_RULE the sets here were read under (kept beside the ledger; 0 before it was kept). */
  private setsRule = 0;
  private readonly setsRuleFile: string;
  /** The DYNAMICS_RULE the runs here were last read under (kept beside the ledger; 0 before it was kept). */
  private dynamicsRule = 0;
  private readonly dynamicsRuleFile: string;
  /** The RECORDS_RULE the details here were read under (kept beside the ledger; 0 before it was kept). */
  private recordsRule = 0;
  private readonly recordsRuleFile: string;

  constructor(private readonly store: LocalStore, private readonly host: RulesHost) {
    try { this.aliases = JSON.parse(readFileSync(host.ledger, "utf8")) as Record<string, string>; } catch { this.aliases = {}; }
    this.noSetsFile = path.join(path.dirname(host.ledger), "activity-no-sets.json");
    try {
      const ids = JSON.parse(readFileSync(this.noSetsFile, "utf8")) as unknown;
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === "string") this.noSets.add(id);
    } catch { /* none yet */ }
    this.setsRuleFile = path.join(path.dirname(host.ledger), "activity-sets-rule.json");
    try { this.setsRule = num(JSON.parse(readFileSync(this.setsRuleFile, "utf8"))) ?? 0; } catch { /* none yet */ }
    this.dynamicsRuleFile = path.join(path.dirname(host.ledger), "activity-dynamics-rule.json");
    try { this.dynamicsRule = num(JSON.parse(readFileSync(this.dynamicsRuleFile, "utf8"))) ?? 0; } catch { /* none yet */ }
    this.recordsRuleFile = path.join(path.dirname(host.ledger), "activity-records-rule.json");
    try { this.recordsRule = num(JSON.parse(readFileSync(this.recordsRuleFile, "utf8"))) ?? 0; } catch { /* none yet */ }
  }

  private saveNoSets(): void {
    const temp = `${this.noSetsFile}.tmp`;
    try { writeFileSync(temp, JSON.stringify([...this.noSets])); renameSync(temp, this.noSetsFile); } catch { /* read once more after a restart */ }
  }

  /** Whether a strength workout's detail still waits for the watch's sets from its FIT file; the file, if so. */
  private setsFile(a: { id: string; body: Body }): string | null {
    if (a.body.sport !== "strength" || this.noSets.has(a.id)) return null;
    const had = this.store.get("activity.detail", a.id);
    if (!had || filled(had.sets)) return null;
    const file = this.fit(a.id);
    return file && existsSync(file) ? file : null;
  }

  /** A strength workout whose sets were read under an older SETS_RULE: its FIT file, to read them again. */
  private rereadFile(a: { id: string; body: Body }): string | null {
    if (a.body.sport !== "strength" || !filled(this.store.get("activity.detail", a.id)?.sets)) return null;
    const file = this.fit(a.id);
    return file && existsSync(file) ? file : null;
  }

  /**
   * Every strength workout whose detail came without the watch's sets (a phone's, or read before C-LINK kept them),
   * once at launch: each FIT file is read and parsed off the main thread (`parse`: the FIT worker), one at a time.
   * Under a newer SETS_RULE, once: the workouts found without sets are looked at again, and sets read under the older
   * rule are read again, a correction made over them moved onto the new ones. The number of workouts that got sets.
   */
  async fillSets(parse: (request: { fit: Uint8Array; sport: string }) => Promise<Body | null>): Promise<number> {
    const again = this.setsRule < SETS_RULE;
    let got = 0, none = again, failed = false;
    if (again) this.noSets.clear();
    for (const a of this.store.list("activity")) {
      const file = this.setsFile(a) ?? (again ? this.rereadFile(a) : null);
      if (!file) continue;
      try {
        const sets = (await parse({ fit: await readFile(file), sport: "strength" }))?.sets;
        const had = this.store.get("activity.detail", a.id);
        if (had && filled(had.sets)) {
          if (!widens(had.sets, sets)) continue;
          const correction = remapCorrection(this.store.get("strength.correction", a.id), had.sets, sets);
          this.store.write([{ collection: "activity.detail", id: a.id, body: { ...had, sets } }, ...(correction ? [{ collection: "strength.correction", id: a.id, body: correction }] : [])]);
          got++;
        } else if (!filled(sets)) { this.noSets.add(a.id); none = true; }
        else if (had) { this.store.write([{ collection: "activity.detail", id: a.id, body: { ...had, sets } }]); got++; }
      } catch (e) {
        failed = true;
        this.host.log?.(`Strength sets weren't read from a FIT file (${e instanceof Error ? e.name : "error"})`);
      }
    }
    if (none) this.saveNoSets();
    // A pass cut short is made again at the next launch; a whole one is kept.
    if (again && !failed) {
      this.setsRule = SETS_RULE;
      const temp = `${this.setsRuleFile}.tmp`;
      try { writeFileSync(temp, JSON.stringify(SETS_RULE)); renameSync(temp, this.setsRuleFile); } catch { /* read again at the next launch */ }
    }
    return got;
  }

  /**
   * A run or swim whose detail has charts without all of the FIT file's streams, with a FIT file here (`files`, the
   * FIT folder's names): the file, to read them from. The file is looked for first, so a history synced from a phone,
   * with no FIT files here, never has its details read on the main thread.
   */
  private dynamicsFile(a: { id: string; body: Body }, files: ReadonlySet<string>): string | null {
    if (!FIT_STREAM_SPORTS.has(String(a.body.sport))) return null;
    const file = this.fit(a.id);
    if (!file || !files.has(`${a.id}.fit`)) return null;
    const streams = this.store.get("activity.detail", a.id)?.streams as Body | undefined;
    if (!streams || !Array.isArray(streams.x) || FIT_STREAMS.every((k) => streams[k] !== undefined)) return null;
    return file;
  }

  /**
   * Under a newer DYNAMICS_RULE, once at launch: every run or swim whose detail came without some of the FIT file's
   * streams (made before they were sent) gets the missing ones from its FIT file, read off the main thread (`parse`: the
   * FIT worker), one at a time. They're added to the detail as it is, and only onto the same samples, so a detail made
   * from another recording keeps its own charts. The number of activities that got any.
   */
  async fillDynamics(parse: (request: { fit: Uint8Array; sport: string }) => Promise<Body | null>): Promise<number> {
    if (this.dynamicsRule >= DYNAMICS_RULE) return 0;
    let got = 0, failed = false;
    let files: Set<string>;
    try { files = new Set(await readdir(this.host.fitFolder)); }
    catch (e) { files = new Set(); failed = (e as NodeJS.ErrnoException).code !== "ENOENT"; }
    for (const a of this.store.list("activity")) {
      const file = this.dynamicsFile(a, files);
      if (!file) continue;
      try {
        const made = (await parse({ fit: await readFile(file), sport: String(a.body.sport) }))?.streams as Body | undefined;
        // Read again: the detail may have changed while the file was parsed.
        const had = this.store.get("activity.detail", a.id);
        const streams = had?.streams as Body | undefined;
        if (!had || !streams || !made || !sameNumbers(made.x, streams.x)) continue;
        const added = Object.fromEntries(FIT_STREAMS.flatMap((k) => (streams[k] === undefined && Array.isArray(made[k]) ? [[k, made[k]]] : [])));
        if (!Object.keys(added).length) continue;
        this.store.write([{ collection: "activity.detail", id: a.id, body: { ...had, streams: { ...streams, ...added } } }]);
        got++;
      } catch (e) {
        failed = true;
        this.host.log?.(`A FIT file's streams weren't read again (${e instanceof Error ? e.name : "error"})`);
      }
    }
    // A pass cut short is made again at the next launch; a whole one is kept.
    if (!failed) {
      this.dynamicsRule = DYNAMICS_RULE;
      const temp = `${this.dynamicsRuleFile}.tmp`;
      try { writeFileSync(temp, JSON.stringify(DYNAMICS_RULE)); renameSync(temp, this.dynamicsRuleFile); } catch { /* read again at the next launch */ }
    }
    return got;
  }

  /**
   * Under a newer RECORDS_RULE, once at launch: every activity with a FIT file here whose charts are full of gaps gets
   * its streams and zones from that file again, off the main thread, one at a time. Only when the new reading is of the
   * same recording and has fewer gaps; the rest of the detail stays. The number of activities made again.
   */
  async refillSplit(parse: (request: { fit: Uint8Array; sport: string; thresholdHR?: number }) => Promise<Body | null>): Promise<number> {
    if (this.recordsRule >= RECORDS_RULE) return 0;
    let got = 0, failed = false, looked = 0;
    let files: Set<string>;
    try { files = new Set(await readdir(this.host.fitFolder)); }
    catch (e) { files = new Set(); failed = (e as NodeJS.ErrnoException).code !== "ENOENT"; }
    for (const a of this.store.list("activity")) {
      const file = this.fit(a.id);
      if (!file || !files.has(`${a.id}.fit`)) continue;
      // A long history is looked through in steps, so the app stays responsive.
      if (++looked % 25 === 0) await new Promise((resolve) => setImmediate(resolve));
      const before = this.store.get("activity.detail", a.id);
      if (!before?.streams || !coverage(before.streams as Body).some((share) => share < 0.75)) continue;
      try {
        // Zones keep the threshold they were counted by: the fourth one ends just under it.
        const under = Array.isArray(before.zones) && before.zones.length === 5 ? num((before.zones[3] as Body | null)?.toBpm) : undefined;
        const made = await parse({ fit: await readFile(file), sport: String(a.body.sport ?? "other"), thresholdHR: under === undefined ? this.thresholdHR() : under + 1 });
        // Read again: the detail may have changed while the file was parsed.
        const had = this.store.get("activity.detail", a.id);
        const old = had?.streams as Body | undefined, next = made?.streams as Body | undefined;
        if (!had || !old || !made || !next || !sameEnd(old, next)) continue;
        const total = (streams: Body) => coverage(streams).reduce((sum, share) => sum + share, 0);
        if (total(next) <= total(old)) continue;
        this.store.write([{ collection: "activity.detail", id: a.id, body: { ...had, streams: next, ...(filled(made.zones) ? { zones: made.zones } : {}) } }]);
        got++;
      } catch (e) {
        failed = true;
        this.host.log?.(`A FIT file wasn't read again (${e instanceof Error ? e.name : "error"})`);
      }
    }
    // A pass cut short is made again at the next launch; a whole one is kept.
    if (!failed) {
      this.recordsRule = RECORDS_RULE;
      const temp = `${this.recordsRuleFile}.tmp`;
      try { writeFileSync(temp, JSON.stringify(RECORDS_RULE)); renameSync(temp, this.recordsRuleFile); } catch { /* read again at the next launch */ }
    }
    return got;
  }

  private items(): Items {
    return { get: (c, id) => this.store.get(c, id), list: (c) => this.store.list(c) };
  }

  private remember(drop: string, keep: string): void {
    this.aliases[drop] = keep;
    for (const [from, to] of Object.entries(this.aliases)) if (to === drop) this.aliases[from] = keep;
    const temp = `${this.host.ledger}.tmp`;
    try { writeFileSync(temp, JSON.stringify(this.aliases)); renameSync(temp, this.host.ledger); } catch (e) { this.host.log?.(`Merged workouts weren't remembered (${e instanceof Error ? e.name : "error"})`); }
  }

  private fit(id: string): string | null {
    return FIT_ID.test(id) ? path.join(this.host.fitFolder, `${id}.fit`) : null;
  }

  /** The FIT file follows the kept copy, so it can be exported from it (the dropped one's stays for Local mode). */
  private carryFit(from: string, to: string): void {
    const source = this.fit(from), target = this.fit(to);
    if (source && target && existsSync(source) && !existsSync(target)) {
      try { copyFileSync(source, target); } catch { /* kept under its own id */ }
    }
  }

  private thresholdHR(): number | undefined {
    return num(this.store.get("view.training", "me")?.thresholdHr);
  }

  /**
   * Before C-LINK's own writes (the watch sync, the move): a workout already here under another id, or merged into
   * one, goes to that one instead of making a second.
   */
  prepare(changes: readonly Change[]): Change[] {
    if (!changes.some((c) => c.collection === "activity" || c.collection === "activity.detail")) return [...changes];
    if (this.busy) return [...changes];
    const redirect = new Map<string, string>();
    const out: Change[] = [];
    const target = (id: string): string | undefined => {
      const to = redirect.get(id) ?? this.aliases[id];
      return to && to !== id && this.store.get("activity", to) ? to : undefined;
    };
    for (const c of changes) {
      if (c.collection !== "activity" || c.deleted || !c.body) continue;
      if (this.store.get("activity", c.id)) continue;
      // COROS's id is never folded into a watch copy: that pair is merged after the write, keeping COROS's id.
      const start = num((c.body as Body).start);
      const nearby = start === undefined ? [] : this.store.activitiesNear(start, SAME_START_S);
      const twin = target(c.id) ?? nearby.find((a) => a.id !== c.id && sameWorkout(a.body, c.body as Body) && (isCorosId(a.id) || !isCorosId(c.id)))?.id;
      if (twin) redirect.set(c.id, twin);
    }
    for (const c of changes) {
      const to = c.collection === "activity" || c.collection === "activity.detail" ? target(c.id) : undefined;
      if (!to || c.deleted || !c.body) { out.push(c); continue; }
      const had = this.store.get(c.collection, to);
      const body = had ? fillIn(had, { ...(c.body as Body), ...(c.collection === "activity" ? { id: to } : {}) }) : { ...(c.body as Body), ...(c.collection === "activity" ? { id: to } : {}) };
      if (!had || JSON.stringify(body) !== JSON.stringify(had)) out.push({ collection: c.collection, id: to, body });
      if (c.collection === "activity") { this.carryFit(c.id, to); if (!this.aliases[c.id]) this.remember(c.id, to); }
    }
    return out;
  }

  /** After any write (a phone's push too): merges the workouts touched that now have a twin, and gives a watch workout with a FIT file its detail. */
  afterWrite(touched: readonly { collection: string; id: string }[]): void {
    if (this.busy) return;
    const ids = new Set(touched.filter((t) => t.collection === "activity" || t.collection === "activity.detail").map((t) => t.id));
    if (!ids.size) return;
    this.run(ids);
  }

  /** Every workout, once at launch: merges every pair already here, and fills details from FIT files. Safe to repeat. */
  cleanup(): { merged: number; details: number } {
    return this.run(null);
  }

  private neighbors(ids: Set<string>): { id: string; body: Body }[] {
    const rows = new Map<string, { id: string; body: Body }>();
    for (const id of ids) {
      const body = this.store.get("activity", id);
      if (body) rows.set(id, { id, body });
    }
    // Visit the entire connected group so chained overlaps are resolved exactly as at launch.
    for (const { body } of rows.values()) {
      const start = num(body.start);
      if (start === undefined) continue;
      for (const row of this.store.activitiesNear(start, SAME_START_S)) {
        if (!rows.has(row.id) && sameWorkout(body, row.body)) rows.set(row.id, row);
      }
    }
    return [...rows.values()].sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
  }

  private run(only: Set<string> | null): { merged: number; details: number } {
    this.busy = true;
    let merged = 0, details = 0;
    try {
      const items = this.items();
      const activities = only ? this.neighbors(only) : this.store.list("activity");
      const groups = duplicateGroups(activities).filter((g) => !only || g.some((a) => only.has(a.id)));
      const changes: Change[] = [];
      for (const group of groups) {
        const copies: Copy[] = group.map((a) => ({ ...a, detail: items.get("activity.detail", a.id) }));
        let keep = keeper(copies);
        for (const drop of copies) {
          if (drop.id === keep.id) continue;
          const made = mergeChanges(keep, drop, items);
          // A merged detail may exceed the item cap even though each input fits. Never delete
          // the only copy when the replacement would be skipped by the store.
          if (made.some((c) => c.body && Buffer.byteLength(JSON.stringify(c.body)) > 256 * 1024)) continue;
          changes.push(...made);
          const body = made.find((c) => c.collection === "activity" && c.id === keep.id)?.body as Body | undefined;
          const detail = made.find((c) => c.collection === "activity.detail" && c.id === keep.id)?.body as Body | undefined;
          keep = { ...keep, ...(body ? { body } : {}), ...(detail ? { detail } : {}) };
          this.carryFit(drop.id, keep.id);
          this.remember(drop.id, keep.id);
          merged++;
        }
      }
      if (changes.length) this.store.write(changes);
      // A detail for a copy merged away (a phone's, arriving after its activity) goes to the kept one.
      for (const id of only ?? []) {
        const to = this.aliases[id];
        if (!to) continue;
        const detail = items.get("activity.detail", id);
        if (!to || !detail || items.get("activity", id) || !items.get("activity", to)) continue;
        const had = items.get("activity.detail", to);
        const body = had ? fillIn(had, detail) : detail;
        if (Buffer.byteLength(JSON.stringify(body)) <= 256 * 1024) this.store.write([{ collection: "activity.detail", id: to, body }, { collection: "activity.detail", id, deleted: true }]);
      }
      // Watch workouts with a FIT file and no detail (CorosLink's archive, or a FIT carried to a kept copy).
      const threshold = this.thresholdHR();
      const made: Change[] = [];
      const existing = only ? null : new Set(this.store.versions("activity.detail").map((d) => d.id));
      for (const a of activities) {
        if (changes.length && !this.store.hasLive("activity", a.id)) continue;
        if (existing ? existing.has(a.id) : this.store.hasLive("activity.detail", a.id)) continue;
        const file = this.fit(a.id);
        if (!file || !existsSync(file)) continue;
        if (this.host.parseFit) { this.repair(a.id, file, String(a.body.sport ?? "other"), false); continue; }
        const detail = detailFromFit(readFileSync(file), String(a.body.sport ?? "other"), threshold);
        if (detail && Object.values(detail).some(filled)) { made.push({ collection: "activity.detail", id: a.id, body: detail }); details++; }
      }
      // The strength workouts just written whose detail came without the watch's sets (a phone's). Every other one is
      // `fillSets`'s, at launch and off the main thread.
      let none = false;
      for (const id of only ?? []) {
        const body = this.store.get("activity", id);
        const file = body && !made.some((c) => c.id === id) ? this.setsFile({ id, body }) : null;
        if (!file) continue;
        if (this.host.parseFit) { this.repair(id, file, "strength", true); continue; }
        const sets = detailFromFit(readFileSync(file), "strength")?.sets;
        if (filled(sets)) made.push({ collection: "activity.detail", id, body: { ...this.store.get("activity.detail", id)!, sets } });
        else { this.noSets.add(id); none = true; }
      }
      if (none) this.saveNoSets();
      if (made.length) this.store.write(made);
    } catch (e) {
      this.host.log?.(`Merging workouts stopped (${e instanceof Error ? e.name : "error"})`);
    } finally {
      this.busy = false;
    }
    return { merged, details };
  }
}
