/**
 * Thumbnails build and draw a whole picture, which is real work on a phone. They go through one queue, one at a time,
 * yielding to the browser between each, so the screen can paint (and respond to a tap) while thumbnails fill in.
 */
let chain: Promise<unknown> = Promise.resolve();

export function enqueue<T>(work: () => T, token: { cancelled: boolean }): Promise<T | null> {
  const run = chain.then(() => new Promise<void>((r) => setTimeout(r, 0))).then(() => (token.cancelled ? null : work()));
  chain = run.catch(() => {});
  return run;
}
