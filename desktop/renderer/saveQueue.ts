/**
 * Runs saves one at a time in call order. A slow older snapshot then can't land after a newer one and overwrite it,
 * and a failed save doesn't stop the saves queued after it.
 */
export function createSaveQueue(): <T>(save: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(save: () => Promise<T>): Promise<T> => {
    const next = tail.then(save, save);
    tail = next.catch(() => undefined);
    return next;
  };
}

const underWay = new Map<string, Promise<unknown>>();

/** Notes a save of `id` as under way, so opening it again waits for it (`savesOf`) instead of reading what it replaces. */
export function noteSave<T>(id: string, save: Promise<T>): Promise<T> {
  const settled: Promise<unknown> = save.catch(() => undefined).then(() => { if (underWay.get(id) === settled) underWay.delete(id); });
  underWay.set(id, settled);
  return save;
}

/** Resolves once the last noted save of `id` has finished, worked or not. */
export const savesOf = async (id: string): Promise<void> => { await underWay.get(id); };
