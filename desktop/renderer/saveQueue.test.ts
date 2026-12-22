import { expect, it } from "vitest";
import { createSaveQueue, noteSave, savesOf } from "./saveQueue";

it("runs saves in call order even when an earlier one takes longer, and continues after a failure", async () => {
  const enqueue = createSaveQueue();
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const first = enqueue(async () => { await gate; order.push("first"); return 1; });
  const second = enqueue(async () => { order.push("second"); return 2; });
  release();
  await expect(first).resolves.toBe(1);
  await expect(second).resolves.toBe(2);
  expect(order).toEqual(["first", "second"]);

  const failed = enqueue(async () => { throw new Error("disk full"); });
  const next = enqueue(async () => { order.push("after"); return 3; });
  await expect(failed).rejects.toThrow("disk full");
  await expect(next).resolves.toBe(3);
  expect(order).toEqual(["first", "second", "after"]);
});

it("makes opening a face wait for its last save, even one that fails", async () => {
  const done: string[] = [];
  let release!: () => void;
  void noteSave("face", new Promise<void>((resolve) => { release = resolve; }).then(() => { done.push("save"); }));
  const opened = savesOf("face").then(() => { done.push("open"); });
  await savesOf("another");
  expect(done).toEqual([]);
  release();
  await opened;
  expect(done).toEqual(["save", "open"]);
  await expect(noteSave("face", Promise.reject(new Error("no")))).rejects.toThrow("no");
  await savesOf("face");
});
