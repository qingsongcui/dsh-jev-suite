import { randomUUID } from 'node:crypto';

export const CONTEXT_SUMMARY_MAX_CHARS = 120;

export function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

export function boundSummary(summary) {
  const s = String(summary ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= CONTEXT_SUMMARY_MAX_CHARS) return s;
  return `${s.slice(0, CONTEXT_SUMMARY_MAX_CHARS - 1)}…`;
}

export function createNoticeUserMessage(kind, summary, text) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: String(text ?? '') }],
    source: {
      kind: String(kind),
      form: 'notice',
      summary: boundSummary(summary),
    },
  });
}

export function extractText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block);
    } else if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text);
    }
  }
  return parts.join('\n');
}

export function isRealUserMessage(msg) {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.role !== 'user') return false;
  const src = msg.source;
  if (src && typeof src === 'object') {
    if (src.form === 'notice') return false;
    if (src.kind !== undefined && src.kind !== 'user') return false;
  }
  return true;
}

export function extractLatestUserMessage(messages) {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (isRealUserMessage(msg)) {
      return {
        index: i,
        id: msg.id ?? `idx-${i}`,
        text: extractText(msg.content).trim(),
        message: msg,
      };
    }
  }
  return null;
}

export function extractLatestUserText(messages) {
  return extractLatestUserMessage(messages)?.text ?? '';
}

export function truncateText(str, maxChars) {
  const s = String(str ?? '');
  if (s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(0, maxChars - 1))}…`;
}

export async function readRecentSessionEvents(session, tailLimit = 80) {
  if (!session) return [];
  try {
    if (typeof session.readEvents === 'function') {
      const total = typeof session.seq === 'number' ? session.seq : undefined;
      const from = total !== undefined && tailLimit > 0 ? Math.max(0, total - tailLimit) : 0;
      const events = await session.readEvents(from, total);
      return Array.isArray(events) ? events : [];
    }
    if (typeof session.snapshotEvents === 'function') {
      const events = session.snapshotEvents();
      if (!Array.isArray(events)) return [];
      return tailLimit > 0 ? events.slice(-tailLimit) : events;
    }
  } catch {
    // Non-fatal: callers degrade gracefully.
  }
  return [];
}

export async function readLatestUserTextFromSession(session, tailLimit = 40) {
  const events = await readRecentSessionEvents(session, tailLimit);
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.type === 'user/message' && isRealUserMessage(ev.data)) {
      const text = extractText(ev.data.content).trim();
      if (text) return text;
    }
  }
  return '';
}

const selectedModelCache = new WeakMap(); // session -> { seq, value }

function pickModelSelection(ev) {
  const type = String(ev?.type ?? '');
  if (type !== 'model/selection' && type !== 'model/selected') return null;
  const data = ev?.data;
  if (!data || typeof data !== 'object') return null;
  const model = typeof data.model === 'string' ? data.model : null;
  if (!model) return null;
  return { provider: typeof data.provider === 'string' ? data.provider : null, model };
}

// Latest `model/selection` of a session, so cost telemetry can price tokens with
// the model that actually ran. Cached per session and only re-read from the
// previously seen seq, so repeated trims stay O(new events).
export async function readSelectedModelFromSession(session) {
  if (!session || typeof session !== 'object') return null;
  const total = typeof session.seq === 'number' ? session.seq : null;
  const cached = selectedModelCache.get(session);
  if (cached && total !== null && cached.seq === total) return cached.value;
  let value = cached?.value ?? null;
  try {
    if (typeof session.readEvents === 'function' && total !== null) {
      const from = cached ? Math.min(cached.seq, total) : Math.max(0, total - 2000);
      const events = await session.readEvents(from, total);
      for (const ev of Array.isArray(events) ? events : []) {
        const picked = pickModelSelection(ev);
        if (picked) value = picked;
      }
    } else if (typeof session.snapshotEvents === 'function') {
      const events = session.snapshotEvents();
      if (Array.isArray(events)) {
        for (const ev of events.slice(-2000)) {
          const picked = pickModelSelection(ev);
          if (picked) value = picked;
        }
      }
    }
  } catch {
    // Keep the previously resolved selection on transient log errors.
  }
  if (total !== null) selectedModelCache.set(session, { seq: total, value });
  return value;
}

export async function readCurrentTurnEvents(session, turn, tailLimit = 200) {
  const events = await readRecentSessionEvents(session, tailLimit);
  const out = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (!ev) continue;
    if (ev.type === 'turn/start' && ev.data?.turn === turn) {
      break;
    }
    if (ev.data?.turn === turn || ev.type === 'user/message') {
      out.push(ev);
    }
  }
  out.reverse();
  // Filter user/message events strictly to those after the previous turn/end if present.
  const filtered = [];
  let sawTurnEnd = false;
  for (let i = out.length - 1; i >= 0; i--) {
    const ev = out[i];
    if (ev.type === 'turn/end' && ev.data?.turn !== turn) {
      sawTurnEnd = true;
      continue;
    }
    if (sawTurnEnd && ev.type === 'user/message' && ev.data?.source?.kind !== 'user') {
      continue;
    }
    if (!sawTurnEnd || ev.data?.turn === turn) {
      filtered.push(ev);
    }
  }
  filtered.reverse();
  return filtered;
}
