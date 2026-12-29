"use client";
// The screens' side of sync (docs/sync-contract.md section 3): the store on this computer the app is signed in to,
// a cached copy of its items, and the passes that keep it current. A pass pulls every page, then pushes the
// edits made here. Passes run on load, on focus, every 15 s while the tab is visible and right after an edit.
// Edits show at once and stay marked unsent until the server confirms them: nothing here reports a save it
// did not get.
import { useSyncExternalStore } from "react";
import { MAX_ITEM_BYTES } from "./size";
import { readSyncCache, saveSyncCache } from "./idb";
import { msg, t } from "@/lib/i18n";
import { timerSummary, withTrim } from "./activityTrim";
import type { ActivityDetailBody, ActivityTrimBody, Collection, NativeActivity, SyncBodies } from "./native";
import {
  keyOf, preparePush, applyEdit, applyPull, applyPushed, baseOf, batches, emptyState, visible, visibleOne,
  type PullPage, type PushResult, type SyncState, type Unsent,
} from "./state";

export interface Viewer { id: string; handle: string; displayName: string; avatarUrl: string | null }

export interface SyncStatus {
  /** `checking` until the session is known; `ended` when the store stopped taking the session. */
  account: "checking" | "signedOut" | "signedIn" | "ended";
  viewer: Viewer | null;
  syncing: boolean;
  /** When the last pass finished without an error (ms), or null before the first. */
  lastSyncedAt: number | null;
  /** Why the last pass failed, in words for the person; null when it worked. */
  error: string | null;
  /** Edits made here that have not reached the store. */
  unsent: number;
  /** Live items in the store, from its status. */
  serverItems: number | null;
}

export interface SyncItem<C extends Collection> { id: string; version: number; body: SyncBodies[C] }

/** A consistent read of the person's items, unsent edits included. */
export interface SyncView {
  viewer: Viewer;
  all<C extends Collection>(collection: C): SyncItem<C>[];
  get<C extends Collection>(collection: C, id: string): SyncBodies[C] | undefined;
}

export class SyncError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 0) {
    super(message);
    this.name = "SyncError";
  }
}

const INTERVAL_MS = 15_000;
const SAVE_DELAY_MS = 80;

let status: SyncStatus = { account: "checking", viewer: null, syncing: false, lastSyncedAt: null, error: null, unsent: 0, serverItems: null };
let state: SyncState = emptyState();
let revision = 0;
let resetRevision = 0;
const collectionRevisions = new Map<string, number>();
let ready: Promise<void> | null = null;
let running: Promise<void> | null = null;
let again = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

function setStatus(next: Partial<SyncStatus>): void {
  status = { ...status, ...next, unsent: Object.keys(state.unsent).length };
  emit();
}

/** A wipe, cache load or account change invalidates every collection, even ones now empty. */
function invalidate(collections?: Iterable<string>): void {
  revision += 1;
  if (!collections) {
    resetRevision = revision;
    collectionRevisions.clear();
    return;
  }
  const names = new Set(collections);
  // A trim changes how both of its activity's items read, and either of those changes the other once trimmed.
  if (names.has("activity.trim") || ((names.has("activity") || names.has("activity.detail")) && visible(state, "activity.trim").length)) {
    names.add("activity").add("activity.detail");
  }
  // A FIT backfill or a removed recording can change the duration shown on an untrimmed summary.
  if (names.has("activity.detail")) names.add("activity");
  for (const name of names) collectionRevisions.set(name, revision);
}

const cacheKey = (viewer: Viewer) => `v1:${viewer.id}`;

let dirtyRows: Set<string> | null = null;
const pushing = new Set<string>();
function saveSoon(): void {
  const viewer = status.viewer;
  if (!viewer || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (status.viewer !== viewer) return;
    const keys = dirtyRows;
    dirtyRows = new Set();
    void saveSyncCache(cacheKey(viewer), state, keys).then((ok) => {
      if (!ok && status.viewer === viewer) dirtyRows = null;
    });
  }, SAVE_DELAY_MS);
}

async function call<T>(path: string, init?: { method: "POST"; body?: unknown }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init?.method ?? "GET", credentials: "same-origin", cache: "no-store",
      headers: { Accept: "application/json", ...(init ? { "X-Clink-Hub": "1" } : {}), ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new SyncError("unreachable", t("C-LINK couldn't be reached. Try again."));
  }
  let payload: unknown = null;
  try { payload = await response.json(); } catch {}
  if (response.ok && payload && typeof payload === "object") return payload as T;
  const error = (payload as { error?: { code?: unknown; message?: unknown } | string; code?: unknown } | null);
  const inner = error && typeof error.error === "object" ? error.error : null;
  const code = String(inner?.code ?? error?.code ?? (typeof error?.error === "string" ? error.error : "") ?? "") || `http_${response.status}`;
  throw new SyncError(code, (WORDS[code] ? t(WORDS[code]) : null) ?? (typeof inner?.message === "string" ? inner.message : t("Sync didn't work ({status}).", { status: response.status })), response.status);
}

const WORDS: Record<string, string> = {
  SYNC_QUOTA: msg("The data on this computer is full. Nothing more can be saved until some of it is removed."),
  SYNC_TOO_LARGE: msg("That was too much to save at once."),
  INVALID_SYNC: msg("That change couldn't be saved."),
  unreachable: msg("C-LINK couldn't be reached. Try again."),
};

interface StatusAnswer { items: number; bytes: number; updatedAt: string | null; cursor: number }

/** Retry a permanently rejected batch in halves. Keep only bad items pending and surface the error
 * after the remaining saves. Network and account errors still abort the entire pass immediately. */
async function pushBatch(viewer: Viewer, batch: Unsent[]): Promise<SyncError | null> {
  const current = batch.filter((e) => state.unsent[keyOf(e.collection, e.id)]?.at === e.at);
  if (!current.length || status.viewer !== viewer) return null;
  if (current.length === 1 && preparePush(current[0]).bytes > MAX_ITEM_BYTES) {
    return new SyncError("SYNC_TOO_LARGE", t(WORDS.SYNC_TOO_LARGE), 413);
  }
  for (const e of current) pushing.add(keyOf(e.collection, e.id));
  try {
    const answer = await call<{ results: PushResult[] }>("/api/sync", {
      method: "POST",
      body: { changes: current.map((e) => {
        const base = baseOf(state, e);
        return e.deleted ? { collection: e.collection, id: e.id, deleted: true, base } : { collection: e.collection, id: e.id, body: e.body, base };
      }) },
    });
    if (status.viewer !== viewer) return null;
    state = applyPushed(state, current, answer.results ?? []);
    for (const e of current) dirtyRows?.add(keyOf(e.collection, e.id));
    saveSoon();
    if (answer.results?.some((r) => r.conflict)) again = true;
    return null;
  } catch (error) {
    if (!(error instanceof SyncError) || (error.status !== 400 && error.status !== 413)) throw error;
    if (current.length === 1) return error;
  } finally {
    for (const e of current) pushing.delete(keyOf(e.collection, e.id));
  }
  const mid = Math.floor(current.length / 2);
  const first = await pushBatch(viewer, current.slice(0, mid));
  const second = await pushBatch(viewer, current.slice(mid));
  return first ?? second;
}

async function pass(): Promise<void> {
  const viewer = status.viewer;
  if (!viewer) return;
  try {
    const remote = await call<StatusAnswer>("/api/sync/status");
    if (status.viewer?.id !== viewer.id) return;
    const needsWork = remote.cursor !== state.cursor || Object.keys(state.unsent).length > 0;
    if (needsWork) setStatus({ syncing: true });
    let dirty = false;
    if (remote.cursor < state.cursor) {
      // The store was wiped (or restored from a backup): forget what was cached and read it all again from 0.
      dirtyRows = null; state = { ...emptyState(), unsent: state.unsent };
      invalidate();
      dirty = true;
    }
    let more = false;
    while (remote.cursor > state.cursor || more) {
      const page = await call<PullPage>(`/api/sync?since=${state.cursor}&limit=500`);
      if (status.viewer?.id !== viewer.id) return;
      if (page.cursor < state.cursor) {
        // The same from a GET: a cursor lower than the saved one means the store was wiped meanwhile.
        dirtyRows = null; state = { ...emptyState(), unsent: state.unsent };
        invalidate();
        dirty = true;
        continue;
      }
      if (page.hub) window.dispatchEvent(new Event("clink:hub"));
      if (page.connections?.length) window.dispatchEvent(new CustomEvent("clink:connections", { detail: page.connections }));
      const before = state.cursor;
      const applied = applyPull(state, page);
      state = applied.state;
      for (const item of page.items) dirtyRows?.add(keyOf(item.collection, item.id));
      if (applied.changed) invalidate(applied.collections);
      dirty = true;
      // Keep reading while the server says more pages are waiting, even if the status cursor was already passed.
      more = page.more;
      if (!more) break;
      if (state.cursor === before) throw new SyncError("INVALID_SYNC", t(WORDS.INVALID_SYNC));
    }
    const waiting = Object.values(state.unsent).filter((e) => !state.invalid?.[keyOf(e.collection, e.id)]);
    if (dirty) saveSoon();
    let rejected: SyncError | null = null;
    for (const batch of batches(waiting)) {
      const error = await pushBatch(viewer, batch);
      rejected ??= error;
      if (status.viewer !== viewer) return;
    }
    if (state.invalid) {
      setStatus({ syncing: false, error: t(WORDS.INVALID_SYNC) });
      return;
    }
    if (rejected) {
      // A bad legacy item must not make a fresh launch unusable when everything else loaded.
      setStatus({ syncing: false, error: rejected.message });
      return;
    }
    dirty ||= waiting.length > 0;
    const nextServerItems = waiting.length ? null : remote.items;
    const now = Date.now();
    const minuteChanged = status.lastSyncedAt === null || Math.floor(status.lastSyncedAt / 60_000) !== Math.floor(now / 60_000);
    if (dirty || status.syncing || status.error !== null || minuteChanged || status.serverItems !== nextServerItems) {
      setStatus({ syncing: false, error: null, lastSyncedAt: now, serverItems: nextServerItems });
    }
    if (waiting.length) void call<StatusAnswer>("/api/sync/status").then((s) => { if (status.viewer === viewer) setStatus({ serverItems: s.items }); }, () => {});
  } catch (error) {
    if (error instanceof SyncError && error.status === 401) {
      // The store refused the session (its token changed); the route already dropped the cookie.
      state = emptyState();
      invalidate();
      setStatus({ account: "ended", viewer: null, syncing: false, error: null });
      return;
    }
    setStatus({ syncing: false, error: error instanceof SyncError ? error.message : t("Sync didn't work.") });
    throw error;
  }
}

/** Runs one pass now, or right after the one in flight. Resolves when the data is as fresh as it gets. */
export function syncNow(): Promise<void> {
  if (running) { again = true; return running; }
  const run = pass().finally(() => {
    running = null;
    if (again) { again = false; void syncNow().catch(() => {}); }
  });
  running = run;
  return run;
}

function start(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const quiet = () => { if (status.account === "signedIn" && document.visibilityState === "visible") void syncNow().catch(() => {}); };
  window.addEventListener("focus", quiet);
  document.addEventListener("visibilitychange", quiet);
  window.setInterval(quiet, INTERVAL_MS);
  window.addEventListener("online", quiet);
}

async function boot(): Promise<void> {
  const session = await call<{ viewer: Viewer | null }>("/api/account/session");
  if (!session.viewer) {
    setStatus({ account: status.account === "ended" ? "ended" : "signedOut", viewer: null });
    return;
  }
  const cached = await readSyncCache(cacheKey(session.viewer));
  dirtyRows = cached?.legacy ? null : new Set();
  state = cached?.state ?? emptyState();
  status = { ...status, account: "signedIn", viewer: session.viewer };
  invalidate();
  setStatus({});
  start();
  // With a cached copy the screens draw at once and the pass freshens them; without one they wait for it.
  if (state.cursor > 0) void syncNow().catch(() => {});
  else await syncNow();
}

function ensureReady(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (!ready) {
    ready = boot().catch((error) => {
      ready = null;
      // Not "signedOut": a failed check is not a missing session.
      if (status.account === "checking") setStatus({ error: error instanceof SyncError ? error.message : t("C-LINK couldn't be reached.") });
      throw error;
    });
  }
  return ready;
}

/** Under a minute, as the phone's `isBlip`: never listed, totalled or counted. */
export const isShortActivity = (a: { durationSeconds?: number }): boolean => a.durationSeconds != null && a.durationSeconds < 60;

function view(viewer: Viewer): SyncView {
  const snapshot = state;
  /** An activity's item as it shows: with its trim laid over the recording, when it has one. */
  const shown = (collection: Collection, id: string) => {
    if (collection !== "activity" && collection !== "activity.detail") return null;
    const trim = visibleOne(snapshot, "activity.trim", id);
    if (!trim && collection === "activity.detail") return null;
    const activity = visibleOne(snapshot, "activity", id)?.body as NativeActivity | undefined;
    if (!activity) return null;
    const detail = visibleOne(snapshot, "activity.detail", id)?.body as ActivityDetailBody | undefined;
    const made = withTrim(activity, detail, trim?.body);
    if (made) return { body: collection === "activity" ? made.activity : made.detail, version: made.version };
    return collection === "activity" ? timerSummary(activity, detail) : null;
  };
  return {
    viewer,
    all: <C extends Collection>(collection: C) =>
      visible(snapshot, collection)
        // Phones before 2026-11-24 synced 10–59-second activities; they're left out here as the phone now leaves them out.
        .filter((i) => collection !== "activity" || !isShortActivity(i.body as SyncBodies["activity"]))
        .map((i) => {
          const as = shown(collection, i.id) ?? i;
          return { id: i.id, version: as.version, body: as.body as SyncBodies[C] };
        }),
    get: <C extends Collection>(collection: C, id: string) => (shown(collection, id) ?? visibleOne(snapshot, collection, id))?.body as SyncBodies[C] | undefined,
  };
}

/**
 * The signed-in person's items, or null when nobody is signed in (loaders then keep the sample athlete).
 * Waits for the first pull on a fresh browser; throws when that pull fails and nothing is cached.
 */
export async function syncView(): Promise<SyncView | null> {
  if (typeof window === "undefined") return null;
  try {
    await ensureReady();
  } catch (error) {
    if (!status.viewer) {
      throw error;
    }
    throw new SyncError("first_pull", error instanceof Error && error.message ? t("The data on this computer couldn't be read. {reason}", { reason: error.message }) : t("The data on this computer couldn't be read."));
  }
  return status.viewer ? view(status.viewer) : null;
}

/** An activity as it was recorded, whatever its trim, for the screen that sets the trim. */
export function recordedActivity(id: string): { activity: NativeActivity; detail?: ActivityDetailBody; trim?: ActivityTrimBody } | null {
  const body = (collection: Collection) => visibleOne(state, collection, id)?.body;
  const activity = body("activity") as NativeActivity | undefined;
  if (!status.viewer || !activity) return null;
  const detail = body("activity.detail") as ActivityDetailBody | undefined;
  return { activity: timerSummary(activity, detail)?.body ?? activity, detail, trim: body("activity.trim") as ActivityTrimBody | undefined };
}

function edit(change: Omit<Unsent, "at">): void {
  if (!status.viewer) throw new SyncError("signed_out", t("C-LINK is still starting. Try again in a moment."));
  const key = keyOf(change.collection, change.id);
  if (state.invalid?.[key]) throw new SyncError("INVALID_SYNC", t(WORDS.INVALID_SYNC));
  const edit = { ...change, at: Date.now() + Math.random() };
  // A return to the last known value must still undo the request already in flight.
  const next = pushing.has(key) ? { ...state, unsent: { ...state.unsent, [key]: edit } } : applyEdit(state, edit);
  // Saving exactly what is already here changes nothing a screen reads: no reload (a screen that saves as it loads
  // would load forever) and nothing to send.
  if (!state.unsent[key] && !next.unsent[key]) return;
  state = next;
  saveSoon();
  invalidate([change.collection]);
  setStatus({});
  void syncNow().catch(() => {});
}

/** Saves an item: shown at once, sent right away, retried by the next passes until the store has it. */
export function put<C extends Collection>(collection: C, id: string, body: SyncBodies[C]): void {
  edit({ collection, id, body });
}

export function remove(collection: Collection, id: string): void {
  edit({ collection, id, deleted: true });
}

const SERVER_STATUS: SyncStatus = { ...status };

/** The account and sync state, for the shell and the connect page. */
export function useSyncStatus(): SyncStatus {
  const value = useSyncExternalStore(subscribe, () => status, () => SERVER_STATUS);
  if (typeof window !== "undefined" && !ready) void ensureReady().catch(() => {});
  return value;
}

/** A number that moves whenever the items a screen reads may have changed. `useLoaded` re-runs loaders on it. */
export function useSyncRevision(collections?: readonly Collection[]): number {
  return useSyncExternalStore(subscribe, () => syncRevision(collections), () => 0);
}

const NONE: never[] = [];
const memo = new Map<string, { revision: number; items: unknown[] }>();

/** Live items of one collection; empty while signed out or before the first pull. */
export function useSyncItems<C extends Collection>(collection: C): SyncItem<C>[] {
  const read = (): SyncItem<C>[] => {
    if (!status.viewer) return NONE;
    const hit = memo.get(collection);
    const stamp = collectionRevisions.get(collection) ?? resetRevision;
    if (hit && hit.revision === stamp) return hit.items as SyncItem<C>[];
    const items = view(status.viewer).all(collection);
    memo.set(collection, { revision: stamp, items });
    return items;
  };
  const items = useSyncExternalStore(subscribe, read, () => NONE as SyncItem<C>[]);
  if (typeof window !== "undefined" && !ready) void ensureReady().catch(() => {});
  return items;
}

/** Whether the store's items are here to read (signed in, cache or first pull loaded). */
export const syncLoaded = (): boolean => !!status.viewer;

/** Items of one collection right now, without waiting; empty until loaded. For stores that keep a synchronous API (src/data/local/synced.ts). */
export function peekItems<C extends Collection>(collection: C): SyncItem<C>[] {
  return status.viewer ? view(status.viewer).all(collection) : (NONE as SyncItem<C>[]);
}

/** Calls `cb` whenever items may have changed; starts sync if it isn't yet. */
export function subscribeSync(cb: () => void): () => void {
  if (typeof window !== "undefined" && !ready) void ensureReady().catch(() => {});
  return subscribe(cb);
}

export function syncRevision(collections?: readonly Collection[]): number {
  if (!collections) return revision;
  let latest = resetRevision;
  for (const name of collections) latest = Math.max(latest, collectionRevisions.get(name) ?? 0);
  return latest;
}

/** For tests and the dev console. */
export function syncDebug(): { state: SyncState; status: SyncStatus } {
  return { state, status };
}
