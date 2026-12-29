import {
  MODULE_NAMES,
  checkHealth,
  getCoreConfig,
  getPublicUserSettings,
  getStatsSnapshot,
  getUserSettings,
  setDashboardSnapshotProvider,
  setModuleEnabled,
  testConfiguredJudge,
  updateUserSettings,
} from '../core/runtime.js';
import { MODEL_PRICES, convertPricingMapToCny } from '../core/pricing.js';
import { AuditLogReader, aggregateDashboard, normalizeBaseline, normalizeEffortScope, normalizeWindow } from './stats.js';
import { backfillHistoryAttribution } from './history-attribution.js';
import { renderDashboardHtml } from './page.js';
import { createDesktopPriceLoader } from './desktop-pricing.js';
import { computeTodayUsage, readUsageResetAt } from './today-usage.js';

const DEFAULTS = {
  enabled: true,
  routePath: '/jev-suite',
  autoRefreshMs: 5000,
  maxAuditBytes: 16 * 1024 * 1024,
  historyAttribution: true,
  todayUsage: true,
  todayUsageCacheMs: 30_000,
  // Per-model RMB overrides (¥ per 1M tokens), e.g. { 'trae/kimi-k3.2-flash': { input: 2, cachedInput: 0.04 } }.
  // Built-in official list prices live in core/pricing.js; unknown models stay unpriced.
  modelPricing: {},
};

function normalizeRoutePath(value) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : DEFAULTS.routePath;
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withSlash.replace(/\/+$/, '') || DEFAULTS.routePath;
}

function sendJson(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export function createDashboardSnapshotGetter(config = {}, options = {}) {
  const cfg = { ...DEFAULTS, ...config };
  const routePath = normalizeRoutePath(cfg.routePath);
  const readers = new Map();
  const attributionCache = new Map();
  let relayCache = { at: 0, value: null };
  let todayUsageCache = { at: -Infinity, value: null };
  let todayUsageInflight = null;
  let inflight = new Map();

  async function getTodayUsage(now, desktopPrices, mergedPricing) {
    if (cfg.todayUsage === false) {
      return {
        available: false, totalTokens: null, estimatedCny: null,
        inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null,
        events: 0, byModel: [], unknownTokens: 0, unpricedTokens: 0, missingTokens: 0,
        filesScanned: 0, filesSkipped: 0, cacheHits: 0, cacheEvictions: 0,
      };
    }
    const ttl = Number.isFinite(cfg.todayUsageCacheMs) ? Math.max(0, cfg.todayUsageCacheMs) : 30_000;
    // A local calendar day boundary or a reset baseline invalidates the cache.
    const d = new Date(now);
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const resetAt = await readUsageResetAt(cfg.todayUsageResetFile);
    if (todayUsageCache.value && todayUsageCache.dayStart === dayStart
      && todayUsageCache.resetAt === resetAt && now - todayUsageCache.at < ttl) {
      return todayUsageCache.value;
    }
    if (todayUsageInflight && todayUsageInflight.dayStart === dayStart
      && todayUsageInflight.resetAt === resetAt) return todayUsageInflight.value;
    const task = computeTodayUsage({
      sessionsDir: cfg.sessionsDir,
      now,
      resetAt,
      desktopPrices,
      modelPricing: mergedPricing ?? cfg.modelPricing,
      cache: options.todayUsageCache instanceof Map ? options.todayUsageCache : undefined,
    });
    todayUsageInflight = { dayStart, resetAt, value: task };
    try {
      const value = await task;
      todayUsageCache = { at: now, dayStart, resetAt, value };
      return value;
    } finally {
      if (todayUsageInflight?.value === task) todayUsageInflight = null;
    }
  }

  const getWebServer = options.getWebServer || (() => null);
  const loadDesktopPrices = createDesktopPriceLoader({
    usdToCny: cfg.usdToCny,
    getUsdToCny: () => {
      const s = getUserSettings();
      return Number.isFinite(cfg.usdToCny) && cfg.usdToCny > 0 ? cfg.usdToCny : (s.usdToCny ?? 7.2);
    },
  });

  function effectiveModelPricing() {
    const s = getUserSettings();
    const fx = s.usdToCny ?? 7.2;
    return {
      ...convertPricingMapToCny(cfg.modelPricing, fx),
      ...convertPricingMapToCny(s.modelPricing, fx),
    };
  }

  function invalidateCaches() {
    relayCache = { at: 0, value: null };
    todayUsageCache = { at: -Infinity, value: null };
  }

  async function relayHealth(force = false) {
    const now = Date.now();
    if (!force && relayCache.value && now - relayCache.at < 4000) return relayCache.value;
    const h = await checkHealth(1500);
    relayCache = { at: now, value: h };
    return h;
  }

  async function getSnapshot(query = {}) {
    const window = normalizeWindow(query.window);
    const baseline = normalizeBaseline(query.baseline);
    const effortScope = normalizeEffortScope(query.effortScope);
    const key = `${window}\0${baseline}\0${effortScope}`;
    const existing = inflight.get(key);
    if (existing) return existing;

    const task = (async () => {
      const coreCfg = getCoreConfig();
      const logPath = coreCfg.auditLogPath || '';
      let reader = readers.get(logPath);
      if (!reader) {
        reader = new AuditLogReader({
          filePath: logPath,
          maxBytes: cfg.maxAuditBytes,
          maxRecords: 120_000,
        });
        readers.set(logPath, reader);
      }
      const meta = await reader.read();
      const runtime = getStatsSnapshot();
      const mergedPricing = effectiveModelPricing();
      const [relay, desktopPrices, attribution] = await Promise.all([
        relayHealth(false),
        loadDesktopPrices(),
        cfg.historyAttribution === false
          ? Promise.resolve({ records: reader.samples, stats: null })
          : backfillHistoryAttribution(reader.samples, {
            sessionsDir: cfg.sessionsDir,
            cache: attributionCache,
            now: Date.now(),
          }),
      ]);
      const todayUsage = await getTodayUsage(Date.now(), desktopPrices, mergedPricing);
      const snap = aggregateDashboard(attribution.records, {
        window,
        baseline,
        effortScope,
        runtime,
        relay,
        coreConfig: coreCfg,
        auditMeta: meta,
        preGuardThresholds: options.preGuardThresholds,
        modelPricing: mergedPricing,
        desktopPrices,
      });
      const ws = getWebServer();
      let dashboardUrl = `${routePath}`;
      if (ws && typeof ws.port === 'number' && ws.port > 0) {
        try {
          const origin = typeof ws.origin === 'string' ? ws.origin : null;
          if (origin) {
            dashboardUrl = `${origin}${routePath}`;
          } else {
            const proto = ws.protocol || 'http:';
            const host = ws.host || '127.0.0.1';
            dashboardUrl = `${proto}//${host}:${ws.port}${routePath}`;
          }
        } catch {
          dashboardUrl = `${routePath}`;
        }
      }
      snap.dashboardUrl = dashboardUrl;
      snap.routePath = routePath;
      snap.autoRefreshMs = Number.isFinite(cfg.autoRefreshMs) ? cfg.autoRefreshMs : DEFAULTS.autoRefreshMs;
      if (attribution.stats) snap.historyAttribution = attribution.stats;
      snap.todayUsage = todayUsage;
      const pubSettings = getPublicUserSettings();
      snap.settings = {
        language: pubSettings.language,
        currency: pubSettings.currency,
        usdToCny: pubSettings.usdToCny,
        judges: pubSettings.judges,
      };
      return snap;
    })();

    inflight.set(key, task);
    try {
      return await task;
    } finally {
      if (inflight.get(key) === task) inflight.delete(key);
    }
  }

  return { getSnapshot, routePath, invalidateCaches };
}

export function createDashboardHandler({ getSnapshot, invalidateCaches, routePath, refreshMs = 5000 }) {
  const base = normalizeRoutePath(routePath);
  const pageRefreshMs = Number.isFinite(refreshMs) && refreshMs >= 1000 ? refreshMs : 5000;

  return async function dashboardHandler(req, res) {
    try {
      const method = req.method || 'GET';
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname.replace(/\/+$/, '') || '/';
      const baseClean = base.replace(/\/+$/, '');

      if (pathname !== baseClean && !pathname.startsWith(`${baseClean}/`)) {
        return sendJson(res, 404, { ok: false, error: 'not found' });
      }
      const knownPaths = [
        baseClean,
        `${baseClean}/api/stats`,
        `${baseClean}/api/toggle`,
        `${baseClean}/api/settings`,
        `${baseClean}/api/test-judge`,
      ];
      if (!knownPaths.includes(pathname)) {
        return sendJson(res, 404, { ok: false, error: 'not found' });
      }

      if (method === 'GET' || method === 'HEAD') {
        if (pathname === baseClean) {
          const html = renderDashboardHtml({
            routePath: baseClean,
            refreshMs: pageRefreshMs,
          });
          const body = Buffer.from(html, 'utf8');
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': body.length,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; style-src-attr 'unsafe-inline'; base-uri 'none'; form-action 'none'",
          });
          res.end(method === 'HEAD' ? undefined : body);
          return;
        }
        if (pathname === `${baseClean}/api/stats`) {
          const snap = await getSnapshot({
            window: url.searchParams.get('window'),
            baseline: url.searchParams.get('baseline'),
            effortScope: url.searchParams.get('effortScope'),
          });
          return sendJson(res, 200, snap);
        }
        if (pathname === `${baseClean}/api/settings`) {
          return sendJson(res, 200, {
            ok: true,
            settings: getPublicUserSettings(),
            builtinPricing: MODEL_PRICES,
            modules: MODULE_NAMES,
          });
        }
      }

      if (method === 'POST' && pathname === `${baseClean}/api/toggle`) {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err?.message || 'bad request' });
        }
        const mod = String(body?.module ?? '');
        if (!MODULE_NAMES.includes(mod)) {
          return sendJson(res, 400, {
            ok: false,
            error: `Unknown module "${mod}". Valid: ${MODULE_NAMES.join(', ')}`,
          });
        }
        const current = getStatsSnapshot().enabled[mod] !== false;
        const next = typeof body.enabled === 'boolean' ? body.enabled : !current;
        setModuleEnabled(mod, next, { persist: true });
        const snap = await getSnapshot({
          window: url.searchParams.get('window'),
          baseline: url.searchParams.get('baseline'),
          effortScope: url.searchParams.get('effortScope'),
        });
        return sendJson(res, 200, { ok: true, module: mod, enabled: next, snapshot: snap });
      }

      if (method === 'POST' && pathname === `${baseClean}/api/settings`) {
        let body;
        try {
          body = await readJsonBody(req, 256 * 1024);
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err?.message || 'bad request' });
        }
        const updated = await updateUserSettings(body, { persist: true });
        if (typeof invalidateCaches === 'function') invalidateCaches();
        const snap = await getSnapshot({
          window: url.searchParams.get('window'),
          baseline: url.searchParams.get('baseline'),
          effortScope: url.searchParams.get('effortScope'),
        });
        return sendJson(res, 200, { ok: true, settings: updated, snapshot: snap });
      }

      if (method === 'POST' && pathname === `${baseClean}/api/test-judge`) {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          return sendJson(res, 400, { ok: false, error: err?.message || 'bad request' });
        }
        const result = await testConfiguredJudge(body?.judge ?? body?.id ?? body);
        return sendJson(res, 200, result);
      }

      return sendJson(res, 405, { ok: false, error: 'method not allowed' });
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  };
}

export function installDashboard(ctx, config = {}, options = {}) {
  const cfg = { ...DEFAULTS, ...config };
  let scopedWebServer = null;
  const getWebServer = options.getWebServer || (() => scopedWebServer || ctx.webServer || ctx.get?.('webServer'));
  const { getSnapshot, invalidateCaches, routePath } = createDashboardSnapshotGetter(cfg, {
    getWebServer,
    preGuardThresholds: cfg.preGuardThresholds,
  });
  const handler = createDashboardHandler({
    getSnapshot,
    invalidateCaches,
    routePath,
    refreshMs: cfg.autoRefreshMs,
  });

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      setDashboardSnapshotProvider(getSnapshot);
      return () => setDashboardSnapshotProvider(null);
    }, 'jev-dashboard: snapshot provider');
  }

  if (cfg.enabled !== false && typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (scope) => {
      scopedWebServer = scope.webServer;
      scope.effect(
        () => {
          const dispose = scope.webServer.register({
            kind: 'prefix',
            path: routePath,
            auth: 'anonymous',
            handler,
          });
          return () => {
            scopedWebServer = null;
            if (typeof dispose === 'function') dispose();
          };
        },
        'jev-dashboard: /jev-suite route',
      );
    });
  }

  return { getSnapshot, handler, routePath };
}
