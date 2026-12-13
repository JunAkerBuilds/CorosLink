import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HubWorkout } from "./hub";
import type { SavedWorkout } from "./workouts";
import { workoutCard, parseWorkout } from "@/lib/coach/workout";
import {
  addCoachWorkout, declineCoachWorkout, deleteConversation, editCoachWorkout, isNoteComing, messageItemId,
  questionSlot, renameConversation, resetCoachWorkout, retryCoachNote, sendToCoach, undoCoachWorkout,
  type WorkoutCard,
} from "./coach";

// Snapshots like syncView, including the JSON round trip between visits.
const store = vi.hoisted(() => {
  const rows = new Map<string, unknown>();
  const put = vi.fn((kind: string, id: string, body: unknown) => { rows.set(kind + "/" + id, JSON.parse(JSON.stringify(body))); });
  const syncView = async () => {
    const snap = new Map(rows);
    return {
      viewer: { id: "athlete" },
      get: (kind: string, id: string) => snap.get(kind + "/" + id),
      all: (kind: string) => [...snap].filter(([key]) => key.startsWith(kind + "/")).map(([key, body]) => ({ id: key.slice(kind.length + 1), body })),
    };
  };
  return { rows, put, syncView, save: vi.fn<(w: SavedWorkout) => void>(), schedule: vi.fn(), remove: vi.fn(), session: vi.fn(), exercises: vi.fn() };
});
vi.mock("./sync", async (original) => ({ ...await original<typeof import("./sync")>(), put: store.put, syncView: store.syncView }));
vi.mock("./hub", async (original) => ({
  ...await original<typeof import("./hub")>(), hubSession: store.session, hubExercises: store.exercises, hubScheduleWorkout: store.schedule, hubRemoveScheduled: store.remove,
  hubCalendar: async () => ({ data: [] }),
}));
vi.mock("./local/workouts", async (original) => ({
  ...await original<typeof import("./local/workouts")>(), saveWorkout: store.save, savedWorkouts: () => [],
}));

const day = "2026-12-11";
const id = "test";
const first = messageItemId(id, 1);
function proposal(name = "Run", repeats?: number) {
  const made = parseWorkout({ name, sport: "run", blocks: [{ repeats, steps: [
    { kind: "training", ...(repeats ? { target: "time", seconds: 60 } : { target: "distance", meters: 1000 }), intensity: { kind: "none" } },
  ] }] }, day, "local-id");
  if ("error" in made) throw new Error(made.error);
  return workoutCard(made, { zonePace: [400, 380, 350, 330, 310], easyPace: 400 }, { id: "card", date: day, note: "A short run." });
}
function persist(card: WorkoutCard) {
  store.put("coach.message", first, { conversationId: id, n: 1, at: 1, message: { id: "reply", from: "coach", blocks: [card] } });
}
function current() {
  return (store.rows.get("coach.message/" + first) as { message: { blocks: WorkoutCard[] } }).message.blocks[0];
}
const meters = (n: number): HubWorkout => ({ ...proposal().hub!, blocks: [{ repeats: null, steps: [
  { kind: "training", target: "distance", meters: n, intensity: { kind: "none" } },
] }] });

beforeEach(() => {
  vi.clearAllMocks();
  store.rows.clear();
  store.session.mockResolvedValue({ state: "signedOut" });
  store.schedule.mockResolvedValue({ data: "coros-entry" });
  store.put("coach.conversation", id, { title: "Original", startedAt: 1, updatedAt: 1 });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Coach reply and actions", () => {
  it("does not write through a live preview, then serializes Add and Undo across stale views", async () => {
    const card = proposal();
    store.session.mockResolvedValue({ state: "signedIn" });
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    let preview!: () => void;
    const shown = new Promise<void>((resolve) => { preview = resolve; });
    const event = (value: unknown) => stream.enqueue(new TextEncoder().encode(JSON.stringify(value) + "\n"));
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
    vi.stubGlobal("fetch", async () => new Response(body));
    const send = sendToCoach(id, "Run?", { onEvent: (e) => { if (e.t === "block") preview(); } });
    event({ t: "block", block: card });
    await shown;
    await expect(addCoachWorkout(id, card)).rejects.toThrow(/conversation/);
    expect(store.schedule).not.toHaveBeenCalled();
    await expect(deleteConversation(id)).rejects.toMatchObject({ code: "busy" });
    await renameConversation(id, "My title");
    event({ t: "done", blocks: [card], suggestions: [], sources: [] });
    stream.close();
    await send;
    expect(store.rows.get("coach.conversation/" + id)).toMatchObject({ title: "My title" });
    await Promise.all([addCoachWorkout(id, card), addCoachWorkout(id, card)]);
    expect(store.schedule).toHaveBeenCalledTimes(1);
    const added = current();
    expect(added.added?.ref).toBe("coros-entry");
    await Promise.all([undoCoachWorkout(id, added), undoCoachWorkout(id, added)]);
    expect(store.remove).toHaveBeenCalledTimes(1);
    expect(current().added).toBeUndefined();
  });

  it("retries a failed conversation write without resubmitting the calendar request", async () => {
    const card = proposal();
    persist(card);
    store.session.mockResolvedValue({ state: "signedIn" });
    store.put.mockImplementationOnce(() => { throw new Error("Disk full"); });
    await expect(addCoachWorkout(id, card)).rejects.toThrow("Disk full");
    await addCoachWorkout(id, card);
    expect(store.schedule).toHaveBeenCalledTimes(1);
    expect(current().added?.ref).toBe("coros-entry");
  });
  it("does not silently redirect a failed Hub check to the local calendar", async () => {
    const card = proposal();
    persist(card);
    store.session.mockRejectedValueOnce(new Error("Offline"));
    const attempts = await Promise.allSettled([addCoachWorkout(id, card), addCoachWorkout(id, card)]);
    expect(attempts.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(store.save).not.toHaveBeenCalled();
    expect(store.session).toHaveBeenCalledOnce();
    expect(current().added).toBeUndefined();
  });
  it("keeps offline HYROX rep targets and resolves station IDs before the first calendar write", async () => {
    const made = parseWorkout({ name: "Simulation", sport: "hyrox", blocks: [{ steps: [
      { kind: "training", exercise: "Wall Balls", target: "reps", count: 100, intensity: { kind: "weight", low: 6 } },
    ] }] }, day, "sim");
    if ("error" in made) throw new Error(made.error);
    const card = workoutCard(made, null, { id: "sim", date: day });
    persist(card);
    expect(current().hub).toBeUndefined();
    await expect(addCoachWorkout(id, current())).rejects.toThrow(/Connect COROS/);
    store.session.mockResolvedValue({ state: "signedIn" });
    store.exercises.mockResolvedValueOnce({ data: [] });
    await expect(addCoachWorkout(id, current())).rejects.toThrow(/HYROX/);
    expect(store.schedule).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
    store.exercises.mockResolvedValueOnce({ data: [{ id: "82", name: "Wall Balls", kind: 8 }] });
    await addCoachWorkout(id, current());
    expect(store.schedule).toHaveBeenCalledTimes(1);
    expect(store.schedule.mock.calls[0][1].blocks[0].steps[0]).toMatchObject({
      exercise: { id: "82", kind: 8 }, target: "reps", count: 100, intensity: { kind: "weight", low: 6 },
    });
  });

  it("forwards the library reference on saved COROS workouts", async () => {
    const card = { ...proposal(), saved: { id: "12345", name: "Run" } };
    persist(card);
    store.session.mockResolvedValue({ state: "signedIn" });
    await addCoachWorkout(id, card);
    expect(store.schedule).toHaveBeenCalledWith(day, card.hub, {}, "12345");
  });
  it("does not resurrect a conversation removed during the AI call and always releases the slot", async () => {
    vi.stubGlobal("fetch", async () => {
      store.rows.clear();
      return new Response(JSON.stringify({ t: "done", blocks: [], suggestions: [], sources: [] }));
    });
    await expect(sendToCoach(id, "Run?")).rejects.toThrow(/conversation/);
    expect(store.rows.size).toBe(0);
    expect(questionSlot(id, [])).toBe(0);
  });

  it("holds the reply slot until local persistence and releases it even after storage failure", async () => {
    vi.stubGlobal("fetch", async () => {
      store.put.mockImplementationOnce(() => { throw new Error("Disk full"); });
      return new Response(JSON.stringify({ t: "done", blocks: [], suggestions: [], sources: [] }));
    });
    await expect(sendToCoach(id, "Run?")).rejects.toThrow("Disk full");
    expect(questionSlot(id, [])).toBe(0);
  });

  it("uses the last 40 messages when sending a long conversation", async () => {
    for (let n = 0; n < 60; n++) store.put("coach.message", messageItemId(id, n), { conversationId: id, n, at: n, message: { id: String(n), from: "you", text: "Run?" } });
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ t: "done", blocks: [], suggestions: [], sources: [] })));
    vi.stubGlobal("fetch", fetch);
    await sendToCoach(id, "Run?");
    const { history } = JSON.parse(String(fetch.mock.calls[0][1].body));
    expect(history).toHaveLength(40);
    expect(history[0].id).toBe("20");
  });

  it("uses the edited steps, day, summary and load for Add even during the note debounce", async () => {
    vi.useFakeTimers();
    const card = proposal();
    persist(card);
    const edit = editCoachWorkout(id, card, meters(5000), "2026-12-13");
    const add = addCoachWorkout(id, card);
    await Promise.all([edit, add]);
    const saved = store.save.mock.calls[0][0];
    expect(saved.date).toBe("2026-12-13");
    expect(saved.summary.metres).toBe(5000);
    expect(saved.summary.load).toBeGreaterThan(card.totals!.load);
    expect(saved.summary.detail).toContain("5.00 km");
    expect(saved.items[0]).toMatchObject({ length: { metres: 5000 } });
    expect(current().steps[0].length).toBe("5.00 km");
    expect(current().noteState).toBeUndefined();
    expect(isNoteComing(card.id)).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(current().noteState).toBeUndefined();
  });

  it("cancels a pending rewrite on Not now, ignores stale retries, and resumes once on undo", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => Response.json({ note: "A longer run." }));
    vi.stubGlobal("fetch", fetch);
    const card = proposal();
    persist(card);
    await editCoachWorkout(id, card, meters(5000));
    const edited = current();
    expect(isNoteComing(card.id)).toBe(true);
    await declineCoachWorkout(id, card, true);
    expect(current().declined).toBeDefined();
    expect(current().noteState).toBeUndefined();
    await retryCoachNote(id, edited);
    expect(isNoteComing(card.id)).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetch).not.toHaveBeenCalled();

    await declineCoachWorkout(id, current(), false);
    expect(current().noteState).toBe("owed");
    await retryCoachNote(id, current());
    await vi.advanceTimersByTimeAsync(1500);
    expect(fetch).toHaveBeenCalledOnce();
    expect(current().note).toBe("A longer run.");
    await declineCoachWorkout(id, current(), true);
    await declineCoachWorkout(id, current(), false);
    expect(current().note).toBe("A longer run.");
    expect(isNoteComing(card.id)).toBe(false);
  });

  it("keeps Not now when the rewrite completes in the same turn", async () => {
    vi.useFakeTimers();
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { finish = resolve; }));
    const card = proposal();
    persist(card);
    await editCoachWorkout(id, card, meters(5000));
    await vi.advanceTimersByTimeAsync(1500);
    const decline = declineCoachWorkout(id, current(), true);
    await Promise.resolve();
    finish({ ok: true, json: async () => ({ note: "Simultaneous answer" }) } as Response);
    await decline;
    await vi.advanceTimersByTimeAsync(0);
    expect(current().declined).toBeDefined();
    expect(current().noteState).toBeUndefined();
    expect(current().note).toBe("");
    expect(isNoteComing(card.id)).toBe(false);
  });

  it("aborts an active rewrite and discards a late answer after Not now", async () => {
    vi.useFakeTimers();
    let finish!: (response: Response) => void;
    const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", fetch);
    const card = proposal();
    persist(card);
    await editCoachWorkout(id, card, meters(5000));
    await vi.advanceTimersByTimeAsync(1500);
    expect(fetch).toHaveBeenCalledOnce();
    await declineCoachWorkout(id, current(), true);
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    finish(Response.json({ note: "Late answer" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(current().note).toBe("");
    expect(current().noteState).toBeUndefined();
    expect(isNoteComing(card.id)).toBe(false);
  });

  it.each(["failed", "owed"] as const)("leaves a reopened declined card with an old %s marker alone", async (noteState) => {
    const card = { ...proposal(), declined: { at: 1 }, noteState };
    persist(card);
    await retryCoachNote(id, card);
    expect(isNoteComing(card.id)).toBe(false);
    expect(current().noteState).toBe(noteState);
  });

  it("restores the offline workout after a temporary Hub-only target", async () => {
    const card = proposal();
    persist(card);
    await editCoachWorkout(id, card, { ...card.hub!, blocks: [{ repeats: null, steps: [{ kind: "training", target: "open", intensity: { kind: "none" } }] }] });
    expect(current().workout).toBeUndefined();
    await resetCoachWorkout(id, current());
    expect(current().workout?.id).toBe("local-id");
    expect(current().totals).toEqual(card.totals);
    expect(current().note).toBe(card.note);
    await addCoachWorkout(id, current());
    expect(store.save).toHaveBeenCalledOnce();
  });

  it("keeps typed strength exercises local and restores the original library exercise", async () => {
    const made = parseWorkout({ sport: "strength", name: "Leg day", blocks: [{ steps: [
      { kind: "training", target: "reps", count: 10, sets: 3, exercise: "Squat", intensity: { kind: "none" } },
    ] }] }, day, "squat", [{ id: "123", name: "Squat" }]);
    if ("error" in made) throw new Error(made.error);
    const card = workoutCard(made, null, { id: "gym", date: day });
    expect(card.hub).toBeDefined();
    persist(card);
    const mine = structuredClone(card.hub!);
    delete mine.blocks[0].steps[0].exercise;
    mine.blocks[0].steps[0].name = "New exercise";
    await editCoachWorkout(id, card, mine);
    expect(current().hub).toBeUndefined();
    expect(current().workout?.items[0]).toMatchObject({ label: expect.stringContaining("New exercise") });
    await resetCoachWorkout(id, current());
    expect(current().hub).toEqual(card.hub);
    expect(current().draft).toBeUndefined();
  });

  it.each(["4 x 1 min", "4×1min"])("follows Coach's title %s and preserves a typed replacement", async (name) => {
    const card = proposal(name, 4);
    persist(card);
    const edited = structuredClone(card.hub!);
    edited.blocks[0].steps[0].seconds = 120;
    await editCoachWorkout(id, card, edited);
    expect(current().title).toBe("4 × 2 min");
    edited.name = "Personal favorite";
    await editCoachWorkout(id, current(), edited);
    edited.blocks[0].steps[0].seconds = 180;
    await editCoachWorkout(id, current(), edited);
    expect(current().title).toBe("Personal favorite");
    await resetCoachWorkout(id, current());
    expect(current().title).toBe(name);
  });
});
