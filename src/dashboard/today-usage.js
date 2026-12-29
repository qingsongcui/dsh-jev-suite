// Today's real DSH token usage and estimated cost, reconstructed from local
// session transcripts (no network, no model calls). Usage is read from
// `assistant/message` events carrying `data.usage` (not cumulative `totalTokens`,
// not stream chunks), attributed to the exact `provider/model` in the message's
// `source`, and priced with the same desktop loader + overrides as spotlight
// savings (extended explicitly to output and cacheWrite).
//
// Versioned copies of one session file (session.jsonl.zstd / session.v3... /
// session.v4...) replay the same events, and seeded sessions replay their
// parent's history: both are deduplicated by responseId (falling back to a
// (time, provider/model, inputTokens, outputTokens, cacheReadTokens,
// cacheWriteTokens) fingerprint). `session/end-seed` marks inherited history
// boundaries, so events before the last boundary are excluded. When input,
// output, or a cache field is missing, that token dimension is unknown; if
// pricing needs a missing dimension, `estimatedCny` is null (never zero).

import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { decodeSessionFile, walkSessionFiles } from './history-attribution.js';
import { resolveModelPrice } from '../core/pricing.js';
import { tokensToCny } from '../core/tokens.js';

const DEFAULT_SESSIONS_DIR = join(homedir(), '.dsh', 'sessions');
/** Optional reset baseline: `{ "resetAt": <epoch ms> }` excludes earlier usage for the current day. */
export const DEFAULT_USAGE_RESET_FILE = join(homedir(), '.dsh', 'jev', 'today-usage-reset.json');

export async function readUsageResetAt(file = DEFAULT_USAGE_RESET_FILE) {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    const at = Number(data?.resetAt);
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}
const DEFAULT_CACHE_TTL_MS = 30_000;
const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_CACHE_FILES = 64;
const USAGE_FILE_RE = /\.jsonl(?:\.zstd)?$/;
const VERSIONED_SESSION_RE = /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/;
const USAGE_PRICE_VERSION = 1;

function nonNegativeInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function sourceOf(data) {
  const source = data?.message?.source ?? data?.source;
  if (!source || typeof source !== 'object') return null;
  if (source.kind !== undefined && source.kind !== 'model') return null;
  const provider = typeof source.provider === 'string' && source.provider.trim() ? source.provider.trim() : null;
  const model = typeof source.model === 'string' && source.model.trim() ? source.model.trim() : null;
  if (!provider || !model) return null;
  return { provider, model };
}

function responseIdOf(source, data) {
  const candidates = [
    source?.replayState?.response?.responseId,
    source?.replayState?.response?.id,
    data?.responseId,
    data?.message?.id,
  ];
  for (const id of candidates) {
    if (typeof id === 'string' && id.trim()) return id.trim();
  }
  return null;
}

function effectiveStartMs(dayStart, dayEnd, resetAt) {
  if (typeof resetAt !== 'number' || !Number.isFinite(resetAt)) return dayStart;
  if (resetAt <= dayStart) return dayStart;
  if (resetAt >= dayEnd) return dayEnd;
  return resetAt;
}

function priceFromEntry(priceEntry, tokens) {
  const input = tokens.input ?? 0;
  const output = tokens.output ?? 0;
  const cacheRead = tokens.cacheRead ?? 0;
  const cacheWrite = tokens.cacheWrite ?? 0;
  // A missing token dimension makes the total cost unknown, not artificially cheap.
  if (tokens.input === null || tokens.output === null) return null;
  if (tokens.cacheRead === null || tokens.cacheWrite === null) return null;
  const entry = priceEntry;
  const inputRate = entry.input;
  const cachedRate = entry.cachedInput ?? inputRate;
  const outputRate = entry.output;
  const cacheWriteRate = entry.cacheWrite ?? inputRate;
  if (outputRate === null || outputRate === undefined || cacheWriteRate === null || cacheWriteRate === undefined) return null;
  if (inputRate === null || inputRate === undefined || cachedRate === null || cachedRate === undefined) return null;
  const total = tokensToCny(input, inputRate)
    + tokensToCny(output, outputRate)
    + tokensToCny(cacheRead, cachedRate)
    + tokensToCny(cacheWrite, cacheWriteRate);
  return Number.isFinite(total) ? Math.round(total * 1_000_000) / 1_000_000 : null;
}

/**
 * Returns today's (local calendar day) usage aggregated from DSH session events.
 *
 * Shape:
 * `{ available, totalTokens, estimatedCny, inputTokens, outputTokens,
 *    cacheReadTokens, cacheWriteTokens, events, byModel, unknownTokens,
 *    unpricedTokens, missingTokens, filesScanned, filesSkipped, cacheHits }`
 *
 * `available` is true only when at least one eligible assistant/message usage
 * event was found today. `estimatedCny` is null when no usage event could be
 * priced (unknown price or missing token dimensions); `totalTokens` is null
 * when any token dimension is missing on a counted event.
 */
export async function computeTodayUsage(options = {}) {
  const sessionsDir = options.sessionsDir
    ? resolve(String(options.sessionsDir))
    : DEFAULT_SESSIONS_DIR;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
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
  const priceOverrides = new Map(
    Object.entries(options.modelPricing ?? {}).map(([key, value]) => [key.trim().toLowerCase(), value]),
  );
  const desktopPrices = options.desktopPrices ?? {};

  const d = new Date(now);
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  const startMs = effectiveStartMs(dayStart, dayEnd, options.resetAt);

  const stats = {
    filesScanned: 0,
    filesSkipped: 0,
    cacheHits: 0,
    cacheEvictions: 0,
  };
  const empty = {
    available: false,
    totalTokens: null,
    estimatedCny: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    events: 0,
    byModel: [],
    unknownTokens: 0,
    unpricedTokens: 0,
    missingTokens: 0,
    startMs,
    ...stats,
  };

  const files = await walkSessionFiles(sessionsDir);
  // Versioned session copies replay the same events; prefer the highest version
  // for one session directory so inherited or stale copies cannot double count.
  const byDir = new Map();
  for (const filePath of files) {
    const dir = dirname(filePath);
    const versionMatch = VERSIONED_SESSION_RE.test(filePath.split(/[\\/]/).pop() ?? '')
      ? /\.v(\d+)\.jsonl/.exec(filePath)
      : null;
    const version = versionMatch ? Number(versionMatch[1]) : 0;
    const entry = byDir.get(dir);
    if (!entry || version > entry.version || (version === entry.version && filePath > entry.filePath)) {
      byDir.set(dir, { filePath, version });
    }
  }

  const seenIds = new Set();
  const seenFingerprints = new Set();
  const byModel = new Map();
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let unknownTokens = 0;
  let unpricedTokens = 0;
  let missingTokens = 0;
  let missingDimension = false;
  let totalCny = 0;
  let events = 0;

  function addUsage(tokens, source, priceEntry) {
    events += 1;
    const modelKey = `${source.provider}/${source.model}`;
    const known = (tokens.input ?? 0) + (tokens.output ?? 0)
      + (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0);
    if (tokens.input === null || tokens.output === null
      || tokens.cacheRead === null || tokens.cacheWrite === null) {
      missingDimension = true;
      missingTokens += 1;
    }
    const cost = priceEntry ? priceFromEntry(priceEntry, tokens) : null;
    let entry = byModel.get(modelKey);
    if (!entry) {
      entry = {
        key: modelKey,
        provider: source.provider,
        model: source.model,
        events: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        estimatedCny: null,
        priced: false,
        unpricedTokens: 0,
        missingTokens: 0,
      };
      byModel.set(modelKey, entry);
    }
    entry.events += 1;
    entry.inputTokens += tokens.input ?? 0;
    entry.outputTokens += tokens.output ?? 0;
    entry.cacheReadTokens += tokens.cacheRead ?? 0;
    entry.cacheWriteTokens += tokens.cacheWrite ?? 0;
    entry.totalTokens += known;
    if (cost === null) {
      entry.unpricedTokens += known;
      unpricedTokens += known;
    } else {
      entry.priced = true;
      entry.estimatedCny = (entry.estimatedCny ?? 0) + cost;
      totalCny += cost;
    }
    if (tokens.input === null || tokens.output === null
      || tokens.cacheRead === null || tokens.cacheWrite === null) {
      entry.missingTokens += 1;
    }
    inputTokens += tokens.input ?? 0;
    outputTokens += tokens.output ?? 0;
    cacheReadTokens += tokens.cacheRead ?? 0;
    cacheWriteTokens += tokens.cacheWrite ?? 0;
    unknownTokens += known;
  }

  for (const { filePath } of byDir.values()) {
    let st;
    try {
      st = await stat(filePath);
    } catch {
      stats.filesSkipped += 1;
      continue;
    }
    if (st.mtimeMs < startMs || st.mtimeMs > now + 60_000) continue;
    if (st.size > maxFileBytes) {
      stats.filesSkipped += 1;
      continue;
    }
    stats.filesScanned += 1;

    let parsed = cache.get(filePath);
    if (parsed && (parsed.version !== USAGE_PRICE_VERSION
      || now - parsed.at > cacheTtlMs
      || parsed.size !== st.size
      || parsed.mtimeMs !== st.mtimeMs)) {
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
      const decoded = decodeSessionFile(filePath, buffer);
      if (!decoded) {
        stats.filesSkipped += 1;
        continue;
      }
      let sessionSeeded = false;
      let lastSeedTime = -Infinity;
      const usageEvents = [];
      for (const line of decoded.toString('utf8').split('\n')) {
        if (!line || line.charCodeAt(0) !== 0x7b /* '{' */) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (!ev || typeof ev !== 'object') continue;
        if (ev.type === 'session' && (ev.isSeeded === true || ev.data?.isSeeded === true)) sessionSeeded = true;
        if (ev.type === 'session/end-seed' && typeof ev.time === 'number' && Number.isFinite(ev.time)) {
          if (ev.time > lastSeedTime) lastSeedTime = ev.time;
        }
        if (ev.type !== 'assistant/message' || !ev.data || typeof ev.data !== 'object') continue;
        if (typeof ev.time !== 'number' || !Number.isFinite(ev.time)) continue;
        const usage = ev.data.usage;
        if (!usage || typeof usage !== 'object') continue;
        const source = sourceOf(ev.data);
        if (!source) continue;
        usageEvents.push({ time: ev.time, source, usage, id: responseIdOf(ev.data.message?.source ?? ev.data.source, ev.data) });
      }
      parsed = { version: USAGE_PRICE_VERSION, at: now, size: st.size, mtimeMs: st.mtimeMs, sessionSeeded, lastSeedTime, usageEvents };
      cache.delete(filePath);
      cache.set(filePath, parsed);
      while (cache.size > maxCacheFiles) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
        stats.cacheEvictions += 1;
      }
    }

    // A seeded session (`isSeeded: true`) replays its parent's history before
    // `session/end-seed`; only events after that boundary are its own calls.
    // For non-seeded sessions the boundary is a compacted checkpoint, so prior
    // events are still genuine calls by this session and remain eligible.
    const minTime = parsed.sessionSeeded && parsed.lastSeedTime > -Infinity
      ? parsed.lastSeedTime
      : -Infinity;

    for (const ev of parsed.usageEvents) {
      if (ev.time < startMs || ev.time >= dayEnd || ev.time > now + 60_000) continue;
      if (ev.time <= minTime) continue;
      const u = ev.usage;
      const tokens = {
        input: nonNegativeInt(u.inputTokens),
        output: nonNegativeInt(u.outputTokens),
        cacheRead: u.cacheReadTokens === undefined ? 0 : nonNegativeInt(u.cacheReadTokens),
        cacheWrite: u.cacheWriteTokens === undefined ? 0 : nonNegativeInt(u.cacheWriteTokens),
      };
      if (tokens.input === null && tokens.output === null) continue;
      const fingerprint = `${ev.time}\0${ev.source.provider}\0${ev.source.model}\0${u.inputTokens}\0${u.outputTokens}\0${u.cacheReadTokens ?? ''}\0${u.cacheWriteTokens ?? ''}`;
      const dedupeKey = ev.id ? `id:${ev.id}` : `fp:${fingerprint}`;
      if (ev.id ? seenIds.has(dedupeKey) : seenFingerprints.has(fingerprint)) continue;
      if (ev.id) seenIds.add(dedupeKey);
      else seenFingerprints.add(fingerprint);
      const priceEntry = resolveModelPrice(ev.source, priceOverrides, desktopPrices);
      addUsage(tokens, ev.source, priceEntry);
    }
  }

  const byModelList = [...byModel.values()]
    .sort((a, b) => b.estimatedCny - a.estimatedCny || b.totalTokens - a.totalTokens || a.key.localeCompare(b.key))
    .map((entry) => ({
      ...entry,
      estimatedCny: entry.estimatedCny === null ? null : Math.round(entry.estimatedCny * 1_000_000) / 1_000_000,
    }));

  const totalTokens = !events || missingDimension ? null
    : inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
  return {
    available: events > 0,
    totalTokens,
    // An incomplete day cannot be represented as a total monetary estimate.
    estimatedCny: events === 0 || unpricedTokens > 0 || missingDimension ? null : Math.round(totalCny * 1_000_000) / 1_000_000,
    inputTokens: missingDimension ? null : inputTokens,
    outputTokens: missingDimension ? null : outputTokens,
    cacheReadTokens: missingDimension ? null : cacheReadTokens,
    cacheWriteTokens: missingDimension ? null : cacheWriteTokens,
    events,
    byModel: byModelList,
    unknownTokens,
    unpricedTokens,
    missingTokens,
    startMs,
    ...stats,
  };
}
