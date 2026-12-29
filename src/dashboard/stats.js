import { open, stat } from 'node:fs/promises';
import { MODULE_NAMES } from '../core/runtime.js';
import {
  estimateTextTokens,
  effortWeight,
  EFFORT_WEIGHTS,
  tokensToCny,
} from '../core/tokens.js';
import { modelPriceKey, resolveModelPrice } from '../core/pricing.js';

export const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export const WINDOW_MS = {
  '1h': 3_600_000,
  '24h': 86_400_000,
  '7d': 604_800_000,
  '30d': 2_592_000_000,
  all: null,
};

const ACTION_ROLES = new Set([
  'dsh-auto-effort-routed',
  'dsh-auto-effort-fallback',
  'dsh-spotlight-applied',
  'dsh-spotlight-skipped',
  'dsh-semantic-find-done',
  'dsh-parallel-guide-hint',
  'dsh-turn-gate-steer',
  'dsh-title-drift-update',
  'dsh-title-drift-keep',
  'dsh-pre-guard-action',
]);

const DEFAULT_PRE_GUARD_THRESHOLDS = {
  denyThreshold: 0.80,
  riskAskThreshold: 0.68,
  safeAllowThreshold: 0.85,
  safeRiskCeiling: 0.15,
};

export function normalizeWindow(value) {
  const key = String(value ?? '').trim();
  return Object.prototype.hasOwnProperty.call(WINDOW_MS, key) ? key : '24h';
}

export function normalizeBaseline(value) {
  const key = String(value ?? '').trim();
  return Object.prototype.hasOwnProperty.call(EFFORT_WEIGHTS, key) ? key : 'high';
}

export function normalizeEffortScope(value) {
  return value === 'all' ? 'all' : 'auto';
}

function round(n, digits = 4) {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function formatCnyText(value) {
  const n = Number.isFinite(value) ? value : 0;
  if (n === 0) return '¥0';
  if (n < 0.01) return `¥${n.toFixed(6)}`;
  if (n < 1) return `¥${n.toFixed(4)}`;
  return `¥${n.toFixed(2)}`;
}

function percentile(sortedValues, q) {
  if (sortedValues.length === 0) return 0;
  const idx = (sortedValues.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return Math.round(sortedValues[lo]);
  return Math.round(sortedValues[lo] + (sortedValues[hi] - sortedValues[lo]) * (idx - lo));
}

function summarizeLatencies(values) {
  const sorted = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) return { avgLatencyMs: 0, p50LatencyMs: 0, p95LatencyMs: 0, maxLatencyMs: 0 };
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    avgLatencyMs: Math.round(sum / sorted.length),
    p50LatencyMs: percentile(sorted, 0.5),
    p95LatencyMs: percentile(sorted, 0.95),
    maxLatencyMs: Math.round(sorted[sorted.length - 1]),
  };
}

function median(values) {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function noulOf(answers, key) {
  const a = answers?.[key];
  if (typeof a === 'number' && Number.isFinite(a)) return Math.max(0, Math.min(1, a));
  if (a && typeof a === 'object') {
    if (typeof a.noul === 'number' && Number.isFinite(a.noul)) return Math.max(0, Math.min(1, a.noul));
    if (typeof a.true === 'number' && Number.isFinite(a.true)) return Math.max(0, Math.min(1, a.true));
  }
  if (typeof a === 'boolean') return a ? 1 : 0;
  return null;
}

function moduleFromRole(role) {
  const s = String(role ?? '');
  for (const name of MODULE_NAMES) {
    if (s.includes(name)) return name;
  }
  return null;
}

function classifyKind(r) {
  if (r.recordType === 'judge') return 'judge';
  if (r.recordType === 'action') return 'action';
  return ACTION_ROLES.has(r.role) ? 'action' : 'judge';
}

function parseSpotlightSummary(summary) {
  const s = String(summary ?? '');
  const m = s.match(/^([^:：]+)[:：]\s*(\d+)L→(\d+)L\s*\(\s*-\s*(\d+(?:\.\d+)?)\s*%\s*\)/);
  if (m) {
    return {
      toolName: m[1].trim() || 'unknown',
      originalLines: Number(m[2]),
      keptLines: Number(m[3]),
      ratioPct: Number(m[4]) / 100,
    };
  }
  return null;
}

function parseSpotlightJudgeSummary(summary) {
  const m = String(summary ?? '').match(/^(\S+)\s+(\d+)([LC])\s*\(/);
  if (!m) return null;
  return {
    toolName: m[1],
    amount: Number(m[2]),
    unit: m[3],
  };
}

export function extractAuditSample(raw, byteLength = 0) {
  try {
    const r = JSON.parse(raw);
    if (!r || typeof r !== 'object') return null;
    const tsMs = typeof r.ts === 'string' ? Date.parse(r.ts) : NaN;
    if (!Number.isFinite(tsMs)) return null;
    return { r, tsMs, byteLength };
  } catch {
    return null;
  }
}

/**
 * Incremental reader for the JSONL audit log. Reads at most maxBytes on first load,
 * then only newly appended bytes, buffering incomplete tail lines as raw bytes so
 * multi-byte UTF-8 characters are never split mid-codepoint.
 */
export class AuditLogReader {
  constructor({ filePath, maxBytes = 16 * 1024 * 1024, maxRecords = 120_000 } = {}) {
    this.filePath = filePath || '';
    this.maxBytes = Math.max(64 * 1024, maxBytes);
    this.maxRecords = Math.max(1000, maxRecords);
    this.samples = [];
    this.offset = 0;
    this.remainderBuf = Buffer.alloc(0);
    this.parseErrors = 0;
    this.truncated = false;
    this.initialized = false;
    this.sizeBytes = 0;
    this.skipPartialFirstLine = false;
  }

  _consumeBytes(chunk) {
    const combined = this.remainderBuf.length > 0 ? Buffer.concat([this.remainderBuf, chunk]) : chunk;
    const lastNl = combined.lastIndexOf(0x0a);
    if (lastNl < 0) {
      // Guard against an unbounded single-line write.
      this.remainderBuf = combined.length > 2 * 1024 * 1024
        ? combined.subarray(combined.length - 2 * 1024 * 1024)
        : combined;
      return;
    }
    const complete = combined.subarray(0, lastNl).toString('utf8');
    this.remainderBuf = Buffer.from(combined.subarray(lastNl + 1));
    if (!complete) return;
    const lines = complete.split('\n');
    if (this.skipPartialFirstLine) {
      lines.shift();
      this.skipPartialFirstLine = false;
    }
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const sample = extractAuditSample(trimmed, Buffer.byteLength(trimmed));
      if (sample) this.samples.push(sample);
      else this.parseErrors += 1;
    }
  }

  async _readRange(start, end) {
    const handle = await open(this.filePath, 'r');
    try {
      let pos = start;
      const buf = Buffer.allocUnsafe(1024 * 1024);
      while (pos < end) {
        const want = Math.min(buf.length, end - pos);
        const { bytesRead } = await handle.read(buf, 0, want, pos);
        if (bytesRead <= 0) break;
        this._consumeBytes(buf.subarray(0, bytesRead));
        pos += bytesRead;
      }
      this.offset = pos;
    } finally {
      await handle.close();
    }
  }

  async read() {
    if (!this.filePath) return this.meta();
    let st;
    try {
      st = await stat(this.filePath);
    } catch {
      this.samples = [];
      this.offset = 0;
      this.remainderBuf = Buffer.alloc(0);
      this.initialized = false;
      this.sizeBytes = 0;
      this.skipPartialFirstLine = false;
      return this.meta();
    }
    this.sizeBytes = st.size;
    try {
      if (!this.initialized || st.size < this.offset) {
        this.samples = [];
        this.parseErrors = 0;
        this.remainderBuf = Buffer.alloc(0);
        this.truncated = st.size > this.maxBytes;
        const start = Math.max(0, st.size - this.maxBytes);
        this.skipPartialFirstLine = start > 0;
        this.offset = start;
        await this._readRange(start, st.size);
        this.skipPartialFirstLine = false;
        this.initialized = true;
      } else if (st.size > this.offset) {
        await this._readRange(this.offset, st.size);
      }
      if (this.samples.length > this.maxRecords) {
        this.samples.splice(0, this.samples.length - this.maxRecords);
      }
    } catch {
      // Keep previously parsed samples on transient read errors.
    }
    return this.meta();
  }

  meta() {
    return {
      path: this.filePath,
      sizeBytes: this.sizeBytes,
      loadedRecords: this.samples.length,
      parseErrors: this.parseErrors,
      truncated: this.truncated,
      pendingTailBytes: this.remainderBuf.length,
    };
  }
}

// One auto-effort decision = one user message. Inside a turn every tool-loop LLM
// call reuses the cached routing result, so counting routed records as decisions
// over-counts long agentic turns by an order of magnitude (e.g. 411 routed calls
// in 24h were only 15 real decisions). New records carry meta.msgId (the user
// message id); legacy records without it are folded when the identical outcome
// repeats within LEGACY_DECISION_GAP_MS.
const LEGACY_DECISION_GAP_MS = 5 * 60_000;

function dedupeEffortDecisions(items) {
  const ordered = [...items].sort((a, b) => a.tsMs - b.tsMs);
  const seenMsg = new Set();
  const lastTs = new Map();
  const out = [];
  for (const it of ordered) {
    if (it.msgId) {
      if (seenMsg.has(it.msgId)) continue;
      seenMsg.add(it.msgId);
      out.push(it);
      continue;
    }
    const key = `${it.from}|${it.modelLabel ?? ''}|${it.to}|${it.netScore}|${it.reason}`;
    const prev = lastTs.get(key);
    if (prev === undefined || it.tsMs - prev > LEGACY_DECISION_GAP_MS) out.push(it);
    lastTs.set(key, it.tsMs);
  }
  return out;
}

function computeEffortStats(actionRecords, judgeRecords, options) {
  const scope = normalizeEffortScope(options.effortScope);
  const baseline = normalizeBaseline(options.baseline);
  const routedAll = [];
  let fallbackAttempts = 0;

  for (const { r, tsMs } of actionRecords) {
    if (r.role === 'dsh-auto-effort-fallback') {
      fallbackAttempts += 1;
      continue;
    }
    if (r.role !== 'dsh-auto-effort-routed') continue;
    const meta = r.meta && typeof r.meta === 'object' ? r.meta : {};
    const summary = String(meta.summary ?? '');
    const from = meta.from != null
      ? String(meta.from)
      : (summary.startsWith('auto→') ? 'auto' : (summary.match(/^([a-z]+)→/)?.[1] ?? null));
    const to = meta.to
      ? String(meta.to)
      : (summary.match(/→([a-z]+)/)?.[1] ?? '');
    if (!to || to === 'auto') continue;
    let reason = typeof meta.reason === 'string' && meta.reason ? meta.reason : '';
    if (!reason) {
      if (summary.includes('ultrathink')) reason = 'keyword:ultrathink';
      else if (summary.includes('chillax')) reason = 'keyword:chillax';
      else if (summary.includes('fallback')) reason = 'fallback-middle';
      else if (summary.includes('single-level')) reason = 'single-level';
      else reason = 'score';
    }
    const modelLabel = meta.model
      ? `${meta.provider ? `${meta.provider}/` : ''}${meta.model}`
      : null;
    routedAll.push({
      from,
      to,
      isAutoFrom: from === 'auto',
      netScore: typeof meta.netScore === 'number' && Number.isFinite(meta.netScore) ? meta.netScore : null,
      reason,
      modelLabel,
      tsMs: Number.isFinite(tsMs) ? tsMs : (Date.parse(r.ts) || 0),
      msgId: typeof meta.msgId === 'string' && meta.msgId ? meta.msgId : null,
    });
  }

  const autoOnlyRecords = routedAll.filter((x) => x.isAutoFrom);
  const scoped = scope === 'all' ? routedAll : autoOnlyRecords;
  const decisions = dedupeEffortDecisions(scoped);
  const total = decisions.length;
  const callTotal = scoped.length;

  const levelCounts = new Map(EFFORT_ORDER.map((l) => [l, 0]));
  const callLevelCounts = new Map(EFFORT_ORDER.map((l) => [l, 0]));
  let netSum = 0;
  let netCount = 0;
  let actualWeightSum = 0;
  let fallbackCount = 0;
  const reasonCounts = new Map();
  const modelGroups = new Map();

  for (const item of scoped) {
    callLevelCounts.set(item.to, (callLevelCounts.get(item.to) ?? 0) + 1);
  }
  for (const item of decisions) {
    levelCounts.set(item.to, (levelCounts.get(item.to) ?? 0) + 1);
    if (item.netScore !== null) {
      netSum += item.netScore;
      netCount += 1;
    }
    actualWeightSum += effortWeight(item.to);
    reasonCounts.set(item.reason, (reasonCounts.get(item.reason) ?? 0) + 1);
    if (item.reason === 'fallback-middle') fallbackCount += 1;
    if (item.modelLabel) {
      if (!modelGroups.has(item.modelLabel)) modelGroups.set(item.modelLabel, new Map());
      const mc = modelGroups.get(item.modelLabel);
      mc.set(item.to, (mc.get(item.to) ?? 0) + 1);
    }
  }

  const allLevels = [...EFFORT_ORDER, ...[...levelCounts.keys()].filter((l) => !EFFORT_ORDER.includes(l))];
  const levels = allLevels.map((level) => {
    const count = levelCounts.get(level) ?? 0;
    return { level, count, share: total > 0 ? round(count / total) : 0 };
  });
  const callLevels = allLevels.map((level) => {
    const count = callLevelCounts.get(level) ?? 0;
    return { level, count, share: callTotal > 0 ? round(count / callTotal) : 0 };
  });

  const countOf = (l) => levelCounts.get(l) ?? 0;
  const baselineWeightSum = total * effortWeight(baseline);
  const autoJudgeCalls = judgeRecords.filter((x) => x.r.role === 'dsh-auto-effort' && !x.r.cached).length;
  const unlabeledModelCount = decisions.filter((x) => !x.modelLabel).length;

  return {
    scope,
    baseline,
    total,
    callTotal,
    autoOnlyTotal: autoOnlyRecords.length,
    autoOnlyDecisionTotal: dedupeEffortDecisions(autoOnlyRecords).length,
    nonAutoTotal: routedAll.length - autoOnlyRecords.length,
    judgeCalls: autoJudgeCalls,
    levels,
    callLevels,
    lightShare: total > 0 ? round((countOf('minimal') + countOf('low')) / total) : 0,
    mediumShare: total > 0 ? round(countOf('medium') / total) : 0,
    highShare: total > 0 ? round(countOf('high') / total) : 0,
    heavyShare: total > 0 ? round((countOf('xhigh') + countOf('max')) / total) : 0,
    avgNetScore: netCount > 0 ? round(netSum / netCount, 3) : null,
    fallbackCount,
    fallbackAttempts,
    fallbackRate: total > 0 ? round(fallbackCount / total) : 0,
    reasons: [...reasonCounts.entries()]
      .map(([reason, count]) => ({ reason, count, share: total > 0 ? round(count / total) : 0 }))
      .sort((a, b) => b.count - a.count),
    models: [...modelGroups.entries()]
      .map(([model, mc]) => {
        const mTotal = [...mc.values()].reduce((a, b) => a + b, 0);
        return {
          model,
          total: mTotal,
          levels: allLevels
            .map((level) => ({ level, count: mc.get(level) ?? 0 }))
            .filter((x) => x.count > 0)
            .map((x) => ({ ...x, share: mTotal > 0 ? round(x.count / mTotal) : 0 })),
        };
      })
      .sort((a, b) => b.total - a.total),
    unlabeledModelCount,
    baselineWeightSum: round(baselineWeightSum, 2),
    actualWeightSum: round(actualWeightSum, 2),
    relativeThinkingDeltaPct: baselineWeightSum > 0
      ? round((baselineWeightSum - actualWeightSum) / baselineWeightSum)
      : 0,
  };
}

function computeSpotlightStats(actionRecords, allParsedSorted, { modelPricing, desktopPrices }) {
  const priceOverrides = new Map(Object.entries(modelPricing ?? {}).map(([key, value]) => [key.trim().toLowerCase(), value]));
  const judgeIndex = [];
  for (const p of allParsedSorted) {
    if (p.r.role !== 'dsh-spotlight' || p.r.cached) continue;
    const meta = p.r.meta || {};
    const parsed = parseSpotlightJudgeSummary(meta.summary);
    if (parsed) judgeIndex.push({ tsMs: p.tsMs, ...parsed });
  }

  const rawItems = [];
  const skipReasons = new Map();
  let skippedLoggedCount = 0;

  for (const { r, tsMs } of actionRecords) {
    if (r.role === 'dsh-spotlight-skipped') {
      skippedLoggedCount += 1;
      const reason = String(r.meta?.reason ?? 'unknown');
      skipReasons.set(reason, (skipReasons.get(reason) ?? 0) + 1);
      continue;
    }
    if (r.role !== 'dsh-spotlight-applied') continue;
    const meta = r.meta && typeof r.meta === 'object' ? r.meta : {};
    const summaryParsed = parseSpotlightSummary(meta.summary);
    const toolName = String(meta.toolName ?? summaryParsed?.toolName ?? 'unknown');
    const originalLines = Number.isFinite(meta.originalLines)
      ? meta.originalLines
      : (summaryParsed?.originalLines ?? 1);
    const keptLines = Number.isFinite(meta.keptLines)
      ? meta.keptLines
      : (summaryParsed?.keptLines ?? originalLines);
    const ratioFromPct = summaryParsed ? Math.max(0, Math.min(1, summaryParsed.ratioPct)) : null;

    let exactOriginalChars = Number.isFinite(meta.originalChars) && meta.originalChars > 0
      ? meta.originalChars
      : null;
    let exactTrimmedChars = Number.isFinite(meta.trimmedChars) && meta.trimmedChars >= 0
      ? meta.trimmedChars
      : null;
    let kind = exactOriginalChars !== null ? 'exact' : 'estimated';

    // Historical 1-line char-chunk trims logged exact source chars in the paired judge summary ("bash 54321C (...)").
    if (exactOriginalChars === null) {
      for (let i = judgeIndex.length - 1; i >= 0; i--) {
        const j = judgeIndex[i];
        if (j.tsMs > tsMs + 1000) continue;
        if (tsMs - j.tsMs > 30_000) break;
        if (j.unit === 'C' && (j.toolName === toolName || originalLines === 1)) {
          exactOriginalChars = j.amount;
          exactTrimmedChars = Math.max(0, Math.round(j.amount * (1 - (ratioFromPct ?? 0))));
          kind = 'inferred';
          break;
        }
      }
    }

    const provider = typeof meta.provider === 'string' ? meta.provider : null;
    const model = typeof meta.model === 'string' ? meta.model : null;
    const priceEntry = model ? resolveModelPrice({ provider, model }, priceOverrides, desktopPrices) : null;

    rawItems.push({
      tsMs,
      toolName,
      provider,
      model,
      priceEntry,
      originalLines,
      keptLines,
      ratioFromPct,
      originalChars: exactOriginalChars,
      trimmedChars: exactTrimmedChars,
      originalTokensEst: Number.isFinite(meta.originalTokensEst) ? meta.originalTokensEst : null,
      trimmedTokensEst: Number.isFinite(meta.trimmedTokensEst) ? meta.trimmedTokensEst : null,
      savedTokensEst: Number.isFinite(meta.savedTokensEst) ? meta.savedTokensEst : null,
      kind,
    });
  }

  const exactRatios = rawItems
    .filter((x) => x.kind === 'exact' && x.originalLines > 0)
    .map((x) => x.originalChars / x.originalLines);
  const charsPerLine = median(exactRatios) || 56;

  const tokenPerCharRatios = rawItems
    .filter((x) => (x.kind === 'exact' || x.kind === 'inferred') && x.originalTokensEst > 0 && x.originalChars > 0)
    .map((x) => x.originalTokensEst / x.originalChars);
  const tokenPerChar = median(tokenPerCharRatios) || 0.26;

  let originalChars = 0;
  let trimmedChars = 0;
  let savedChars = 0;
  let originalTokensEst = 0;
  let trimmedTokensEst = 0;
  let savedTokensEst = 0;
  let originalLines = 0;
  let keptLines = 0;
  let exactCount = 0;
  let inferredCount = 0;
  let estimatedCount = 0;
  let maxSingleSavedTokens = 0;
  let savedCny = 0;
  let savedCnyCached = 0;
  let pricedTokens = 0;
  let unpricedTokens = 0;
  const savingsRates = [];
  const byToolMap = new Map();
  const byModelMap = new Map();

  for (const item of rawItems) {
    let oc = item.originalChars;
    let tc = item.trimmedChars;
    let oTok = item.originalTokensEst;
    let tTok = item.trimmedTokensEst;
    let sTok = item.savedTokensEst;

    if (item.kind === 'estimated' || oc === null) {
      if (item.kind !== 'inferred') estimatedCount += 1;
      oc = oc ?? Math.max(1, Math.round(item.originalLines * charsPerLine));
      const ratio = item.ratioFromPct ?? (item.originalLines > 0 ? (item.originalLines - item.keptLines) / item.originalLines : 0);
      tc = tc ?? Math.max(0, Math.round(oc * (1 - Math.max(0, Math.min(1, ratio)))));
    } else if (item.kind === 'exact') {
      exactCount += 1;
    } else {
      inferredCount += 1;
    }

    if (oTok === null) oTok = Math.round(oc * tokenPerChar);
    if (tTok === null) tTok = Math.round(tc * tokenPerChar);
    if (sTok === null) sTok = Math.max(0, oTok - tTok);

    originalChars += oc;
    trimmedChars += tc;
    savedChars += Math.max(0, oc - tc);
    originalTokensEst += oTok;
    trimmedTokensEst += tTok;
    savedTokensEst += sTok;
    originalLines += item.originalLines;
    keptLines += item.keptLines;
    maxSingleSavedTokens = Math.max(maxSingleSavedTokens, sTok);
    savingsRates.push(oTok > 0 ? sTok / oTok : 0);
    item.computedSavedTokens = sTok;
    item.computedCny = item.priceEntry ? tokensToCny(sTok, item.priceEntry.input) : null;
    item.computedCachedCny = item.priceEntry ? tokensToCny(sTok, item.priceEntry.cachedInput) : null;
    if (item.computedCny === null) {
      unpricedTokens += sTok;
    } else {
      pricedTokens += sTok;
      savedCny += item.computedCny;
      savedCnyCached += item.computedCachedCny;
    }

    if (!byToolMap.has(item.toolName)) {
      byToolMap.set(item.toolName, {
        toolName: item.toolName,
        count: 0,
        originalTokensEst: 0,
        savedTokensEst: 0,
        savedCny: 0,
        unpricedTokens: 0,
      });
    }
    const bt = byToolMap.get(item.toolName);
    bt.count += 1;
    bt.originalTokensEst += oTok;
    bt.savedTokensEst += sTok;
    if (item.computedCny === null) bt.unpricedTokens += sTok;
    else bt.savedCny += item.computedCny;

    const modelKey = item.model ? modelPriceKey(item.provider, item.model) : 'unknown';
    if (!byModelMap.has(modelKey)) {
      byModelMap.set(modelKey, {
        key: modelKey,
        provider: item.provider,
        model: item.model,
        priced: Boolean(item.priceEntry),
        inputCnyPerMillion: item.priceEntry ? item.priceEntry.input : null,
        cachedInputCnyPerMillion: item.priceEntry ? item.priceEntry.cachedInput : null,
        trims: 0,
        tokens: 0,
        cny: 0,
        cachedCny: 0,
      });
    }
    const bm = byModelMap.get(modelKey);
    bm.trims += 1;
    bm.tokens += sTok;
    if (item.computedCny !== null) {
      bm.cny += item.computedCny;
      bm.cachedCny += item.computedCachedCny;
    }
  }

  const appliedCount = rawItems.length;
  return {
    appliedCount,
    skippedLoggedCount,
    exactCount,
    inferredCount,
    estimatedCount,
    hasEstimates: inferredCount + estimatedCount > 0,
    calibration: { charsPerLine: round(charsPerLine, 1), tokenPerChar: round(tokenPerChar, 3) },
    originalChars,
    trimmedChars,
    savedChars,
    charSavingsRate: originalChars > 0 ? round(savedChars / originalChars) : 0,
    originalTokensEst,
    trimmedTokensEst,
    savedTokensEst,
    savedCny: round(savedCny, 6),
    savedCnyCached: round(savedCnyCached, 6),
    pricedTokens,
    unpricedTokens,
    tokenSavingsRate: originalTokensEst > 0 ? round(savedTokensEst / originalTokensEst) : 0,
    originalLines,
    keptLines,
    lineSavingsRate: originalLines > 0 ? round((originalLines - keptLines) / originalLines) : 0,
    avgSavedTokensPerTrim: appliedCount > 0 ? Math.round(savedTokensEst / appliedCount) : 0,
    maxSingleSavedTokens,
    medianTokenSavingsRate: round(median(savingsRates)),
    contextWindows128k: round(savedTokensEst / 128_000, 3),
    byTool: [...byToolMap.values()]
      .map((t) => ({
        ...t,
        savedCny: round(t.savedCny, 6),
        tokenSavingsRate: t.originalTokensEst > 0 ? round(t.savedTokensEst / t.originalTokensEst) : 0,
      }))
      .sort((a, b) => b.savedTokensEst - a.savedTokensEst),
    byModel: [...byModelMap.values()]
      .map((m) => ({
        ...m,
        cny: round(m.cny, 6),
        cachedCny: round(m.cachedCny, 6),
      }))
      .sort((a, b) => b.tokens - a.tokens),
    skipReasons: [...skipReasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count),
    _samples: rawItems.map((x) => ({ tsMs: x.tsMs, savedTokensEst: x.computedSavedTokens ?? 0 })),
  };
}

function computeModuleHighlights(mod, moduleJudges, moduleActions, runtimeStats, preGuardCfg) {
  const okJudges = moduleJudges.filter((p) => p.r.ok !== false && !p.r.cached);
  if (mod === 'pre-guard') {
    const reviews = okJudges.filter((p) => p.r.role === 'dsh-pre-guard-review');
    const antis = okJudges.filter((p) => p.r.role === 'dsh-pre-guard-anti');
    let safeAutoAllowed = 0;
    let riskAskOrBlock = 0;
    for (const p of reviews) {
      const pSafe = noulOf(p.r.answers, 'clearly_safe');
      const pRisk = noulOf(p.r.answers, 'risky_or_out_of_scope');
      if (pSafe !== null && pRisk !== null && pSafe >= preGuardCfg.safeAllowThreshold && pRisk <= preGuardCfg.safeRiskCeiling) {
        safeAutoAllowed += 1;
      }
      if (pRisk !== null && pRisk >= preGuardCfg.riskAskThreshold) riskAskOrBlock += 1;
    }
    let destructiveFlagged = 0;
    let wastefulDenied = 0;
    for (const p of antis) {
      const pDest = noulOf(p.r.answers, 'destructive_risk');
      const pWaste = noulOf(p.r.answers, 'wasteful_antipattern');
      if (pDest !== null && pDest >= preGuardCfg.riskAskThreshold) destructiveFlagged += 1;
      else if (pWaste !== null && pWaste >= preGuardCfg.denyThreshold) wastefulDenied += 1;
    }
    return {
      reviewChecks: reviews.length,
      safeAutoAllowed,
      safeAllowRate: reviews.length > 0 ? round(safeAutoAllowed / reviews.length) : 0,
      riskAskOrBlock,
      antiChecks: antis.length,
      destructiveFlagged,
      wastefulDenied,
      derived: true,
    };
  }
  if (mod === 'turn-gate') {
    const checks = okJudges.filter((p) => p.r.role === 'dsh-turn-gate').length;
    const steers = moduleActions.filter((p) => p.r.role === 'dsh-turn-gate-steer').length;
    const ruleCounts = new Map();
    for (const p of moduleActions) {
      if (p.r.role !== 'dsh-turn-gate-steer') continue;
      const meta = p.r.meta || {};
      if (Array.isArray(meta.rules)) {
        for (const id of meta.rules) ruleCounts.set(String(id), (ruleCounts.get(String(id)) ?? 0) + 1);
      } else {
        const m = String(meta.summary ?? '').match(/steered turn \d+:\s*(.+)$/);
        if (m) {
          for (const part of m[1].split(',')) {
            const id = part.split('=')[0]?.trim();
            if (id) ruleCounts.set(id, (ruleCounts.get(id) ?? 0) + 1);
          }
        }
      }
    }
    return {
      checks,
      steers,
      passes: Math.max(0, checks - steers),
      steerRate: checks > 0 ? round(steers / checks) : 0,
      topRules: [...ruleCounts.entries()]
        .map(([rule, count]) => ({ rule, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 4),
    };
  }
  if (mod === 'parallel-guide') {
    const nonCachedChecks = okJudges.filter((p) => p.r.role === 'dsh-parallel-guide' && !p.r.cached).length;
    const cacheHits = moduleJudges.filter((p) => p.r.role === 'dsh-parallel-guide' && p.r.cached).length;
    const hints = moduleActions.filter((p) => p.r.role === 'dsh-parallel-guide-hint').length;
    const evaluations = nonCachedChecks + cacheHits;
    return {
      checks: nonCachedChecks,
      cacheHits,
      hints,
      evaluations,
      hintRate: evaluations > 0 ? round(hints / evaluations) : 0,
    };
  }
  if (mod === 'semantic-find') {
    let searches = 0;
    let totalScanned = 0;
    let totalReturned = 0;
    for (const p of moduleActions) {
      if (p.r.role !== 'dsh-semantic-find-done') continue;
      searches += 1;
      const meta = p.r.meta || {};
      const m = String(meta.summary ?? '').match(/->\s*(\d+)\s*\/\s*(\d+)\s*files/);
      const scanned = Number.isFinite(meta.scannedFiles) ? meta.scannedFiles : (m ? Number(m[2]) : 0);
      const returned = Number.isFinite(meta.resultCount) ? meta.resultCount : (m ? Number(m[1]) : 0);
      totalScanned += scanned;
      totalReturned += returned;
    }
    return {
      searches,
      totalScanned,
      totalReturned,
      avgScanned: searches > 0 ? round(totalScanned / searches, 1) : 0,
      avgReturned: searches > 0 ? round(totalReturned / searches, 1) : 0,
      fileFilterRate: totalScanned > 0 ? round(1 - totalReturned / totalScanned) : 0,
      stage1Calls: okJudges.filter((p) => p.r.role === 'dsh-semantic-find-s1').length,
      stage2Calls: okJudges.filter((p) => p.r.role === 'dsh-semantic-find-s2').length,
      localFallbacksMemory: runtimeStats?.fallbacks ?? 0,
    };
  }
  if (mod === 'title-drift') {
    const checks = okJudges.filter((p) => p.r.role === 'dsh-title-drift').length;
    const kept = moduleActions.filter((p) => p.r.role === 'dsh-title-drift-keep').length;
    let renames = 0;
    let initialTitles = 0;
    for (const p of moduleActions) {
      if (p.r.role !== 'dsh-title-drift-update') continue;
      const meta = p.r.meta || {};
      const isInit = meta.kind ? meta.kind === 'init' : String(meta.summary ?? '').startsWith('init ');
      if (isInit) initialTitles += 1;
      else renames += 1;
    }
    return {
      checks,
      kept,
      renames,
      initialTitles,
      keepRate: kept + renames > 0 ? round(kept / (kept + renames)) : 0,
    };
  }
  return {};
}

function buildTrends(windowSamples, inWindowEffort, inWindowJudges, rangeStartMs, now, bucketHintMs) {
  const span = Math.max(60_000, now - rangeStartMs);
  const candidates = [
    5 * 60_000, 10 * 60_000, 15 * 60_000, 30 * 60_000,
    3_600_000, 2 * 3_600_000, 3 * 3_600_000, 6 * 3_600_000, 12 * 3_600_000,
    86_400_000, 2 * 86_400_000, 7 * 86_400_000,
  ];
  let bucketMs = bucketHintMs || candidates.find((b) => Math.ceil(span / b) <= 30) || 7 * 86_400_000;
  if (Math.ceil(span / bucketMs) > 40) {
    bucketMs = Math.ceil(span / 30 / 86_400_000) * 86_400_000 || bucketMs;
  }
  const startBucket = Math.floor(rangeStartMs / bucketMs) * bucketMs;
  const endBucket = Math.floor(now / bucketMs) * bucketMs;
  const buckets = [];
  const byStart = new Map();
  for (let t = startBucket, i = 0; t <= endBucket && i < 60; t += bucketMs, i++) {
    const b = {
      ts: t,
      savedTokensEst: 0,
      trims: 0,
      judgeCalls: 0,
      effort: Object.fromEntries(EFFORT_ORDER.map((l) => [l, 0])),
    };
    buckets.push(b);
    byStart.set(t, b);
  }
  const bucketOf = (tsMs) => {
    const key = Math.floor(tsMs / bucketMs) * bucketMs;
    return byStart.get(key) || null;
  };
  for (const s of windowSamples) {
    const b = bucketOf(s.tsMs);
    if (!b) continue;
    b.savedTokensEst += s.savedTokensEst || 0;
    b.trims += 1;
  }
  for (const p of inWindowJudges) {
    if (p.r.cached || p.r.ok === false) continue;
    const b = bucketOf(p.tsMs);
    if (b) b.judgeCalls += 1;
  }
  for (const item of inWindowEffort) {
    const b = bucketOf(item.tsMs);
    if (!b) continue;
    b.effort[item.to] = (b.effort[item.to] ?? 0) + 1;
  }
  return { bucketMs, buckets };
}

function buildRecentItem(p) {
  const { r, tsMs } = p;
  const role = r.role;
  const meta = r.meta && typeof r.meta === 'object' ? r.meta : {};
  const summary = String(meta.summary ?? '');
  if (role === 'dsh-auto-effort-routed') {
    const to = meta.to ?? (summary.match(/→([a-z]+)/)?.[1] ?? '?');
    const from = meta.from ?? 'auto';
    return {
      ts: new Date(tsMs).toISOString(),
      tsMs,
      module: 'auto-effort',
      title: `${from} → ${to}`,
      detail: summary.replace(/^.*?→[a-z]+\s*/, '') || (meta.model ? `${meta.model}` : ''),
      ok: r.ok !== false,
      level: to,
    };
  }
  if (role === 'dsh-spotlight-applied') {
    const p2 = parseSpotlightSummary(summary);
    const rate = Number.isFinite(meta.tokenSavingsRatio)
      ? `${Math.round(meta.tokenSavingsRatio * 100)}%`
      : (p2 ? `${Math.round(p2.ratioPct * 100)}%` : '');
    return {
      ts: new Date(tsMs).toISOString(),
      tsMs,
      module: 'spotlight',
      title: `裁剪 ${meta.toolName ?? p2?.toolName ?? ''} ${rate ? `(-${rate})` : ''}`.trim(),
      detail: Number.isFinite(meta.savedTokensEst)
        ? `省 ~${meta.savedTokensEst.toLocaleString('en-US')} tok · ${meta.originalChars}→${meta.trimmedChars} 字符`
        : summary,
      ok: true,
      savedTokensEst: meta.savedTokensEst ?? null,
    };
  }
  if (role === 'dsh-spotlight-skipped') {
    return { ts: new Date(tsMs).toISOString(), tsMs, module: 'spotlight', title: '裁剪跳过', detail: summary, ok: true };
  }
  const titles = {
    'dsh-semantic-find-done': '语义搜索筛选',
    'dsh-turn-gate-steer': '门禁纠偏',
    'dsh-parallel-guide-hint': '并行建议',
    'dsh-title-drift-update': '标题更新',
    'dsh-title-drift-keep': '标题保持',
  };
  if (titles[role]) {
    return {
      ts: new Date(tsMs).toISOString(),
      tsMs,
      module: r.module || moduleFromRole(role) || 'core',
      title: titles[role],
      detail: summary,
      ok: r.ok !== false,
    };
  }
  return null;
}

export function aggregateDashboard(records, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const windowKey = normalizeWindow(options.window);
  const windowMs = WINDOW_MS[windowKey];
  const sinceMs = windowMs == null ? -Infinity : now - windowMs;

  const allParsed = [];
  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const item of records) {
    const r = item && typeof item === 'object' && 'r' in item ? item.r : item;
    if (!r || typeof r !== 'object') continue;
    const tsMs = item && typeof item === 'object' && 'tsMs' in item
      ? item.tsMs
      : (typeof r.ts === 'string' ? Date.parse(r.ts) : NaN);
    if (!Number.isFinite(tsMs)) continue;
    allParsed.push({ r, tsMs });
    if (tsMs < minTs) minTs = tsMs;
    if (tsMs > maxTs) maxTs = tsMs;
  }
  allParsed.sort((a, b) => a.tsMs - b.tsMs);

  const inWindow = allParsed.filter((p) => p.tsMs >= sinceMs);
  let excludedNonSuite = 0;
  const judgeAll = [];
  const actionAll = [];
  for (const p of inWindow) {
    const r = p.r;
    const mod = MODULE_NAMES.includes(r.module) ? r.module : moduleFromRole(r.role);
    if (!mod) {
      excludedNonSuite += 1;
      continue;
    }
    p.mod = mod;
    if (classifyKind(r) === 'judge') judgeAll.push(p);
    else actionAll.push(p);
  }

  // Global judge stats (suite modules only, cached calls separated).
  const nonCachedJudges = judgeAll.filter((p) => !p.r.cached);
  const cachedJudges = judgeAll.filter((p) => p.r.cached);
  const judgeCalls = nonCachedJudges.length;
  const cacheHits = cachedJudges.length;
  const judgeErrors = nonCachedJudges.filter((p) => p.r.ok === false).length;
  const judgeFallbacks = nonCachedJudges.filter((p) => Boolean(p.r.fallbackFrom)).length;
  const backendCounts = new Map();
  for (const p of nonCachedJudges) {
    const b = p.r.backend;
    if (typeof b === 'string' && b) backendCounts.set(b, (backendCounts.get(b) ?? 0) + 1);
  }
  const judgeLat = summarizeLatencies(nonCachedJudges.filter((p) => p.r.ok !== false).map((p) => p.r.latencyMs));

  const perModuleJudges = Object.fromEntries(MODULE_NAMES.map((m) => [m, []]));
  const perModuleActions = Object.fromEntries(MODULE_NAMES.map((m) => [m, []]));
  for (const p of judgeAll) perModuleJudges[p.mod].push(p);
  for (const p of actionAll) perModuleActions[p.mod].push(p);

  const runtime = options.runtime ?? null;
  const preGuardCfg = { ...DEFAULT_PRE_GUARD_THRESHOLDS, ...(options.preGuardThresholds || {}) };

  const effort = computeEffortStats(actionAll, judgeAll, options);
  const spotlightRaw = computeSpotlightStats(actionAll, allParsed, options);

  // Attach per-spotlight timestamps for trend charting.
  const spotlightSamples = [];
  {
    let idx = 0;
    const applied = actionAll.filter((p) => p.r.role === 'dsh-spotlight-applied');
    for (const p of applied) {
      const sample = spotlightRaw._samples[idx++];
      spotlightSamples.push({ tsMs: p.tsMs, savedTokensEst: sample ? sample.savedTokensEst : 0 });
    }
  }
  delete spotlightRaw._samples;

  const modules = {};
  for (const mod of MODULE_NAMES) {
    const mj = perModuleJudges[mod];
    const mnc = mj.filter((p) => !p.r.cached);
    const mch = mj.filter((p) => p.r.cached).length;
    const merr = mnc.filter((p) => p.r.ok === false).length;
    const mfb = mnc.filter((p) => Boolean(p.r.fallbackFrom)).length;
    const lat = summarizeLatencies(mnc.filter((p) => p.r.ok !== false).map((p) => p.r.latencyMs));
    modules[mod] = {
      enabled: runtime?.enabled?.[mod] !== false,
      judgeCalls: mnc.length,
      cacheHits: mch,
      errors: merr,
      fallbacks: mfb,
      actions: perModuleActions[mod].length,
      ...lat,
      memory: runtime?.stats?.[mod] ? { ...runtime.stats[mod] } : null,
      highlights: computeModuleHighlights(mod, mj, perModuleActions[mod], runtime?.stats?.[mod], preGuardCfg),
    };
  }

  const scopedEffortItems = (() => {
    const scope = effort.scope;
    const out = [];
    for (const p of perModuleActions['auto-effort']) {
      if (p.r.role !== 'dsh-auto-effort-routed') continue;
      const meta = p.r.meta || {};
      const summary = String(meta.summary ?? '');
      const from = meta.from != null ? String(meta.from) : (summary.startsWith('auto→') ? 'auto' : null);
      const to = meta.to ? String(meta.to) : (summary.match(/→([a-z]+)/)?.[1] ?? '');
      if (!to || to === 'auto') continue;
      if (scope === 'auto' && from !== 'auto') continue;
      out.push({ tsMs: p.tsMs, to });
    }
    return out;
  })();

  const rangeStartMs = windowMs == null
    ? (inWindow.length > 0 ? inWindow[0].tsMs : now - 3_600_000)
    : sinceMs;
  const trends = buildTrends(spotlightSamples, scopedEffortItems, nonCachedJudges, rangeStartMs, now);

  const recent = [];
  for (let i = actionAll.length - 1; i >= 0 && recent.length < 30; i--) {
    const r = actionAll[i].r;
    if (r.role === 'dsh-auto-effort-fallback') continue; // represented by its paired routed record
    if (effort.scope === 'auto' && r.role === 'dsh-auto-effort-routed') {
      const from = r.meta?.from ?? (String(r.meta?.summary ?? '').startsWith('auto→') ? 'auto' : null);
      if (from !== 'auto') continue;
    }
    const item = buildRecentItem(actionAll[i]);
    if (item) recent.push(item);
  }

  const topLevelEntry = effort.levels.filter((l) => l.count > 0).sort((a, b) => b.count - a.count)[0] || null;
  const totalBackendCount = [...backendCounts.values()].reduce((a, b) => a + b, 0);

  return {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    now,
    window: windowKey,
    windowMs,
    range: {
      since: Number.isFinite(sinceMs) ? new Date(sinceMs).toISOString() : null,
      until: new Date(now).toISOString(),
    },
    summary: {
      savedTokensEst: spotlightRaw.savedTokensEst,
      savedCny: spotlightRaw.savedCny,
      savedCnyCached: spotlightRaw.savedCnyCached,
      pricedTokens: spotlightRaw.pricedTokens,
      unpricedTokens: spotlightRaw.unpricedTokens,
      tokenSavingsRate: spotlightRaw.tokenSavingsRate,
      spotlightApplied: spotlightRaw.appliedCount,
      autoRoutedTotal: effort.total,
      topEffortLevel: topLevelEntry ? topLevelEntry.level : null,
      topEffortShare: topLevelEntry ? topLevelEntry.share : 0,
      relativeThinkingDeltaPct: effort.relativeThinkingDeltaPct,
      baseline: effort.baseline,
      judgeCalls,
      cacheHitRate: judgeCalls + cacheHits > 0 ? round(cacheHits / (judgeCalls + cacheHits)) : 0,
      p50LatencyMs: judgeLat.p50LatencyMs,
      p95LatencyMs: judgeLat.p95LatencyMs,
      fallbackRate: judgeCalls > 0 ? round(judgeFallbacks / judgeCalls) : 0,
      errorRate: judgeCalls > 0 ? round(judgeErrors / judgeCalls) : 0,
    },
    effort,
    spotlight: spotlightRaw,
    judge: {
      calls: judgeCalls,
      cacheHits,
      cacheHitRate: judgeCalls + cacheHits > 0 ? round(cacheHits / (judgeCalls + cacheHits)) : 0,
      errors: judgeErrors,
      errorRate: judgeCalls > 0 ? round(judgeErrors / judgeCalls) : 0,
      fallbacks: judgeFallbacks,
      fallbackRate: judgeCalls > 0 ? round(judgeFallbacks / judgeCalls) : 0,
      ...judgeLat,
      backends: [...backendCounts.entries()]
        .map(([backend, count]) => ({ backend, count, share: totalBackendCount > 0 ? round(count / totalBackendCount) : 0 }))
        .sort((a, b) => b.count - a.count),
    },
    modules,
    trends,
    recent,
    runtime: {
      enabled: { ...(runtime?.enabled || {}) },
      stats: runtime?.stats ? JSON.parse(JSON.stringify(runtime.stats)) : {},
      cacheSize: runtime?.cacheSize ?? 0,
    },
    relay: options.relay ?? null,
    core: {
      relayUrl: options.coreConfig?.relayUrl ?? null,
      auditLogPath: options.coreConfig?.auditLogPath ?? null,
    },
    audit: {
      path: options.auditMeta?.path ?? options.coreConfig?.auditLogPath ?? null,
      sizeBytes: options.auditMeta?.sizeBytes ?? 0,
      loadedRecords: Array.isArray(records) ? records.length : 0,
      inWindowRecords: inWindow.length,
      excludedNonSuite,
      parseErrors: options.auditMeta?.parseErrors ?? 0,
      truncated: options.auditMeta?.truncated ?? false,
      earliestTs: Number.isFinite(minTs) ? new Date(minTs).toISOString() : null,
      latestTs: Number.isFinite(maxTs) ? new Date(maxTs).toISOString() : null,
    },
  };
}

export function formatStatsSummaryText(snap) {
  const lines = [];
  const s = snap.summary;
  const pricedModels = (snap.spotlight?.byModel ?? [])
    .filter((m) => m.priced)
    .map((m) => `${m.key}=¥${m.inputCnyPerMillion}/1M`)
    .join(', ');
  const unpricedNote = s.unpricedTokens > 0
    ? ` · 未定价 ${s.unpricedTokens.toLocaleString('en-US')} tok`
    : '';
  const moneyText = s.pricedTokens > 0 ? formatCnyText(s.savedCny) : '未定价';
  lines.push(
    `JEV Stats [window=${snap.window}] | Spotlight saved ~${s.savedTokensEst.toLocaleString('en-US')} tok ≈ ${moneyText}${unpricedNote} (${Math.round(s.tokenSavingsRate * 100)}%, ${pricedModels || '无已定价模型'}) across ${s.spotlightApplied} trims`,
  );
  lines.push(
    `Auto effort: ${snap.effort.total} decisions / ${snap.effort.callTotal} routed calls (light=${Math.round(snap.effort.lightShare * 100)}% high=${Math.round((snap.effort.highShare || 0) * 100)}% heavy=${Math.round(snap.effort.heavyShare * 100)}% fallback=${snap.effort.fallbackCount}) | vs fixed ${snap.effort.baseline}: ${Math.round(snap.effort.relativeThinkingDeltaPct * 100)}% weight delta`,
  );
  const dist = snap.effort.levels.filter((l) => l.count > 0).map((l) => `${l.level}=${l.count} (${Math.round(l.share * 100)}%)`);
  lines.push(`Effort distribution: ${dist.length ? dist.join(', ') : '(none in window)'}`);
  lines.push(
    `Judge: calls=${snap.judge.calls} cacheHits=${snap.judge.cacheHits} p50=${snap.judge.p50LatencyMs}ms p95=${snap.judge.p95LatencyMs}ms fallback=${Math.round(snap.judge.fallbackRate * 100)}% err=${Math.round(snap.judge.errorRate * 100)}%`,
  );
  lines.push(`Dashboard URL: ${snap.dashboardUrl ?? '/jev-suite'} (audit rows in window=${snap.audit.inWindowRecords})`);
  return lines.join('\n');
}

export { estimateTextTokens };