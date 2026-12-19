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
