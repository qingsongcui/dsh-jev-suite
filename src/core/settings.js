import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

export const DEFAULT_SETTINGS_PATH = join(homedir(), '.dsh', 'jev', 'settings.json');
export const SUPPORTED_LANGUAGES = ['zh', 'en'];
export const SUPPORTED_CURRENCIES = ['CNY', 'USD'];
export const SUPPORTED_JUDGE_TYPES = ['systemone', 'openai'];

export function createDefaultSettings(fallbackRelayUrl = 'http://127.0.0.1:3777') {
  return {
    version: 1,
    language: 'zh',
    currency: 'CNY',
    usdToCny: 7.2,
    judges: [
      {
        id: 'local-relay',
        name: 'Local SystemOne Relay',
        type: 'systemone',
        enabled: true,
        baseUrl: String(fallbackRelayUrl || 'http://127.0.0.1:3777').replace(/\/+$/, ''),
        model: '',
        apiKey: '',
        timeoutMs: 8000,
      },
    ],
    modelPricing: {},
    modules: {},
  };
}

function finiteNonNegative(v) {
  if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function maskSecret(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (s.startsWith('env:')) return s;
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

export function isMaskedSecret(value) {
  const s = String(value ?? '').trim();
  return s === '****' || /^.{1,8}\*{4}.{1,8}$/.test(s);
}

export function resolveSecret(value, env = process.env) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (s.startsWith('env:')) {
    const varName = s.slice(4).trim();
    return varName ? String(env?.[varName] ?? '').trim() : '';
  }
  return s;
}

export function sanitizeJudge(raw, idx = 0, existingById = new Map()) {
  if (!raw || typeof raw !== 'object') return null;
  const type = SUPPORTED_JUDGE_TYPES.includes(raw.type) ? raw.type : 'openai';
  const idRaw = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `judge-${idx + 1}`;
  const id = idRaw.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 48) || `judge-${idx + 1}`;
  const baseUrl = String(raw.baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) return null;
  const model = String(raw.model ?? '').trim();
  const name = String(raw.name ?? '').trim() || (model ? `${type}:${model}` : baseUrl);
  const timeoutRaw = Number(raw.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 500
    ? Math.min(60_000, Math.round(timeoutRaw))
    : 8000;

  let apiKey = '';
  const prev = existingById.get(id);
  if (raw.clearApiKey === true) {
    apiKey = '';
  } else if (typeof raw.apiKey === 'string') {
    const trimmed = raw.apiKey.trim();
    if (!trimmed) {
      apiKey = prev?.apiKey && raw.keepApiKey !== false ? prev.apiKey : '';
    } else if (isMaskedSecret(trimmed) && prev?.apiKey) {
      apiKey = prev.apiKey;
    } else {
      apiKey = trimmed;
    }
  } else if (prev?.apiKey) {
    apiKey = prev.apiKey;
  }

  return {
    id,
    name,
    type,
    enabled: raw.enabled !== false,
    baseUrl,
    model,
    apiKey,
    timeoutMs,
  };
}

export function sanitizePricingMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k ?? '').trim().toLowerCase();
    if (!key || !v || typeof v !== 'object') continue;
    const input = finiteNonNegative(v.input);
    if (input === null) continue;
    const cachedInput = finiteNonNegative(v.cachedInput);
    const output = finiteNonNegative(v.output);
    const cacheWrite = finiteNonNegative(v.cacheWrite);
    const currency = SUPPORTED_CURRENCIES.includes(String(v.currency ?? '').toUpperCase())
      ? String(v.currency).toUpperCase()
      : 'CNY';
    const entry = { input, currency };
    if (cachedInput !== null) entry.cachedInput = cachedInput;
    if (output !== null) entry.output = output;
    if (cacheWrite !== null) entry.cacheWrite = cacheWrite;
    out[key] = entry;
  }
  return out;
}

export function sanitizeSettings(raw, prevSettings = null, fallbackRelayUrl = 'http://127.0.0.1:3777') {
  const base = prevSettings || createDefaultSettings(fallbackRelayUrl);
  const src = raw && typeof raw === 'object' ? raw : {};

  const language = SUPPORTED_LANGUAGES.includes(src.language)
    ? src.language
    : (SUPPORTED_LANGUAGES.includes(base.language) ? base.language : 'zh');
  const currency = SUPPORTED_CURRENCIES.includes(String(src.currency ?? '').toUpperCase())
    ? String(src.currency).toUpperCase()
    : (SUPPORTED_CURRENCIES.includes(base.currency) ? base.currency : 'CNY');

  const fxRaw = Number(src.usdToCny);
  const usdToCny = Number.isFinite(fxRaw) && fxRaw > 0 && fxRaw < 1000
    ? Math.round(fxRaw * 10000) / 10000
    : (Number.isFinite(base.usdToCny) && base.usdToCny > 0 ? base.usdToCny : 7.2);

  const existingById = new Map((base.judges || []).map((j) => [j.id, j]));
  let judges = base.judges ? base.judges.map((j) => ({ ...j })) : [];
  if (Array.isArray(src.judges)) {
    const seen = new Set();
    const cleaned = [];
    for (let i = 0; i < src.judges.length; i++) {
      const item = sanitizeJudge(src.judges[i], i, existingById);
      if (!item) continue;
      let id = item.id;
      let suffix = 2;
      while (seen.has(id)) {
        id = `${item.id}-${suffix++}`;
      }
      seen.add(id);
      cleaned.push({ ...item, id });
    }
    judges = cleaned;
  }

  const modelPricing = src.modelPricing !== undefined
    ? sanitizePricingMap(src.modelPricing)
    : sanitizePricingMap(base.modelPricing);

  const modules = {};
  const mergedModules = { ...(base.modules || {}), ...(src.modules && typeof src.modules === 'object' ? src.modules : {}) };
  for (const [k, v] of Object.entries(mergedModules)) {
    if (typeof v === 'boolean') modules[k] = v;
  }

  return {
    version: 1,
    language,
    currency,
    usdToCny,
    judges,
    modelPricing,
    modules,
  };
}

export function publicSettingsView(settings) {
  const s = settings || createDefaultSettings();
  return {
    version: s.version ?? 1,
    language: s.language ?? 'zh',
    currency: s.currency ?? 'CNY',
    usdToCny: s.usdToCny ?? 7.2,
    judges: (s.judges || []).map((j) => ({
      id: j.id,
      name: j.name,
      type: j.type,
      enabled: j.enabled !== false,
      baseUrl: j.baseUrl,
      model: j.model || '',
      apiKeyMasked: maskSecret(j.apiKey),
      hasApiKey: Boolean(j.apiKey),
      apiKeyIsEnv: String(j.apiKey || '').startsWith('env:'),
      timeoutMs: j.timeoutMs ?? 8000,
    })),
    modelPricing: { ...(s.modelPricing || {}) },
    modules: { ...(s.modules || {}) },
  };
}

export function loadSettingsSync(filePath, fallbackRelayUrl = 'http://127.0.0.1:3777') {
  if (!filePath) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    return sanitizeSettings(raw, null, fallbackRelayUrl);
  } catch {
    return null;
  }
}

export async function saveSettingsAtomic(filePath, settings) {
  if (!filePath) return false;
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmpName = `.${basename(filePath)}.tmp_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const tmpPath = join(dir, tmpName);
  const payload = `${JSON.stringify(settings, null, 2)}\n`;
  try {
    await writeFile(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
    await rename(tmpPath, filePath);
    return true;
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}
