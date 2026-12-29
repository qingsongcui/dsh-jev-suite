import { createHash } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  DEFAULT_SETTINGS_PATH,
  createDefaultSettings,
  loadSettingsSync,
  publicSettingsView,
  sanitizeJudge,
  sanitizeSettings,
  saveSettingsAtomic,
} from './settings.js';
import {
  JudgeCooldownTracker,
  invokeJudgeBackend,
  testJudgeConnection,
} from './judge-router.js';

export const MODULE_NAMES = [
  'spotlight',
  'pre-guard',
  'turn-gate',
  'parallel-guide',
  'semantic-find',
  'title-drift',
  'auto-effort',
  'retry-guard',
  'resume-guard',
  'compaction-guard',
];

const DEFAULT_CONFIG = {
  relayUrl: 'http://127.0.0.1:3777',
  auditLogPath: join(homedir(), '.dsh', 'jev', 'decisions.jsonl'),
  settingsPath: DEFAULT_SETTINGS_PATH,
  defaultTimeoutMs: 8000,
  source: 'dsh',
  cacheMaxEntries: 256,
  cacheDefaultTtlMs: 60_000,
  ringBufferSize: 100,
};

const state = {
  config: { ...DEFAULT_CONFIG },
  enabled: Object.fromEntries(MODULE_NAMES.map((m) => [m, true])),
  stats: freshModuleStats(),
  ring: [],
  cache: new Map(), // key -> { expiresAt, value }
  auditDirReady: null,
  settings: null,
  settingsLoadedFrom: null,
};

const cooldowns = new JudgeCooldownTracker();

const coreEventListeners = new Set();
let dashboardSnapshotProvider = null;

function ensureSettingsLoaded() {
  const sp = state.config.settingsPath;
  if (state.settings && state.settingsLoadedFrom === sp) {
    return state.settings;
  }
  const loaded = sp ? loadSettingsSync(sp, state.config.relayUrl) : null;
  state.settings = loaded || createDefaultSettings(state.config.relayUrl);
  state.settingsLoadedFrom = sp;
  if (loaded?.modules && typeof loaded.modules === 'object') {
    for (const [k, v] of Object.entries(loaded.modules)) {
      if (MODULE_NAMES.includes(k) && typeof v === 'boolean') {
        state.enabled[k] = v;
      }
    }
  }
  return state.settings;
}

export function getUserSettings() {
  return ensureSettingsLoaded();
}

export function getPublicUserSettings() {
  const s = ensureSettingsLoaded();
  return {
    ...publicSettingsView(s),
    settingsPath: state.config.settingsPath || '',
    judges: publicSettingsView(s).judges.map((j) => ({
      ...j,
      cooldownRemainingSec: cooldowns.remainingSeconds(j.id),
    })),
  };
}

export async function updateUserSettings(patch = {}, { persist = true } = {}) {
  const prev = ensureSettingsLoaded();
  const next = sanitizeSettings(patch, prev, state.config.relayUrl);
  state.settings = next;
  state.settingsLoadedFrom = state.config.settingsPath;
  if (next.modules && typeof next.modules === 'object') {
    for (const [k, v] of Object.entries(next.modules)) {
      if (MODULE_NAMES.includes(k) && typeof v === 'boolean') {
        state.enabled[k] = v;
      }
    }
  }
  // If the first systemone judge changed baseUrl, keep relayUrl aligned.
  const firstRelay = next.judges.find((j) => j.type === 'systemone' && j.enabled);
  if (firstRelay?.baseUrl) {
    state.config.relayUrl = firstRelay.baseUrl;
  }
  cooldowns.clear();
  if (persist && state.config.settingsPath) {
    await saveSettingsAtomic(state.config.settingsPath, next);
  }
  emitCoreEvent('settings', getPublicUserSettings());
  return getPublicUserSettings();
}

export function getActiveJudges() {
  const s = ensureSettingsLoaded();
  const configured = Array.isArray(s.judges) ? s.judges.filter((j) => j && j.enabled !== false) : [];
  if (configured.length > 0) return configured;
  // Fallback to relayUrl when settings has no explicit judges (or in unit tests).
  if (state.config.relayUrl) {
    return [{
      id: 'default-relay',
      name: 'SystemOne Relay',
      type: 'systemone',
      enabled: true,
      baseUrl: state.config.relayUrl,
      model: '',
      apiKey: '',
      timeoutMs: state.config.defaultTimeoutMs,
    }];
  }
  return [];
}

export async function testConfiguredJudge(rawJudge) {
  const s = ensureSettingsLoaded();
  const existingById = new Map((s.judges || []).map((j) => [j.id, j]));
  let judge = null;
  if (typeof rawJudge === 'string') {
    judge = existingById.get(rawJudge) || null;
  } else if (rawJudge && typeof rawJudge === 'object') {
    judge = sanitizeJudge(rawJudge, 0, existingById);
  }
  if (!judge) {
    return { ok: false, error: 'Invalid judge configuration (check baseUrl / type)', latencyMs: 0 };
  }
  return testJudgeConnection(judge, { timeoutMs: judge.timeoutMs || state.config.defaultTimeoutMs });
}

export function setDashboardSnapshotProvider(fn) {
  dashboardSnapshotProvider = typeof fn === 'function' ? fn : null;
}

export async function getDashboardSnapshot(options = {}) {
  if (!dashboardSnapshotProvider) return null;
  return dashboardSnapshotProvider(options);
}

function freshModuleStats() {
  return Object.fromEntries(
    MODULE_NAMES.map((m) => [m, { calls: 0, actions: 0, errors: 0, fallbacks: 0, skipped: 0, cacheHits: 0 }]),
  );
}

function emitCoreEvent(type, detail) {
  for (const fn of coreEventListeners) {
    try {
      fn(type, detail);
    } catch {
      // Listeners (e.g. dashboard SSE) must never disrupt agent execution.
    }
  }
}

export function onCoreEvent(listener) {
  if (typeof listener !== 'function') return () => {};
  coreEventListeners.add(listener);
  return () => coreEventListeners.delete(listener);
}

export function configureCore(overrides = {}) {
  state.config = {
    ...state.config,
    ...Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined)),
  };
  if (typeof state.config.relayUrl === 'string') {
    state.config.relayUrl = state.config.relayUrl.replace(/\/+$/, '');
  }
  if (overrides.auditLogPath !== undefined) {
    state.auditDirReady = null;
  }
  if (overrides.settingsPath !== undefined) {
    state.settings = null;
    state.settingsLoadedFrom = null;
  } else if (overrides.relayUrl !== undefined && !state.config.settingsPath) {
    // In tests (settingsPath=''), keep default in-memory judge aligned with relayUrl.
    state.settings = createDefaultSettings(state.config.relayUrl);
    state.settingsLoadedFrom = '';
  }
  return getCoreConfig();
}

export function getCoreConfig() {
  return { ...state.config };
}

export function resetCoreForTests() {
  state.config = { ...DEFAULT_CONFIG, settingsPath: '' };
  state.enabled = Object.fromEntries(MODULE_NAMES.map((m) => [m, true]));
  state.stats = freshModuleStats();
  state.ring = [];
  state.cache.clear();
  state.auditDirReady = null;
  state.settings = null;
  state.settingsLoadedFrom = null;
  cooldowns.clear();
  dashboardSnapshotProvider = null;
  coreEventListeners.clear();
}

export function setModuleEnabled(moduleName, enabled, { persist = false } = {}) {
  if (!MODULE_NAMES.includes(moduleName)) {
    throw new Error(`Unknown Jev module "${moduleName}". Valid: ${MODULE_NAMES.join(', ')}`);
  }
  state.enabled[moduleName] = Boolean(enabled);
  if (persist) {
    const s = ensureSettingsLoaded();
    s.modules = { ...(s.modules || {}), [moduleName]: state.enabled[moduleName] };
    if (state.config.settingsPath) {
      void saveSettingsAtomic(state.config.settingsPath, s).catch(() => {});
    }
  }
  emitCoreEvent('toggle', { module: moduleName, enabled: state.enabled[moduleName] });
  return state.enabled[moduleName];
}

export function isModuleEnabled(moduleName, configEnabled = true) {
  if (configEnabled === false) return false;
  if (!(moduleName in state.enabled)) return true;
  return state.enabled[moduleName] !== false;
}

export function bumpStat(moduleName, field, delta = 1) {
  if (!state.stats[moduleName]) {
    state.stats[moduleName] = { calls: 0, actions: 0, errors: 0, fallbacks: 0, skipped: 0, cacheHits: 0 };
  }
  state.stats[moduleName][field] = (state.stats[moduleName][field] ?? 0) + delta;
}

export function getStatsSnapshot() {
  return {
    enabled: { ...state.enabled },
    stats: Object.fromEntries(
      Object.entries(state.stats).map(([k, v]) => [k, { ...v }]),
    ),
    recentCount: state.ring.length,
    cacheSize: state.cache.size,
  };
}

export function getRecentDecisions(limit = 10) {
  const n = Math.max(1, Math.min(30, Number.isFinite(limit) ? Math.floor(limit) : 10));
  return state.ring.slice(-n).reverse();
}

export function recordDecision(entry) {
  const record = {
    ts: new Date().toISOString(),
    ...entry,
  };
  state.ring.push(record);
  if (state.ring.length > state.config.ringBufferSize) {
    state.ring.splice(0, state.ring.length - state.config.ringBufferSize);
  }
  void appendAuditRecord(record);
  emitCoreEvent('record', record);
  return record;
}

async function appendAuditRecord(record) {
  const logPath = state.config.auditLogPath;
  if (!logPath) return;
  try {
    if (!state.auditDirReady) {
      state.auditDirReady = mkdir(dirname(logPath), { recursive: true });
    }
    await state.auditDirReady;
    await appendFile(logPath, `${JSON.stringify(record)}\n`, 'utf8');
  } catch {
    // Audit logging must never disrupt agent execution.
  }
}

function cacheKeyOf(role, inputState, questions) {
  const hash = createHash('sha256');
  hash.update(role);
  hash.update('\0');
  hash.update(typeof inputState === 'string' ? inputState : JSON.stringify(inputState));
  hash.update('\0');
  hash.update(JSON.stringify(questions));
  return hash.digest('hex');
}

function cacheGet(key) {
  const hit = state.cache.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    state.cache.delete(key);
    return undefined;
  }
  // Refresh LRU order.
  state.cache.delete(key);
  state.cache.set(key, hit);
  return hit.value;
}

function cacheSet(key, value, ttlMs) {
  if (!(ttlMs > 0)) return;
  const max = state.config.cacheMaxEntries;
  while (state.cache.size >= max) {
    const oldest = state.cache.keys().next().value;
    if (oldest === undefined) break;
    state.cache.delete(oldest);
  }
  state.cache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

export function probYes(answers, qid) {
  if (!answers || typeof answers !== 'object') return null;
  const a = answers[qid];
  if (a === undefined || a === null) return null;
  if (typeof a === 'number' && Number.isFinite(a)) return clamp01(a);
  if (typeof a === 'boolean') return a ? 1 : 0;
  if (typeof a === 'object') {
    if (typeof a.noul === 'number' && Number.isFinite(a.noul)) return clamp01(a.noul);
    if (typeof a.true === 'number' && Number.isFinite(a.true)) return clamp01(a.true);
    if (typeof a.yes === 'number' && Number.isFinite(a.yes)) return clamp01(a.yes);
    if (typeof a.probability === 'number' && Number.isFinite(a.probability)) {
      if (a.answer === false || a.answer === 'false' || a.answer === 'no') {
        return clamp01(1 - a.probability);
      }
      return clamp01(a.probability);
    }
    if (a.probabilities && typeof a.probabilities === 'object') {
      const t = a.probabilities.true ?? a.probabilities.yes;
      if (typeof t === 'number' && Number.isFinite(t)) return clamp01(t);
    }
  }
  return null;
}

export function clamp01(x) {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

function moduleFromRole(role) {
  const s = String(role ?? '');
  for (const name of MODULE_NAMES) {
    if (s.includes(name)) return name;
  }
  return s || 'core';
}

function combineSignals(callerSignal, timeoutMs) {
  const timeoutSignal = AbortSignal.timeout(Math.max(100, timeoutMs));
  if (!callerSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([callerSignal, timeoutSignal]);
  }
  const ac = new AbortController();
  const onAbort = (src) => ac.abort(src.reason);
  if (callerSignal.aborted) {
    ac.abort(callerSignal.reason);
    return ac.signal;
  }
  callerSignal.addEventListener('abort', () => onAbort(callerSignal), { once: true });
  timeoutSignal.addEventListener('abort', () => onAbort(timeoutSignal), { once: true });
  return ac.signal;
}

export async function decide({
  state: inputState,
  questions,
  role = 'dsh-judge',
  timeoutMs,
  signal,
  cacheTtlMs = 0,
  meta,
}) {
  const mod = moduleFromRole(role);
  const effectiveTimeout = timeoutMs ?? state.config.defaultTimeoutMs;
  const key = cacheTtlMs > 0 ? cacheKeyOf(role, inputState, questions) : null;
  if (key) {
    const cached = cacheGet(key);
    if (cached) {
      bumpStat(mod, 'cacheHits', 1);
      recordDecision({
        module: mod,
        role,
        ok: true,
        recordType: 'judge',
        cached: true,
        backend: cached.backend ?? null,
        latencyMs: 0,
        meta,
      });
      return { ...cached, cached: true };
    }
  }

  bumpStat(mod, 'calls', 1);
  const started = performance.now();
  const activeJudges = getActiveJudges();
  if (activeJudges.length === 0) {
    const error = 'No enabled judge backends configured';
    bumpStat(mod, 'errors', 1);
    recordDecision({
      module: mod,
      role,
      ok: false,
      recordType: 'judge',
      cached: false,
      error,
      latencyMs: 0,
      meta,
    });
    return { ok: false, error, answers: null, backend: null, latencyMs: 0 };
  }

  // Order candidates: non-cooling judges first, then cooling judges as last resort.
  const now = Date.now();
  const readyJudges = activeJudges.filter((j) => !cooldowns.isCooling(j.id, now));
  const candidates = readyJudges.length > 0 ? readyJudges : [activeJudges[0]];

  let lastError = 'All judge backends failed';
  let firstFailedLabel = null;

  for (let i = 0; i < candidates.length; i++) {
    const judge = candidates[i];
    if (signal?.aborted) {
      lastError = 'aborted';
      break;
    }
    const perJudgeTimeout = Math.min(effectiveTimeout, judge.timeoutMs || effectiveTimeout);
    try {
      const combinedSignal = combineSignals(signal, perJudgeTimeout);
      const res = await invokeJudgeBackend({
        judge,
        inputState,
        questions,
        role,
        source: state.config.source || 'dsh',
        signal: combinedSignal,
      });

      if (res.ok) {
        cooldowns.noteSuccess(judge.id);
        const latencyMs = Math.round(res.latencyMs ?? (performance.now() - started));
        const backend = res.backend ?? judge.model ?? judge.name ?? judge.id;
        const fallbackFrom = res.fallbackFrom ?? firstFailedLabel ?? null;
        const fallbackReason = res.fallbackReason ?? (firstFailedLabel ? lastError : null);
        if (fallbackFrom) bumpStat(mod, 'fallbacks', 1);

        const result = {
          ok: true,
          answers: res.answers ?? {},
          backend,
          fallbackFrom,
          fallbackReason,
          latencyMs,
          usage: res.usage ?? null,
          cached: false,
        };

        if (key) {
          cacheSet(key, result, cacheTtlMs);
        }

        recordDecision({
          module: mod,
          role,
          ok: true,
          recordType: 'judge',
          cached: false,
          backend,
          fallbackFrom,
          latencyMs,
          questions: Object.keys(questions || {}),
          answers: result.answers,
          meta,
        });
        return result;
      }

      lastError = res.error || 'Judge backend failed';
      if (!firstFailedLabel) firstFailedLabel = judge.model || judge.name || judge.id;
      if (candidates.length > 1 && (res.status === 429 || (res.status >= 500 && res.status < 600))) {
        cooldowns.noteFailure(judge.id, res.retryAfterMs);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (!firstFailedLabel) firstFailedLabel = judge.model || judge.name || judge.id;
      if (candidates.length > 1) {
        cooldowns.noteFailure(judge.id);
      }
    }
  }

  bumpStat(mod, 'errors', 1);
  const latencyMs = Math.round(performance.now() - started);
  recordDecision({
    module: mod,
    role,
    ok: false,
    recordType: 'judge',
    cached: false,
    error: lastError,
    latencyMs,
    meta,
  });
  return { ok: false, error: lastError, answers: null, backend: null, latencyMs };
}

export async function checkHealth(timeoutMs = 2000) {
  const judges = getActiveJudges();
  const primary = judges[0];
  const secondary = judges[1];
  const judgeSummary = judges.map((j) => ({
    id: j.id,
    name: j.name,
    type: j.type,
    model: j.model || '',
    baseUrl: j.baseUrl,
    cooldownRemainingSec: cooldowns.remainingSeconds(j.id),
  }));

  if (!primary) {
    return { ok: false, error: 'No enabled judge backends configured', data: { mode: 'none', judges: [] } };
  }

  if (primary.type === 'openai') {
    const cd = cooldowns.remainingSeconds(primary.id);
    return {
      ok: true,
      data: {
        status: 'ok',
        mode: 'direct',
        model: primary.model || primary.name,
        fallback_model: secondary ? (secondary.model || secondary.name) : null,
        gemini_cooldown_remaining_s: cd,
        judges: judgeSummary,
      },
    };
  }

  const healthBase = primary.baseUrl || state.config.relayUrl;
  try {
    const resp = await fetch(`${String(healthBase).replace(/\/+$/, '')}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) {
      return { ok: false, error: `HTTP ${resp.status}`, data: { mode: 'systemone', judges: judgeSummary } };
    }
    const data = await resp.json();
    return { ok: true, data: { ...data, mode: 'systemone', judges: judgeSummary } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      data: { mode: 'systemone', judges: judgeSummary },
    };
  }
}
