import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { modelPriceKey } from '../core/pricing.js';

// CC Switch is a USD catalog, not a source of route-specific billing.
const CC_MODEL_ALIASES = { 'sk/minimax/minimax-m4': 'minimax-m4' };
const PRICE_REFRESH_MS = 60_000;

function rate(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function desktopModelPrices(rows, catalog, usdToCny) {
  const cc = new Map();
  for (const row of catalog) {
    const key = row.model_id.toLowerCase();
    const input = rate(row.input_cost_per_million);
    const cache = rate(row.cache_read_cost_per_million);
    const write = rate(row.cache_creation_cost_per_million);
    if (input === null) continue;
    // Refuse conflicting case variants instead of picking an arbitrary price.
    if (!cc.has(key)) cc.set(key, { input, cache, write });
    else if (cc.get(key)?.input !== input || cc.get(key)?.cache !== cache || cc.get(key)?.write !== write) cc.set(key, null);
  }
  const patch = rows.findLast((row) => row?.id === 'llm-pi-ai' && row.config)?.config;
  const prices = Object.create(null);
  for (const [provider, route] of Object.entries(patch?.providers ?? {})) {
    for (const model of route.models ?? []) {
      if (typeof model.id !== 'string' || !model.id.trim()) continue;
      const key = modelPriceKey(provider, model.id).toLowerCase();
      const cost = model.cost ?? {};
      const input = rate(cost.input ?? cost.input_cost_per_million);
      const output = rate(cost.output ?? cost.output_cost_per_million);
      const cache = rate(cost.cacheRead ?? cost.cache_read_cost_per_million);
      const write = rate(cost.cacheWrite ?? cost.cache_creation_cost_per_million);
      const entry = {};
      if (input !== null) {
        entry.input = input * usdToCny;
        if (output !== null) entry.output = output * usdToCny;
        if (cache !== null) entry.cachedInput = cache * usdToCny;
        if (write !== null) entry.cacheWrite = write * usdToCny;
        prices[key] = entry;
      } else {
        const reference = cc.get(CC_MODEL_ALIASES[key] ?? model.id.trim().toLowerCase());
        if (reference) {
          entry.input = reference.input * usdToCny;
          if (output !== null) entry.output = output * usdToCny;
          if (reference.cache !== null) entry.cachedInput = reference.cache * usdToCny;
          if (reference.write !== null) entry.cacheWrite = reference.write * usdToCny;
          prices[key] = entry;
        }
      }
    }
  }
  return prices;
}

export function createDesktopPriceLoader({ usdToCny, getUsdToCny, resourcesPath = process.resourcesPath, home = homedir() } = {}) {
  // The desktop host bundles its YAML parser. No new dependency and no edits to
  // the provider profile or CC Switch DB; standalone Node hosts keep their own pricing config.
  if (!resourcesPath) return async () => ({});
  let nextRefresh = 0;
  let lastFx = null;
  let prices;
  return async () => {
    const fx = rate(typeof getUsdToCny === 'function' ? getUsdToCny() : (usdToCny ?? 7.2));
    if (!fx) return {};
    const now = Date.now();
    if (!prices || now >= nextRefresh || lastFx !== fx) {
      lastFx = fx;
      nextRefresh = now + PRICE_REFRESH_MS;
      prices = (async () => {
        const requireApp = createRequire(join(resourcesPath, 'app.asar', 'dsh', 'package.json'));
        const { parse } = requireApp('yaml');
        const rows = parse(await readFile(join(home, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8'));
        let catalog = [];
        try {
          const { DatabaseSync } = await import('node:sqlite');
          const db = new DatabaseSync(join(home, '.cc-switch', 'cc-switch.db'), { readOnly: true });
          try {
            try {
              catalog = db.prepare('SELECT model_id, input_cost_per_million, cache_read_cost_per_million, cache_creation_cost_per_million FROM model_pricing').all();
            } catch {
              catalog = db.prepare('SELECT model_id, input_cost_per_million, cache_read_cost_per_million FROM model_pricing').all();
            }
          } finally {
            db.close();
          }
        } catch {
          // Optional local catalog: configured DSH prices still work without it.
        }
        return Array.isArray(rows) ? desktopModelPrices(rows, catalog, fx) : {};
      })().catch(() => ({}));
    }
    return prices;
  };
}
