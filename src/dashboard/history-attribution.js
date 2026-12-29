// Historical reconstruction of missing model attribution on legacy spotlight audit
// rows. DSH's session JSONL records ("tool/result" + "assistant/message") carry the
// exact trimmed text and the model that issued the tool call, so an audit row can
// be attributed only when one session candidate matches strictly and uniquely.
//
// Invariant: audit rows are never mutated on disk. Callers receive shallow copies
// with `provider` / `model` filled in; ambiguous or unmatched rows stay unknown.

import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { estimateTextTokens } from '../core/tokens.js';

const require = createRequire(import.meta.url);

const DEFAULT_SESSIONS_DIR = join(homedir(), '.dsh', 'sessions');
const DEFAULT_MATCH_WINDOW_MS = 2000;
const DEFAULT_CACHE_TTL_MS = 60_000;
const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_CACHE_FILES = 64;
const SESSION_FILE_RE = /\.jsonl(?:\.zstd)?$/;
const HEADER_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const SPOTLIGHT_MARKER = '[jev-spotlight:';

function zstdDecompress(buffer) {
  let zlib;
  try {
    zlib = require('node:zlib');
  } catch {
    return null;
  }
  if (typeof zlib.zstdDecompressSync !== 'function') return null;
  try {
    return zlib.zstdDecompressSync(buffer);
  } catch {
    return null;
  }
}

export function decodeSessionFile(filePath, buffer) {
  if (filePath.endsWith('.zstd')) {
    if (buffer.length < 4 || !buffer.subarray(0, 4).equals(HEADER_MAGIC)) return null;
    return zstdDecompress(buffer);
  }
  // Uncompressed session logs are UTF-8 JSONL; avoid accidentally treating binary
  // or zstd data without the extension as a session log.
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(HEADER_MAGIC)) return null;
  return buffer;
}

function callIdOf(resultEvent) {
  const data = resultEvent?.data;
  if (!data || typeof data !== 'object') return null;
  const message = data.message;
  const candidates = [
    data.toolCallId,
    message?.toolCallId,
    message?.source?.callId,
    data.source?.callId,
    data.callId,
  ];
  for (const id of candidates) {
    if (typeof id === 'string' && id) return id;
  }
  return null;
}

function longestText(blocks) {
  if (!Array.isArray(blocks)) return null;
  let best = null;
  let bestLen = -1;
  for (const block of blocks) {
    if (block && block.type === 'text' && typeof block.text === 'string' && block.text.length > bestLen) {
      best = block.text;
      bestLen = block.text.length;
    }
  }
  return best;
}

// One session file can be replayed under several versioned filenames. Indexing by
// (toolName, trimmedChars, trimmedTokensEst, time) is safe; nothing is ever reused
// across audit rows, and no block is guessed from a nearby time window alone.
function parseSessionText(text, filePath) {
  const issuers = new Map(); // tool-call id -> { toolName, provider, model }
  const results = [];
  let minTime = Infinity;
  let maxTime = -Infinity;

  const lines = text.split('\n');
  for (const line of lines) {
    if (!line || line.charCodeAt(0) !== 0x7b /* '{' */) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      // Skip corrupt event lines without failing the whole file.
      continue;
    }
    if (!ev || typeof ev !== 'object') continue;
    const time = ev.time;
    if (typeof time === 'number' && Number.isFinite(time)) {
      if (time < minTime) minTime = time;
      if (time > maxTime) maxTime = time;
    }

    if (ev.type === 'assistant/message') {
      const data = ev.data;
      if (!data || typeof data !== 'object') continue;
      // DSH session versions carry either data.message.source/content or data.source/content.
      const source = data.message?.source ?? data.source;
      const provider = source?.provider;
      const model = source?.model;
      if (source?.kind !== 'model' || typeof provider !== 'string' || !provider || typeof model !== 'string' || !model) continue;
      const content = Array.isArray(data.message?.content) ? data.message.content : data.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (block?.type === 'tool-call' && typeof block.id === 'string' && block.id
          && typeof block.name === 'string' && block.name) {
          issuers.set(block.id, { toolName: block.name, provider, model });
        }
      }
    } else if (ev.type === 'tool/result') {
      const callId = callIdOf(ev);
      if (!callId) continue;
      const trimmedText = longestText(ev.data?.message?.content ?? ev.data?.content);
      // Only spotlight-rewritten tool results are eligible for attribution.
      if (trimmedText === null || !trimmedText.includes(SPOTLIGHT_MARKER)) continue;
      results.push({ time, callId, trimmedText });
    }
  }

  const candidates = [];
  for (const result of results) {
    if (typeof result.time !== 'number' || !Number.isFinite(result.time)) continue;
    const issuer = issuers.get(result.callId);
    if (!issuer) continue;
    candidates.push({
      toolName: issuer.toolName,
      trimmedChars: result.trimmedText.length, // UTF-16 code units, matching audit meta.trimmedChars
      trimmedTokensEst: estimateTextTokens(result.trimmedText),
      time: result.time,
      provider: issuer.provider,
      model: issuer.model,
      filePath,
    });
  }
  return { minTime, maxTime, candidates };
}

function parseSessionBuffer(filePath, buffer) {
  const decoded = decodeSessionFile(filePath, buffer);
  if (!decoded) return null;
  const text = decoded.toString('utf8');
  try {
    return parseSessionText(text, filePath);
  } catch {
    return null;
  }
}

function candidateKey(c) {
  return `${c.toolName}\0${c.trimmedChars}\0${c.trimmedTokensEst}`;
}

function auditTarget(auditRecord) {
  const meta = auditRecord?.meta;
  if (!meta || typeof meta !== 'object') return null;
  if (typeof meta.model === 'string' && meta.model) return null;
  const toolName = meta.toolName;
  const trimmedChars = meta.trimmedChars;
  const trimmedTokensEst = meta.trimmedTokensEst;
  if (typeof toolName !== 'string' || !toolName) return null;
  if (!Number.isFinite(trimmedChars) || !Number.isFinite(trimmedTokensEst)) return null;
  const tsMs = typeof auditRecord.ts === 'string' ? Date.parse(auditRecord.ts) : NaN;
  if (!Number.isFinite(tsMs)) return null;
  return { tsMs, toolName, trimmedChars, trimmedTokensEst };
}

export async function walkSessionFiles(root) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      out.push(...await walkSessionFiles(full));
    } else if (entry.isFile() && SESSION_FILE_RE.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Reconstructs provider/model for legacy `dsh-spotlight-applied` audit rows by
 * matching them one-to-one against session tool/result events.
 *
 * Returns `{ records, stats }` where `records` is a new array of audit records
 * (unmatched ones are the same object references, matched ones are shallow clones
 * with `meta` cloned and provider/model filled). No input is modified.
 */
export async function backfillHistoryAttribution(records = [], options = {}) {
  const sessionsDir = options.sessionsDir
    ? resolve(String(options.sessionsDir))
    : DEFAULT_SESSIONS_DIR;
  const matchWindowMs = Number.isFinite(options.matchWindowMs)
    ? Math.max(0, options.matchWindowMs)
    : DEFAULT_MATCH_WINDOW_MS;
  const cacheTtlMs = Number.isFinite(options.cacheTtlMs)
    ? Math.max(0, options.cacheTtlMs)
    : DEFAULT_CACHE_TTL_MS;
  const maxFileBytes = Number.isFinite(options.maxFileBytes)
    ? Math.max(1024, options.maxFileBytes)
    : DEFAULT_MAX_FILE_BYTES;
  const maxCacheFiles = Number.isFinite(options.maxCacheFiles)
    ? Math.max(1, options.maxCacheFiles)
    : DEFAULT_MAX_CACHE_FILES;
  const cache = options.cache instanceof Map ? options.cache : new Map();
  const now = Number.isFinite(options.now) ? options.now : Date.now();

  // AuditLogReader.samples wrap records as { r, tsMs }; accept both shapes.
  const plain = records.map((item) => (item && typeof item === 'object' && 'r' in item ? item.r : item));
  const targets = [];
  for (let i = 0; i < plain.length; i++) {
    const r = plain[i];
    if (r?.module !== 'spotlight' || r?.role !== 'dsh-spotlight-applied') continue;
    const target = auditTarget(r);
    if (target) targets.push({ index: i, ...target });
  }
  const stats = {
    candidates: targets.length,
    matched: 0,
    ambiguous: 0,
    unmatched: 0,
    filesScanned: 0,
    filesSkipped: 0,
    cacheHits: 0,
    cacheEvictions: 0,
  };
  if (targets.length === 0) return { records, stats };

  // Audit rows may be slightly out of chronological order; the oldest unmatched
  // timestamp bounds both the session mtime filter and the time window.
  let oldestTargetMs = Infinity;
  for (const t of targets) {
    if (t.tsMs < oldestTargetMs) oldestTargetMs = t.tsMs;
  }
  const minSessionMtime = oldestTargetMs - matchWindowMs;

  const files = await walkSessionFiles(sessionsDir);

  const byKey = new Map();
  for (const filePath of files) {
    let st;
    try {
      st = await stat(filePath);
    } catch {
      stats.filesSkipped += 1;
      continue;
    }
    // A session file's mtime is at least the timestamp of its last event, so
    // anything last written before the oldest unmatched audit row cannot hold
    // a matching result. Skipping these files avoids decompressing old archives.
    if (st.mtimeMs < minSessionMtime) continue;
    if (st.size > maxFileBytes || st.mtimeMs > now + 60_000) {
      stats.filesSkipped += 1;
      continue;
    }
    stats.filesScanned += 1;

    let parsed = cache.get(filePath);
    if (parsed && (now - parsed.at > cacheTtlMs || parsed.size !== st.size || parsed.mtimeMs !== st.mtimeMs)) {
      cache.delete(filePath);
      parsed = null;
    }
    if (parsed) {
      stats.cacheHits += 1;
    } else {
      let buffer;
      try {
        buffer = await readFile(filePath);
      } catch {
        stats.filesSkipped += 1;
        continue;
      }
      parsed = parseSessionBuffer(filePath, buffer);
      if (!parsed || parsed.minTime === Infinity) {
        stats.filesSkipped += 1;
        continue;
      }
      parsed.at = now;
      parsed.size = st.size;
      parsed.mtimeMs = st.mtimeMs;
      cache.set(filePath, parsed);
      while (cache.size > maxCacheFiles) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
        stats.cacheEvictions += 1;
      }
    }

    // A session file only contributes candidates within the audit time window.
    for (const c of parsed.candidates) {
      if (c.time < oldestTargetMs) continue;
      const key = candidateKey(c);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(c);
    }
  }

  const out = [...records];
  const attribution = new Map();
  const matches = new Map();
  const candidateUse = new Map();
  for (const target of targets) {
    const fits = (byKey.get(candidateKey(target)) || []).filter((c) =>
      c.time >= target.tsMs && c.time <= target.tsMs + matchWindowMs);
    matches.set(target.index, fits);
    for (const hit of fits) candidateUse.set(hit, (candidateUse.get(hit) ?? 0) + 1);
  }
  for (const target of targets) {
    const fits = matches.get(target.index);
    if (fits.length === 1 && candidateUse.get(fits[0]) === 1) {
      attribution.set(target.index, fits[0]);
      stats.matched += 1;
    } else if (fits.length) {
      stats.ambiguous += 1;
    } else {
      stats.unmatched += 1;
    }
  }

  for (const [index, hit] of attribution) {
    const original = plain[index];
    const filled = {
      ...original,
      meta: {
        ...original.meta,
        provider: hit.provider,
        model: hit.model,
      },
    };
    // Preserve AuditLogReader's wrapper shape so aggregateDashboard keeps its
    // pre-parsed timestamps, while leaving the original samples untouched.
    out[index] = records[index] && typeof records[index] === 'object' && 'r' in records[index]
      ? { ...records[index], r: filled }
      : filled;
  }
  return { records: out, stats };
}
