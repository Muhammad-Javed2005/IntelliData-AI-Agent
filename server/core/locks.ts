/**
 * Per-resource async lock manager (replaces Redis distributed locks in single-node runtime).
 * Serialises concurrent agent runs per chat_id and schema refreshes per connection_id.
 */
const activeLocks = new Map<string, Promise<void>>();

export async function withResourceLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const previous = activeLocks.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  activeLocks.set(lockKey, chained);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (activeLocks.get(lockKey) === chained) {
      activeLocks.delete(lockKey);
    }
  }
}

export function isLocked(lockKey: string): boolean {
  return activeLocks.has(lockKey);
}
