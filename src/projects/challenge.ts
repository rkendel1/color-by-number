import { Countdown, parseCountdown, type CountdownState } from "../engine/countdown.js";
import type { BatchStore } from "../engine/store.js";

/**
 * "Beat the clock" state for a project, kept beside the project (`challenge:<projectId>`). It is a game record, not
 * artwork: it is removed with the project and is not part of backups (a restored project simply has no clock).
 */
export const challengeKey = (projectId: string) => `challenge:${projectId}`;

export async function loadChallenge(store: BatchStore, projectId: string): Promise<Countdown | null> {
  const raw = await store.get<CountdownState>(challengeKey(projectId)).catch(() => undefined);
  return parseCountdown(raw);
}

/** `null` turns the clock off (the record is removed). */
export async function saveChallenge(store: BatchStore, projectId: string, state: CountdownState | null): Promise<void> {
  if (state) await store.set(challengeKey(projectId), state);
  else await store.delete(challengeKey(projectId));
}
