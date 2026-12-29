import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import vm from 'node:vm';

import { aggregateDashboard, AuditLogReader } from '../src/dashboard/stats.js';
import { desktopModelPrices } from '../src/dashboard/desktop-pricing.js';
import { createDashboardSnapshotGetter, createDashboardHandler } from '../src/dashboard/service.js';
import { renderDashboardHtml } from '../src/dashboard/page.js';
import {
  configureCore,
  resetCoreForTests,
  getDashboardSnapshot,
  getStatsSnapshot,
} from '../src/core/runtime.js';
import { apply as dashboardPluginApply } from '../src/index.js';
import { readSelectedModelFromSession } from '../src/core/message.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 3600_000).toISOString();
}

function makeFixtures() {
  return [
    {
      ts: hoursAgoIso(1),
      module: 'auto-effort',
      role: 'dsh-auto-effort-routed',
      ok: true,
      recordType: 'action',
      meta: { from: 'auto', to: 'low', reason: 'score' },
    },
    {
      ts: hoursAgoIso(2),
      module: 'auto-effort',
      role: 'dsh-auto-effort-routed',
      ok: true,
      recordType: 'action',
      meta: { from: 'auto', to: 'medium', reason: 'score' },
    },
    {
      ts: hoursAgoIso(3),
      module: 'auto-effort',
      role: 'dsh-auto-effort-routed',
      ok: true,
      recordType: 'action',
      meta: { from: 'auto', to: 'medium', reason: 'score' },
    },
    {
      ts: hoursAgoIso(4),
      module: 'auto-effort',
      role: 'dsh-auto-effort-routed',
      ok: true,
      recordType: 'action',
      meta: { from: 'high', to: 'high', reason: 'manual-lock' },
    },
    {
      ts: hoursAgoIso(5),
      module: 'spotlight',
      role: 'dsh-spotlight-applied',
      ok: true,
      recordType: 'action',
      backend: 'gemini-decision-2',
      latencyMs: 900,
      meta: {
        toolName: 'bash',
        provider: 'trae',
        model: 'kimi-k3.2-flash',
        originalChars: 8000,
        trimmedChars: 3200,
        savedChars: 4800,
        originalTokensEst: 2000,
        trimmedTokensEst: 800,
        savedTokensEst: 1200,
        tokenSavingsRatio: 0.6,
      },
    },
    {
      ts: hoursAgoIso(6),
      module: 'spotlight',
      role: 'dsh-spotlight-applied',
      ok: true,
      recordType: 'action',
      backend: 'gemini-decision-2',
      latencyMs: 1100,
      meta: {
        toolName: 'grep',
        provider: 'trae',
        model: 'deepseek-v4-pro',
        originalChars: 4000,
        trimmedChars: 2000,
        savedChars: 2000,
        originalTokensEst: 1000,
        trimmedTokensEst: 500,
        savedTokensEst: 500,
        tokenSavingsRatio: 0.5,
      },
    },
  ];
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

test('dashboard stats: auto effort distribution, scope filter, and spotlight token savings', () => {
  const rows = makeFixtures();

  const autoSnap = aggregateDashboard(rows, { window: '24h', baseline: 'high', effortScope: 'auto' });
  assert.equal(autoSnap.effort.levels.length, 6);
  const byLevel = Object.fromEntries(autoSnap.effort.levels.map((l) => [l.level, l]));
  assert.equal(byLevel.low.count, 1);
  assert.equal(byLevel.medium.count, 2);
  assert.equal(byLevel.high.count, 0);
  assert.equal(autoSnap.effort.autoRoutedTotal ?? autoSnap.summary.autoRoutedTotal, 3);
  assert.ok(Math.abs(byLevel.medium.share - 2 / 3) < 0.01);

  const allSnap = aggregateDashboard(rows, { window: '24h', baseline: 'high', effortScope: 'all' });
  assert.ok((allSnap.effort.autoRoutedTotal ?? allSnap.summary.autoRoutedTotal) >= 4);

  const sp = autoSnap.spotlight;
  assert.equal(sp.appliedCount, 2);
  assert.equal(sp.savedTokensEst, 1700);
  assert.equal(sp.savedCny, 0.0069);
  assert.equal(sp.unpricedTokens, 0);
  assert.ok(Math.abs(sp.tokenSavingsRate - 1700 / 3000) < 0.01);
  const kimi = sp.byModel.find((m) => m.key === 'trae/kimi-k3.2-flash');
  assert.equal(kimi.priced, true);
  assert.equal(kimi.inputCnyPerMillion, 2);
  assert.equal(kimi.tokens, 1200);
  assert.equal(kimi.cny, 0.0024);
  const pro = sp.byModel.find((m) => m.key === 'trae/deepseek-v4-pro');
  assert.equal(pro.inputCnyPerMillion, 9);
  assert.equal(pro.tokens, 500);
  assert.equal(pro.cny, 0.0045);
  const bash = sp.byTool.find((t) => t.toolName === 'bash');
  assert.equal(bash.savedTokensEst, 1200);
  assert.equal(bash.savedCny, 0.0024);
  assert.ok(Math.abs(bash.tokenSavingsRate - 0.6) < 0.01);

  const overridden = aggregateDashboard(rows, {
    window: '24h',
    modelPricing: { 'trae/kimi-k3.2-flash': { input: 10 } },
  });
  assert.equal(overridden.spotlight.byModel.find((m) => m.key === 'trae/kimi-k3.2-flash').cny, 0.012);
  assert.equal(overridden.summary.savedCny, 0.0165);
});

test('dashboard stats: auto effort counts decisions per user message, not per LLM call', () => {
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const call = (msAgo, meta) => ({
    ts: iso(msAgo), module: 'auto-effort', role: 'dsh-auto-effort-routed', ok: true, recordType: 'action', meta,
  });
  const rows = [
    // Legacy shape (no msgId): same outcome repeated within seconds = one decision.
    call(60_000, { from: 'auto', to: 'high', reason: 'score', netScore: 0.45, provider: 'trae', model: 'kimi-k3.2-flash' }),
    call(50_000, { from: 'auto', to: 'high', reason: 'score', netScore: 0.45, provider: 'trae', model: 'kimi-k3.2-flash' }),
    call(40_000, { from: 'auto', to: 'high', reason: 'score', netScore: 0.45, provider: 'trae', model: 'kimi-k3.2-flash' }),
    // New shape: one user message id across tool-loop calls = one decision.
    call(30_000, { from: 'auto', to: 'low', reason: 'score', netScore: 0.05, provider: 'trae', model: 'kimi-k3.2-flash', msgId: 'm-1' }),
    call(29_000, { from: 'auto', to: 'low', reason: 'score', netScore: 0.05, provider: 'trae', model: 'kimi-k3.2-flash', msgId: 'm-1' }),
    // Same score as the first decision but a different user message = new decision.
    call(20_000, { from: 'auto', to: 'high', reason: 'score', netScore: 0.45, provider: 'trae', model: 'kimi-k3.2-flash', msgId: 'm-2' }),
  ];
  const snap = aggregateDashboard(rows, { window: '24h', baseline: 'high', effortScope: 'auto' });
  const e = snap.effort;
  assert.equal(e.total, 3, 'three user-message decisions');
  assert.equal(e.callTotal, 6, 'six routed LLM calls');
  assert.equal(snap.summary.autoRoutedTotal, 3);
  assert.ok(Math.abs(e.highShare - 2 / 3) < 0.001);
  assert.ok(Math.abs(e.lightShare - 1 / 3) < 0.001);
  const byLevel = Object.fromEntries(e.levels.map((l) => [l.level, l]));
  assert.equal(byLevel.high.count, 2);
  assert.equal(byLevel.low.count, 1);
  assert.equal(byLevel.medium.count, 0);
});

test('dashboard pricing: uses DSH and CC prices without borrowing another turn’s model', () => {
  const rows = [
    {
      ts: hoursAgoIso(3),
      module: 'auto-effort',
      role: 'dsh-auto-effort-routed',
      ok: true,
      recordType: 'action',
      meta: { from: 'auto', to: 'medium', reason: 'score', provider: 'trae', model: 'kimi-k3.2-flash' },
    },
    {
      // No model on this legacy record; a nearby route is not proof of identity.
      ts: hoursAgoIso(2),
      module: 'spotlight',
      role: 'dsh-spotlight-applied',
      ok: true,
      recordType: 'action',
      meta: { toolName: 'bash', originalChars: 4000, trimmedChars: 0, originalTokensEst: 1000, trimmedTokensEst: 0, savedTokensEst: 1000 },
    },
    {
      // Modelled row whose model has no configured rate.
      ts: hoursAgoIso(1),
      module: 'spotlight',
      role: 'dsh-spotlight-applied',
      ok: true,
      recordType: 'action',
      meta: { toolName: 'grep', provider: 'acme', model: 'unknown-model-9', originalChars: 4000, trimmedChars: 0, originalTokensEst: 1000, trimmedTokensEst: 0, savedTokensEst: 1000 },
    },
  ];

  const sampleTrim = rows[2];
  for (const [provider, model] of [
    ['workbuddy', 'hy4.1-flash'],
    ['acme', 'deepseek-v4.1-flash-1017'],
    ['acme', 'deepseek-v4.1-flash'],
  ]) {
    rows.push({ ...sampleTrim, meta: { ...sampleTrim.meta, provider, model } });
  }
  const desktopPrices = desktopModelPrices([{
    id: 'llm-pi-ai',
    config: { providers: {
      workbuddy: { models: [{ id: 'hy4.1-flash', cost: { input: 0.07, cacheRead: 0.0028 } }] },
      acme: { models: [{ id: 'deepseek-v4.1-flash-1017' }, { id: 'deepseek-v4.1-flash' }] },
    } },
  }], [
    { model_id: 'hy4.1-flash', input_cost_per_million: '1', cache_read_cost_per_million: '0.1' },
    { model_id: 'deepseek-v4.1-flash-1017', input_cost_per_million: '0.3', cache_read_cost_per_million: '0.006' },
    { model_id: 'deepseek-v4.1-flash', input_cost_per_million: '0.8', cache_read_cost_per_million: '0.03' },
    { model_id: 'DeepSeek-V4.1-Flash', input_cost_per_million: '0.9', cache_read_cost_per_million: '0.03' },
  ], 7);
  const snap = aggregateDashboard(rows, { window: '24h', desktopPrices });
  assert.equal(snap.summary.savedCny, 0.00259);
  assert.equal(snap.summary.savedCnyCached, 0.000062);
  assert.equal(snap.summary.pricedTokens, 2000);
  assert.equal(snap.summary.unpricedTokens, 3000);
  assert.equal(snap.spotlight.byModel.find((m) => m.key === 'unknown').priced, false);
  assert.equal(snap.spotlight.byModel.find((m) => m.key === 'acme/deepseek-v4.1-flash').priced, false);
  const overridden = aggregateDashboard(rows, {
    window: '24h', desktopPrices, modelPricing: { ' HY4.1-FLASH ': { input: 1 } },
  });
  assert.equal(overridden.summary.savedCny, 0.0031);
});

test('core message: readSelectedModelFromSession follows model/selection events incrementally', async () => {
  const events = [
    { type: 'session', data: {} },
    { type: 'model/selection', data: { provider: 'deepseek-official', model: 'deepseek-flash' } },
  ];
  const session = {
    get seq() { return events.length; },
    readEvents: async (from, to) => events.slice(from, to),
  };

  assert.deepEqual(await readSelectedModelFromSession(session), {
    provider: 'deepseek-official',
    model: 'deepseek-flash',
  });

  events.push({ type: 'user/message', data: {} });
  assert.deepEqual(await readSelectedModelFromSession(session), {
    provider: 'deepseek-official',
    model: 'deepseek-flash',
  });

  events.push({ type: 'model/selection', data: { provider: 'trae', model: 'kimi-k3.2-flash' } });
  assert.deepEqual(await readSelectedModelFromSession(session), {
    provider: 'trae',
    model: 'kimi-k3.2-flash',
  });
});

test('dashboard AuditLogReader: skips partial first line on capped tail and buffers split UTF-8 appends', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-audit-reader-'));
  const logFile = join(dir, 'decisions.jsonl');
  try {
    const oversized = JSON.stringify({
      ts: hoursAgoIso(2),
      module: 'spotlight',
      role: 'dsh-spotlight-applied',
      pad: '甲'.repeat(30_000),
    });
    const tail = JSON.stringify({ ts: hoursAgoIso(1), module: 'spotlight', role: 'dsh-spotlight-applied', meta: { summary: 'bash: 10L→4L ( -60% )' } });
    await writeFile(logFile, `${oversized}\n${tail}\n`, 'utf8');

    const reader = new AuditLogReader({ filePath: logFile, maxBytes: 64 * 1024 });
    await reader.read();
    assert.equal(reader.truncated, true);
    assert.equal(reader.parseErrors, 0);
    assert.equal(reader.samples.length, 1);
    assert.equal(reader.samples[0].r.meta.summary, 'bash: 10L→4L ( -60% )');

    // Append a JSON line split inside a multi-byte UTF-8 character ("→").
    const appended = JSON.stringify({ ts: new Date().toISOString(), role: 'dsh-spotlight-applied', meta: { summary: 'grep: 80L→10L (-87.5%)' } });
    const bytes = Buffer.from(`${appended}\n`, 'utf8');
    const splitAt = bytes.indexOf(Buffer.from('→')) + 1;
    await appendFile(logFile, bytes.subarray(0, splitAt));
    await reader.read();
    assert.equal(reader.samples.length, 1);
    assert.ok(reader.meta().pendingTailBytes > 0);
    await appendFile(logFile, bytes.subarray(splitAt));
    await reader.read();
    assert.equal(reader.samples.length, 2);
    assert.equal(reader.parseErrors, 0);
    assert.equal(reader.meta().pendingTailBytes, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('dashboard service: HTTP html, stats JSON, module toggle, errors, and /jev snapshot provider', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-dash-test-'));
  const logFile = join(dir, 'decisions.jsonl');
  await writeFile(logFile, makeFixtures().map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

  resetCoreForTests();
  configureCore({ auditLogPath: logFile, relayUrl: 'http://127.0.0.1:1' });

  const fakeCtx = {
    effects: [],
    routes: [],
    effect(fn) {
      const cleanup = fn();
      this.effects.push(cleanup);
      return cleanup;
    },
    inject(names, cb) {
      if (names.includes('webServer')) {
        const scope = {
          webServer: {
            port: 12345,
            host: '127.0.0.1',
            protocol: 'http:',
            register(route) {
              fakeCtx.routes.push(route);
              return () => {};
            },
          },
          effect(fn) {
            const cleanup = fn();
            fakeCtx.effects.push(cleanup);
            return cleanup;
          },
        };
        cb(scope);
      }
    },
  };

  dashboardPluginApply(fakeCtx, { enabled: true, routePath: '/jev-suite', autoRefreshMs: 5000 });
  assert.equal(fakeCtx.routes.length, 1);
  assert.equal(fakeCtx.routes[0].path, '/jev-suite');
  assert.equal(fakeCtx.routes[0].kind, 'prefix');
  assert.equal(fakeCtx.routes[0].auth, 'anonymous');

  const providerSnap = await getDashboardSnapshot({ window: '24h' });
  assert.ok(providerSnap && providerSnap.spotlight);
  assert.equal(providerSnap.dashboardUrl, 'http://127.0.0.1:12345/jev-suite');

  const server = http.createServer((req, res) => {
    fakeCtx.routes[0].handler(req, res);
  });
  const port = await listen(server);
  const base = `http://127.0.0.1:${port}/jev-suite`;

  try {
    const htmlRes = await fetch(base);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
    assert.ok(htmlRes.headers.get('content-security-policy'));
    const html = await htmlRes.text();
    assert.ok(html.includes('JEV 智能增益看板'));
    assert.ok(html.includes('window.__JEV_ROUTE__ = "/jev-suite"'));

    const statsRes = await fetch(`${base}/api/stats?window=24h&baseline=high&effortScope=auto`);
    assert.equal(statsRes.status, 200);
    const stats = await statsRes.json();
    assert.equal(stats.spotlight.appliedCount, 2);
    assert.equal(stats.spotlight.savedTokensEst, 1700);
    assert.equal(stats.effort.levels.length, 6);

    const before = getStatsSnapshot().enabled.spotlight;
    const togRes = await fetch(`${base}/api/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module: 'spotlight', enabled: !before }),
    });
    assert.equal(togRes.status, 200);
    const togBody = await togRes.json();
    assert.equal(togBody.ok, true);
    assert.equal(togBody.enabled, !before);
    assert.equal(getStatsSnapshot().enabled.spotlight, !before);

    const badMod = await fetch(`${base}/api/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module: 'not-a-module' }),
    });
    assert.equal(badMod.status, 400);

    const badJson = await fetch(`${base}/api/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(badJson.status, 400);

    const nf = await fetch(`${base}/nope`);
    assert.equal(nf.status, 404);

    const mna = await fetch(`${base}/api/stats`, { method: 'PUT' });
    assert.equal(mna.status, 405);

    const head = await fetch(base, { method: 'HEAD' });
    assert.equal(head.status, 200);
    const headText = await head.text();
    assert.equal(headText, '');
  } finally {
    await closeServer(server);
    resetCoreForTests();
    await rm(dir, { recursive: true, force: true });
  }
});

function createMockReact(snapshotForFifthState) {
  let callIndex = 0;
  const elements = [];
  const react = {
    createElement(type, props, ...children) {
      const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true);
      const el = { type, props: props || {}, children: flat };
      elements.push(el);
      return el;
    },
    useState(init) {
      const idx = callIndex++;
      let value = typeof init === 'function' ? init() : init;
      if (idx === 4 && snapshotForFifthState) value = snapshotForFifthState;
      return [value, () => {}];
    },
    useEffect() {},
    useCallback(fn) { return fn; },
    useRef(init) { return { current: init }; },
  };
  return { react, elements, resetHooks: () => { callIndex = 0; } };
}

test('client bundle dashboard-client/client.js: single dsh.client owner, registers slots and renders full panel', async () => {
  const rootPkg = JSON.parse(await readFile(join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(rootPkg.dsh?.client, undefined, 'root package has multiple Loader rows and must not declare dsh.client');
  const subPkg = JSON.parse(await readFile(join(__dirname, '..', 'dashboard-client', 'package.json'), 'utf8'));
  assert.equal(subPkg.name, 'dsh-jev-suite-dashboard');
  assert.equal(subPkg.dsh?.client?.platform, 'web');
  assert.equal(subPkg.exports['./client'], './client.js');

  const code = await readFile(join(__dirname, '..', 'dashboard-client', 'client.js'), 'utf8');
  let loaded = null;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) { loaded = def; },
      },
      open() {},
    },
    console,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    location: { origin: 'http://127.0.0.1:61956', protocol: 'http:' },
    navigator: {},
  };
  sandbox.window.fetch = sandbox.fetch;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'dashboard-client/client.js' });

  assert.ok(loaded, 'client bundle must call window.__ModuleLoader__.load');
  assert.equal(loaded.id, 'dsh-jev-suite-dashboard');

  const sampleSnap = aggregateDashboard(makeFixtures(), { window: '24h', baseline: 'high' });
  sampleSnap.dashboardUrl = 'http://127.0.0.1:12345/jev-suite';
  const { react, elements, resetHooks } = createMockReact(sampleSnap);

  const mod = loaded.factory((id) => {
    if (id === 'react') return react;
    throw new Error(`unexpected require(${id})`);
  });
  assert.equal(typeof mod.apply, 'function');
  assert.ok(mod.inject.includes('slots'));

  const registered = [];
  const ctx = {
    slots: {
      inject(name, factory) { return factory(); },
      register(opts, comp) {
        registered.push({ opts, comp });
        return () => {};
      },
    },
  };
  mod.apply(ctx);

  const names = registered.map((r) => r.opts.name).sort();
  assert.deepEqual(names, ['conversation.view', 'plugins.bundle.config', 'settings.section', 'settings.section.icon']);

  const convEntry = registered.find((r) => r.opts.name === 'conversation.view');
  assert.equal(convEntry.opts.id, 'jev-dashboard');
  assert.equal(convEntry.opts.order, 50);
  assert.ok(convEntry.opts.order > 40, 'JEV tab must sit right beside (after) the built-in 统计 tab (order 40)');
  assert.equal(convEntry.opts.label(), 'JEV 看板');

  for (const { opts, comp } of registered) {
    resetHooks();
    const props = opts.name === 'plugins.bundle.config' ? { view: 'page' } : opts.name === 'settings.section.icon' ? { size: 16, active: true } : {};
    const tree = comp(props);
    assert.ok(tree, `component for ${opts.name} must return an element`);
    if (opts.name === 'conversation.view') {
      assert.ok(tree.props.style.flex === 1 || tree.props.style.flex === '1 1 auto', 'conversation view must be the flex-growing root');
      assert.equal(tree.props.style.minHeight, 0);
      assert.ok(tree.children.length === 1, 'conversation view wraps panel in a scroll container');
    }
  }
  assert.ok(elements.length > 15, 'full panel should render cards and trend chart');

  const renderedText = elements
    .flatMap((el) => el.children.filter((c) => typeof c === 'string'))
    .join(' | ');
  assert.match(renderedText, /裁剪估值/);
  const moneyCard = () => elements.findLast((el) => el.props?.label === '裁剪估值')?.props;
  assert.equal(moneyCard()?.value, '≈ ¥0.006900');
  assert.equal(moneyCard()?.sub, undefined);
  sampleSnap.summary.pricedTokens = 0;
  resetHooks();
  const panel = convEntry.comp({}).children[0].children[0];
  panel.type(panel.props);
  assert.equal(moneyCard()?.value, '暂无估值');
  assert.match(renderedText, /工具输出裁剪/);
  assert.match(renderedText, /自动思考档位/);
  assert.match(renderedText, /共裁剪 \d+ 次/);
  assert.match(renderedText, /省下 \d+%/);
  assert.match(renderedText, /medium/);
  assert.doesNotMatch(renderedText, /trae\/kimi-k3\.2-flash|trae\/deepseek-v4-pro|perplexity\/|pplx|P50|P95|cache|fallback|auto-effort/i);

  resetHooks();
  const summaryTree = registered.find((r) => r.opts.name === 'plugins.bundle.config').comp({ view: 'summary' });
  assert.ok(summaryTree, 'summary view renders a one-liner');

  const renderWithSnap = (snap) => {
    const { react, elements: els, resetHooks: reset } = createMockReact(snap);
    const m = loaded.factory((id) => {
      if (id === 'react') return react;
      throw new Error(`unexpected require(${id})`);
    });
    const reg = [];
    m.apply({
      slots: {
        inject: (name, factory) => factory(),
        register: (opts, comp) => { reg.push({ opts, comp }); return () => {}; },
      },
    });
    const conv = reg.find((r) => r.opts.name === 'conversation.view');
    reset();
    const tree = conv.comp({});
    const panelEl = tree.children[0].children[0];
    panelEl.type(panelEl.props);
    return els;
  };
  const cardByLabel = (els, label) => els.findLast((el) => el.props?.label === label)?.props;

  const knownEls = renderWithSnap({
    ...sampleSnap,
    todayUsage: { totalTokens: 1234567, estimatedCny: 1.2345, available: true },
  });
  const todayCard = cardByLabel(knownEls, '今日花费（估算）');
  assert.ok(todayCard, 'today cost KPI card always renders');
  assert.equal(todayCard.value, '≈ ¥1.23');
  assert.equal(todayCard.sub, '总 token 1,234,567');
  assert.match(todayCard.title, /估算/);

  const kpiLabels = knownEls
    .filter((el) => typeof el.props?.label === 'string')
    .map((el) => el.props.label);
  assert.deepEqual(kpiLabels, ['裁剪估值', '工具输出被裁掉', '自动思考', '今日花费（估算）']);
  assert.ok(
    knownEls.some((el) => typeof el.props?.style?.gridTemplateColumns === 'string' && /minmax\(155px/.test(el.props.style.gridTemplateColumns)),
    'KPI row must use a narrow-width-safe grid',
  );
  const knownText = knownEls.flatMap((el) => el.children.filter((c) => typeof c === 'string')).join(' | ');
  assert.match(knownText, /省下 \d+%/);
  assert.match(knownText, /共裁剪 \d+ 次/);

  for (const todayUsage of [
    undefined,
    { totalTokens: 0, estimatedCny: null, available: false },
    { totalTokens: 0, estimatedCny: null, available: true },
  ]) {
    const missingSnap = { ...sampleSnap };
    if (todayUsage === undefined) delete missingSnap.todayUsage;
    else missingSnap.todayUsage = todayUsage;
    const els = renderWithSnap(missingSnap);
    const card = cardByLabel(els, '今日花费（估算）');
    assert.equal(card.value, '暂无数据');
    assert.equal(card.sub, todayUsage?.available ? '总 token 0' : undefined);
  }
});
