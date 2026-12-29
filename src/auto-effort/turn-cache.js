export function createAutoTurnCache(maxEntries) {
  const settled = new Map();
  const pending = new Map();

  return async function resolveTurn(key, signal, judge) {
    if (signal?.aborted) return null;
    if (!key) return judge(signal);
    const cached = settled.get(key);
    if (cached) return cached;

    let entry = pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, waiters: 0, result: null };
      entry.result = Promise.resolve().then(() => judge(controller.signal)).then((decision) => {
        if (!controller.signal.aborted && decision) {
          if (settled.size >= maxEntries) settled.delete(settled.keys().next().value);
          settled.set(key, decision);
        }
        return decision;
      }).finally(() => {
        if (pending.get(key) === entry) pending.delete(key);
      });
      pending.set(key, entry);
    }

    entry.waiters += 1;
    let onAbort;
    try {
      if (!signal) return await entry.result;
      const cancelled = new Promise((resolve) => {
        onAbort = () => resolve(null);
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
      });
      return await Promise.race([entry.result, cancelled]);
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
      entry.waiters -= 1;
      // Cancelling one caller must not cancel another caller's shared decision.
      if (entry.waiters === 0 && pending.get(key) === entry) {
        pending.delete(key);
        entry.controller.abort();
      }
    }
  };
}
