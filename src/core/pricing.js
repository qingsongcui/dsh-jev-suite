// Per-model RMB list prices (¥ per 1M tokens) used to price trimmed context.
// Sources: official pricing pages — DeepSeek peak-hour rates (deepseek-flash =
// V4.1-Flash-1214, deepseek-v4-pro) and Moonshot kimi-k3.2-flash. Keys are
// lowercased model ids; `provider/model` keys may be supplied as overrides and
// win over the bare id. There is deliberately no fallback rate: a model that is
// not listed stays unpriced instead of being guessed.

export const MODEL_PRICES = {
  'kimi-k3.2-flash': { input: 2, cachedInput: 0.04, output: 8 },
  'deepseek-flash': { input: 2, cachedInput: 0.04, output: 8 },
  'deepseek-v4.1-flash-1214': { input: 2, cachedInput: 0.04, output: 8 },
  'deepseek-v4-flash': { input: 2, cachedInput: 0.04, output: 8 },
  'deepseek-v4-flash-vision-exp': { input: 2, cachedInput: 0.04, output: 8 },
  'deepseek-v4-pro': { input: 9, cachedInput: 0.3, output: 27 },
  'deepseek-v4-pro-0813': { input: 9, cachedInput: 0.3, output: 27 },
};

function positiveOrNull(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function normalizeEntry(entry, usdToCny = 7.2) {
  if (!entry || typeof entry !== 'object') return null;
  const inputRaw = positiveOrNull(entry.input);
  if (inputRaw === null) return null;
  const isUsd = String(entry.currency ?? '').toUpperCase() === 'USD';
  const mult = isUsd && Number.isFinite(usdToCny) && usdToCny > 0 ? usdToCny : 1;
  const input = Math.round(inputRaw * mult * 1_000_000) / 1_000_000;
  const cachedRaw = positiveOrNull(entry.cachedInput);
  const outputRaw = positiveOrNull(entry.output);
  const writeRaw = positiveOrNull(entry.cacheWrite);
  const out = {
    input,
    cachedInput: cachedRaw === null ? input : Math.round(cachedRaw * mult * 1_000_000) / 1_000_000,
    output: outputRaw === null ? null : Math.round(outputRaw * mult * 1_000_000) / 1_000_000,
  };
  if (writeRaw !== null) {
    out.cacheWrite = Math.round(writeRaw * mult * 1_000_000) / 1_000_000;
  }
  return out;
}

export function convertPricingMapToCny(pricingMap, usdToCny = 7.2) {
  const out = {};
  if (!pricingMap || typeof pricingMap !== 'object') return out;
  for (const [k, v] of Object.entries(pricingMap)) {
    const norm = normalizeEntry(v, usdToCny);
    if (!norm) continue;
    const key = String(k ?? '').trim().toLowerCase();
    if (key) out[key] = norm;
  }
  return out;
}


export function modelPriceKey(provider, model) {
  const m = String(model ?? '').trim();
  if (!m) return null;
  const p = String(provider ?? '').trim();
  return p ? `${p}/${m}` : m;
}

export function resolveModelPrice({ provider, model } = {}, overrides = new Map(), desktopPrices = {}, options = {}) {
  const fx = Number.isFinite(options?.usdToCny) && options.usdToCny > 0 ? options.usdToCny : 7.2;
  const bare = String(model ?? '').trim().toLowerCase();
  if (!bare) return null;
  const qualified = String(provider ?? '').trim().toLowerCase();
  const key = qualified ? `${qualified}/${bare}` : null;
  const exactOverride = key ? normalizeEntry(overrides.get(key), fx) : null;
  if (exactOverride) {
    return { key, ...exactOverride, cacheWrite: exactOverride.cacheWrite ?? exactOverride.input };
  }
  const bareOverride = normalizeEntry(overrides.get(bare), fx);
  if (bareOverride) {
    return { key: bare, ...bareOverride, cacheWrite: bareOverride.cacheWrite ?? bareOverride.input };
  }
  const desktop = key && Object.hasOwn(desktopPrices, key) ? normalizeEntry(desktopPrices[key], fx) : null;
  if (desktop) {
    const base = Object.hasOwn(MODEL_PRICES, bare) ? MODEL_PRICES[bare] : null;
    return {
      key,
      ...desktop,
      output: desktop.output ?? base?.output ?? null,
      cacheWrite: desktop.cacheWrite ?? base?.cacheWrite ?? desktop.input,
    };
  }
  return Object.hasOwn(MODEL_PRICES, bare)
    ? { key: bare, ...MODEL_PRICES[bare], cacheWrite: MODEL_PRICES[bare].cacheWrite ?? MODEL_PRICES[bare].input }
    : null;
}
