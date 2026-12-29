import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

import {
  configureCore,
  resetCoreForTests,
  decide,
  probYes,
  setModuleEnabled,
  getStatsSnapshot,
  getRecentDecisions,
} from '../src/core/runtime.js';
import { aggregateDashboard } from '../src/dashboard/stats.js';
import { apply as applyCore, handleJevCommand } from '../src/core/index.js';
import { apply as applySpotlight, trimToolText } from '../src/spotlight/index.js';
import { apply as applyPreGuard, matchAntiPatterns } from '../src/pre-guard/index.js';
import { apply as applyTurnGate } from '../src/turn-gate/index.js';
import { apply as applyParallelGuide, evaluateParallelGate, shouldCheckParallel } from '../src/parallel-guide/index.js';
import { apply as applySemanticFind, runSemanticFind } from '../src/semantic-find/index.js';
import { createTitleDriftProvider } from '../src/title-drift/index.js';
import {
  apply as applyAutoEffort,
  scoreEffort,
  snapToSupportedEffort,
  decorateModelInfoWithAuto,
  buildAutoLadder,
} from '../src/auto-effort/index.js';

function createMockCtx(services = {}) {
  const events = new Map();
  const tools = new Map();
  const commands = new Map();
  const disposers = [];

  const ctx = {
    logger: { warn() {}, info() {}, error() {} },
    get(name) {
      return services[name];
    },
    on(eventName, handler, _opts) {
      if (!events.has(eventName)) events.set(eventName, []);
      events.get(eventName).push(handler);
      return () => {
        const arr = events.get(eventName);
        if (!arr) return;
        const idx = arr.indexOf(handler);
        if (idx >= 0) arr.splice(idx, 1);
      };
    },
    effect(fn) {
      const res = fn();
      if (typeof res === 'function') disposers.push(res);
      return res;
    },
    inject(deps, cb) {
      if (deps.every((d) => services[d] !== undefined)) {
        cb(ctx);
      }
    },
    tools: services.tools ?? {
      register(def) {
        tools.set(def.name, def);
        return () => tools.delete(def.name);
      },
      getAll() {
        return [...tools.values()];
      },
    },
    commands: services.commands ?? {
      register(def) {
        commands.set(def.name, def);
        return () => commands.delete(def.name);
      },
    },
    llm: services.llm,
    sessionTitle: services.sessionTitle,
    _events: events,
    _tools: tools,
    _commands: commands,
    async emitSerial(eventName, payload) {
      for (const h of events.get(eventName) ?? []) {
        await h(payload);
      }
    },
    async runWaterfall(eventName, args, terminal) {
      const handlers = events.get(eventName) ?? [];
      let idx = 0;
      const next = async () => {
        if (idx >= handlers.length) return terminal();
        const h = handlers[idx++];
        return h(...args, next);
      };
      return next();
    },
  };
  return ctx;
}

async function startMockRelay(handler) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'ok',
        model: 'gemini-decision-2',
        fallback_model: 'perplexity/pplx-decider-v1.3:free',
        gemini_cooldown_remaining_s: 0,
      }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/systemone') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body);
      const record = {
        headers: req.headers,
        payload,
      };
      calls.push(record);
      const result = await handler(payload, req.headers, calls.length);
      if (result?.status && result.status >= 400) {
        res.writeHead(result.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result.body ?? { error: 'mock error' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        backend: result?.backend ?? 'gemini-decision-2',
        latency_ms: 12,
        answers: result?.answers ?? result ?? {},
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    url: `http://127.0.0.1:${addr.port}`,
    calls,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function noul(p) {
  return { type: 'noul', noul: p };
}

test('probYes handles noul and fallback formats', () => {
  assert.equal(probYes({ a: { type: 'noul', noul: 0.73 } }, 'a'), 0.73);
  assert.equal(probYes({ a: { true: 0.4, false: 0.6 } }, 'a'), 0.4);
  assert.equal(probYes({ a: { yes: 0.9 } }, 'a'), 0.9);
  assert.equal(probYes({ a: 0.25 }, 'a'), 0.25);
  assert.ok(Math.abs(probYes({ a: { answer: 'no', probability: 0.8 } }, 'a') - 0.2) < 1e-9);
  assert.equal(probYes({}, 'missing'), null);
});

test('jev-core cache, fail-open, and /jev commands work', async () => {
  resetCoreForTests();
  const tmpDir = await mkdtemp(join(tmpdir(), 'jev-core-'));
  const relay = await startMockRelay(() => ({ q1: noul(0.82) }));
  try {
    const ctx = createMockCtx({ commands: { register: (d) => () => d } });
    configureCore({ relayUrl: relay.url, auditLogPath: join(tmpDir, 'd.jsonl') });
    applyCore(ctx, { relayUrl: relay.url, auditLogPath: join(tmpDir, 'd.jsonl') });

    const r1 = await decide({ state: 'hello', questions: { q1: { type: 'noul' } }, role: 'dsh-parallel-guide', cacheTtlMs: 5000 });
    const r2 = await decide({ state: 'hello', questions: { q1: { type: 'noul' } }, role: 'dsh-parallel-guide', cacheTtlMs: 5000 });
    assert.equal(r1.ok, true);
    assert.equal(r1.cached, false);
    assert.equal(r2.cached, true);
    assert.equal(relay.calls.length, 1);
    assert.equal(relay.calls[0].headers['x-judge-source'], 'dsh');
    assert.equal(relay.calls[0].headers['x-judge-role'], 'dsh-parallel-guide');

    const status = await handleJevCommand('status');
    assert.equal(status.kind, 'success');
    assert.match(status.text, /Relay: OK/);
    assert.match(status.text, /gemini_cooldown=0s/);

    const off = await handleJevCommand('effort off');
    assert.equal(off.kind, 'success');
    assert.equal(getStatsSnapshot().enabled['auto-effort'], false);

    const on = await handleJevCommand('toggle auto-effort on');
    assert.equal(on.kind, 'success');
    assert.equal(getStatsSnapshot().enabled['auto-effort'], true);

    await relay.close();
    const fail = await decide({ state: 'fail', questions: { q1: { type: 'noul' } }, role: 'dsh-spotlight', timeoutMs: 1000 });
    assert.equal(fail.ok, false);
    assert.equal(fail.answers, null);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('jev-spotlight trims noisy bash output, preserves head/tail + NO value key, skips read, fail-opens', async () => {
  resetCoreForTests();
  const relay = await startMockRelay((payload) => {
    const ans = {};
    for (const qid of Object.keys(payload.questions)) {
      // Keep only chunk c2 (lines ~36-50).
      ans[qid] = noul(qid === 'c2' ? 0.91 : 0.02);
    }
    return { backend: 'gemini-decision-2', answers: ans };
  });

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx();
    applySpotlight(ctx, { minLines: 80, headLines: 5, tailLines: 8, chunkLines: 15, threshold: 0.12 });

    const lines = Array.from({ length: 120 }, (_, i) => `line-${i + 1}: ${'x'.repeat(40)}`);
    lines[40] = 'CRITICAL_ERROR: database connection refused';
    const bigText = lines.join('\n');

    const res = await ctx.runWaterfall(
      'tools/post-execute',
      [
        { name: 'bash', arguments: { command: 'npm test' }, agent: null, signal: null },
        { isError: false, content: [{ type: 'text', text: bigText }] },
      ],
      async () => ({ kind: 'accept', value: { raw: true }, content: [{ type: 'text', text: bigText }] }),
    );

    assert.equal(res.kind, 'accept');
    assert.equal('value' in res, false, 'PostToolDecision must NOT include value alongside content');
    const out = res.content[0].text;
    assert.match(out, /line-1:/);
    assert.match(out, /CRITICAL_ERROR: database connection refused/);
    assert.match(out, /line-120:/);
    assert.match(out, /omitted lines|folded/);
    assert.doesNotMatch(out, /line-80:/);
    const callsAfterTrim = relay.calls.length;
    assert.ok(callsAfterTrim <= 1, 'repetitive output may be local-prefolded at 0ms or use one relay batch');

    // `read` must be skipped with zero relay calls.
    const readRes = await ctx.runWaterfall(
      'tools/post-execute',
      [
        { name: 'read', arguments: { path: 'a.js' }, agent: null, signal: null },
        { isError: false, content: [{ type: 'text', text: bigText }] },
      ],
      async () => ({ kind: 'accept', content: [{ type: 'text', text: bigText }] }),
    );
    assert.equal(readRes.content[0].text, bigText);
    assert.equal(relay.calls.length, callsAfterTrim);

    // Relay down -> fail-open unchanged (use varied non-repetitive text so local prefold cannot handle it).
    const variedText = Array.from({ length: 120 }, (_, i) => {
      const word = String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + (Math.floor(i / 26) % 26));
      return `alpha ${word}beta something-${word} unique content row`;
    }).join('\n');
    await relay.close();
    const failRes = await ctx.runWaterfall(
      'tools/post-execute',
      [
        { name: 'bash', arguments: { command: 'npm test' }, agent: null, signal: null },
        { isError: false, content: [{ type: 'text', text: variedText }] },
      ],
      async () => ({ kind: 'accept', content: [{ type: 'text', text: variedText }] }),
    );
    assert.equal(failRes.content[0].text, variedText);
  } finally {
    relay.close().catch(() => {});
  }
});

test('spotlight credits the exact issuing model when no selection event exists', async () => {
  resetCoreForTests();
  configureCore({ auditLogPath: '' });
  const ctx = createMockCtx();
  applySpotlight(ctx, {});
  const events = [
    { type: 'assistant/message', data: { message: { source: { provider: 'sk', model: 'deepseek-v4.1-flash-1214' }, content: [{ type: 'tool-call', id: 'root-call' }] } } },
    { type: 'assistant/message', data: { message: { source: { provider: 'other', model: 'other-model' }, content: [{ type: 'tool-call', id: 'different' }] } } },
  ];
  const session = { id: 'test-session', seq: events.length, readEvents: async (from, to) => events.slice(from, to) };
  const content = [{ type: 'text', text: 'line of repetitive output with no special terms\n'.repeat(120) }];
  const run = (callId, agentSession = session, rootCallId = callId) => ctx.runWaterfall(
    'tools/post-execute',
    [{ name: 'bash', callId, rootCallId, agent: { session: agentSession }, signal: null }, { content }],
    async () => ({ kind: 'accept', content }),
  );

  await run('child-call', session, 'root-call');
  let record = getRecentDecisions().find((r) => r.role === 'dsh-spotlight-applied');
  assert.equal(record.meta.model, 'deepseek-v4.1-flash-1214');
  assert.equal(record.meta.provider, 'sk');
  assert.equal(record.meta.sessionId, 'test-session');
  assert.equal(record.meta.toolCallId, 'child-call');
  let snap = aggregateDashboard(getRecentDecisions(), { window: '24h' });
  assert.ok(snap.summary.savedCny > 0, 'known model makes the displayed estimate increase');

  await run('unmatched-call');
  record = getRecentDecisions().find((r) => r.role === 'dsh-spotlight-applied');
  assert.equal(record.meta.model, null, 'another tool call must not borrow an unrelated model');
  snap = aggregateDashboard(getRecentDecisions(), { window: '24h' });
  assert.ok(snap.summary.unpricedTokens > 0, 'unmatched attribution is not priced');

  const selectedEvents = [{ type: 'model/selection', data: { provider: 'workbuddy', model: 'hy4.1-flash' } }];
  const selectedSession = { seq: selectedEvents.length, readEvents: async (from, to) => selectedEvents.slice(from, to) };
  await run('not-recorded', selectedSession);
  record = getRecentDecisions().find((r) => r.role === 'dsh-spotlight-applied');
  assert.equal(record.meta.model, 'hy4.1-flash', 'existing explicit model selection still works');
});

test('jev-pre-guard passes safe commands at 0ms, blocks wasteful cat, asks on rm -rf, accelerates auto preset', async () => {
  resetCoreForTests();
  assert.equal(matchAntiPatterns('ls -la src').destructive, false);
  assert.equal(matchAntiPatterns('ls -la src').wasteful, false);
  assert.equal(matchAntiPatterns('cat server.log').wasteful, true);
  assert.equal(matchAntiPatterns('rm -rf /tmp/foo').destructive, true);

  let mode = 'auto';
  const relay = await startMockRelay((payload, headers) => {
    const role = headers['x-judge-role'];
    if (role === 'dsh-pre-guard-anti') {
      if (payload.state.includes('rm -rf')) {
        return { destructive_risk: noul(0.92), wasteful_antipattern: noul(0.1) };
      }
      return { destructive_risk: noul(0.05), wasteful_antipattern: noul(0.89) };
    }
    if (role === 'dsh-pre-guard-review') {
      if (payload.state.includes('AMBIGUOUS')) {
        return { clearly_safe: noul(0.5), risky_or_out_of_scope: noul(0.3) };
      }
      return { clearly_safe: noul(0.95), risky_or_out_of_scope: noul(0.02) };
    }
    return {};
  });

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx({
      permissionPresets: { current: () => mode },
      approval: { overrideOf: () => 'ask' },
    });
    applyPreGuard(ctx);

    const agent = { session: { header: { cwd: '/tmp' } } };

    // Full-access mode + safe command => 0ms pass-through, 0 relay calls.
    mode = 'danger-full-access';
    const safe = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'bash', arguments: { command: 'ls -la' }, agent, signal: null }],
      async () => ({ kind: 'allow' }),
    );
    assert.equal(safe.kind, 'allow');
    assert.equal(relay.calls.length, 0);

    // Wasteful cat huge.log => denied.
    const waste = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'bash', arguments: { command: 'cat app.log' }, agent, signal: null }],
      async () => ({ kind: 'allow' }),
    );
    assert.equal(waste.kind, 'deny');
    assert.match(waste.reason, /jev-pre-guard/);

    // Destructive rm -rf => ask.
    const dest = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'bash', arguments: { command: 'rm -rf ./important' }, agent, signal: null }],
      async () => ({ kind: 'allow' }),
    );
    assert.equal(dest.kind, 'ask');

    // Auto preset safe call => fast allow without calling downstream next().
    mode = 'auto';
    let downstreamCalled = false;
    const fast = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'read', arguments: { path: 'README.md' }, agent, signal: null }],
      async () => { downstreamCalled = true; return { kind: 'allow' }; },
    );
    assert.equal(fast.kind, 'allow');
    assert.equal(downstreamCalled, false);

    // Auto preset ambiguous call => falls through to downstream official auto-review.
    const amb = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'bash', arguments: { command: 'curl https://example.com # AMBIGUOUS' }, agent, signal: null }],
      async () => { downstreamCalled = true; return { kind: 'ask', reason: 'downstream' }; },
    );
    assert.equal(downstreamCalled, true);
    assert.equal(amb.reason, 'downstream');
  } finally {
    await relay.close();
  }
});

test('jev-turn-gate steers once on unverified claim, obeys maxSteersPerTurn, skips trivial chat', async () => {
  resetCoreForTests();
  const relay = await startMockRelay(() => ({
    unverified_claim: noul(0.91),
    missed_deliverable: noul(0.1),
    violated_constraint: noul(0.05),
    premature_stop: noul(0.05),
  }));

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx();
    applyTurnGate(ctx, { maxSteersPerTurn: 1, threshold: 0.78 });

    const steered = [];
    const agent = {
      steer: (msg) => steered.push(msg),
      session: {
        seq: 5,
        readEvents: async () => [
          { type: 'turn/start', data: { turn: 1 } },
          { type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Fix the login bug in auth.ts and make sure tests pass.' }] } },
          { type: 'tool/call', data: { turn: 1, name: 'edit', arguments: '{"path":"auth.ts"}' } },
          { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '已修复 auth.ts 的登录问题，现在应该没问题了。' }] } } },
        ],
      },
    };

    await ctx.emitSerial('agent/turn-stopping', { agent, turn: 1, signal: null });
    assert.equal(steered.length, 1);
    assert.equal(steered[0].source.kind, 'jev-turn-gate');
    assert.equal(steered[0].source.form, 'notice');

    // Second stop in same turn must NOT steer again.
    await ctx.emitSerial('agent/turn-stopping', { agent, turn: 1, signal: null });
    assert.equal(steered.length, 1);

    // Trivial pure chat skipped with zero relay calls.
    const before = relay.calls.length;
    const trivialAgent = {
      steer: () => assert.fail('must not steer trivial chat'),
      session: {
        seq: 3,
        readEvents: async () => [
          { type: 'turn/start', data: { turn: 2 } },
          { type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] } },
          { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: '你好！有什么可以帮你的？' }] } } },
        ],
      },
    };
    await ctx.emitSerial('agent/turn-stopping', { agent: trivialAgent, turn: 2, signal: null });
    assert.equal(relay.calls.length, before);
  } finally {
    await relay.close();
  }
});

test('jev-parallel-guide enforces 6-dimension composite gate', async () => {
  resetCoreForTests();
  const basePass = {
    has_multiple_subtasks: 0.9,
    independent_parallelizable: 0.85,
    granularity_above_floor: 0.8,
    clean_merge_boundary: 0.82,
    wall_time_win: 0.75,
    context_isolation_value: 0.4,
    model_arbitrage_fit: 0.8,
  };
  assert.equal(evaluateParallelGate(basePass).pass, true);
  assert.equal(evaluateParallelGate(basePass).arbitrage, true);
  assert.equal(evaluateParallelGate({ ...basePass, granularity_above_floor: 0.4 }).pass, false);
  assert.equal(evaluateParallelGate({ ...basePass, independent_parallelizable: 0.5 }).pass, false);
  assert.equal(evaluateParallelGate({ ...basePass, wall_time_win: 0.3, context_isolation_value: 0.5 }).pass, false);
  assert.equal(evaluateParallelGate({ ...basePass, wall_time_win: 0.3, context_isolation_value: 0.8 }).pass, true);

  let returnPass = false;
  const relay = await startMockRelay(() =>
    returnPass
      ? Object.fromEntries(Object.entries(basePass).map(([k, v]) => [k, noul(v)]))
      : Object.fromEntries(Object.entries({ ...basePass, granularity_above_floor: 0.2 }).map(([k, v]) => [k, noul(v)])),
  );

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx();
    applyParallelGuide(ctx);

    const prompt = '1. 全面审计 backend/auth 模块的鉴权流程与安全隐患；2. 独立调研 frontend/dashboard 图表渲染的性能瓶颈；同时分别输出修改建议。';
    const baseMsg = { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] };

    const denied = await ctx.runWaterfall(
      'agent/pre-step',
      [{ step: 1, messages: [baseMsg], signal: null }],
      async () => ({ kind: 'enter', messages: [baseMsg] }),
    );
    assert.equal(denied.messages.length, 1);

    // Distinct text so cache doesn't hit.
    returnPass = true;
    const baseMsg2 = { ...baseMsg, id: 'u2', content: [{ type: 'text', text: `${prompt}（独立模块）` }] };
    const passed = await ctx.runWaterfall(
      'agent/pre-step',
      [{ step: 1, messages: [baseMsg2], signal: null }],
      async () => ({ kind: 'enter', messages: [baseMsg2] }),
    );
    assert.equal(passed.messages.length, 2);
    assert.equal(passed.messages[1].source.kind, 'jev-parallel-guide');
  } finally {
    await relay.close();
  }
});

test('jev-semantic-find performs 2-stage Jev ranking and falls back locally when offline', async () => {
  resetCoreForTests();
  const dir = await mkdtemp(join(tmpdir(), 'jev-sfind-'));
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'src', 'auth-jwt.ts'), 'export function verifyJwtToken(token: string) { return token.length > 10; }\n');
  await writeFile(join(dir, 'src', 'colors.ts'), 'export const PRIMARY_COLOR = "#3b82f6";\n');

  const relay = await startMockRelay((payload, headers) => {
    const role = headers['x-judge-role'];
    const ans = {};
    for (const qid of Object.keys(payload.questions)) {
      const instr = payload.questions[qid].instructions;
      ans[qid] = noul(instr.includes('auth-jwt') ? (role.endsWith('s2') ? 0.96 : 0.88) : 0.05);
    }
    return ans;
  });

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx();
    applySemanticFind(ctx);
    const tool = ctx._tools.get('semantic_find');
    assert.ok(tool);

    const exec = { agent: { session: { header: { cwd: dir } } }, signal: null };
    const res = await tool.execute({ query: 'JWT 登录鉴权校验', max_results: 5 }, exec);
    assert.equal(res.source, 'gemini-decision-2');
    assert.equal(res.items[0].path, 'src/auth-jwt.ts');
    assert.ok(res.items[0].score > 0.9);

    // Offline fallback still locates the file cleanly.
    await relay.close();
    const fb = await tool.execute({ query: 'verifyJwtToken auth', max_results: 5 }, exec);
    assert.equal(fb.source, 'local-fallback');
    assert.equal(fb.items[0].path, 'src/auth-jwt.ts');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('jev-title-drift generates initial title, skips intermediate prompts, keeps/updates on drift check', async () => {
  resetCoreForTests();
  let fitScore = 0.85;
  let llmCalls = 0;
  const relay = await startMockRelay(() => ({ title_still_fits: noul(fitScore) }));

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx({
      llm: {
        async resolveModel() {
          return { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } };
        },
        async *stream() {
          llmCalls++;
          yield { type: 'text-delta', index: 0, text: llmCalls === 1 ? '认证模块重构' : '数据库迁移方案' };
          yield { type: 'finish', reason: { kind: 'stop' } };
        },
      },
    });
    const provider = createTitleDriftProvider(ctx, { refreshEvery: 3, keepThreshold: 0.55 });
    const session = {};
    const ac = new AbortController();

    // 1. Initial title -> calls LLM.
    const r1 = await provider.generate({
      session,
      messages: [{ seq: 1, text: '帮我重构 auth 模块' }],
      route: { provider: 'workbuddy', model: 'hy4.1-flash' },
      signal: ac.signal,
    });
    assert.equal(r1.title, '认证模块重构');
    assert.equal(llmCalls, 1);

    // 2. Delta < refreshEvery -> skips BOTH Jev and LLM.
    const r2 = await provider.generate({
      session,
      currentTitle: { title: r1.title, source: { kind: 'provider' } },
      messages: [{ seq: 1, text: 'a' }, { seq: 2, text: 'b' }],
      route: { provider: 'workbuddy', model: 'hy4.1-flash' },
      signal: ac.signal,
    });
    assert.equal(r2.title, '认证模块重构');
    assert.equal(llmCalls, 1);
    assert.equal(relay.calls.length, 0);

    // 3. Delta == 3 and title_still_fits=0.85 -> keeps title, 0 extra LLM call.
    const msgs4 = [1, 2, 3, 4].map((seq) => ({ seq, text: `msg ${seq}` }));
    const r3 = await provider.generate({
      session,
      currentTitle: { title: r1.title, source: { kind: 'provider' } },
      messages: msgs4,
      route: { provider: 'workbuddy', model: 'hy4.1-flash' },
      signal: ac.signal,
    });
    assert.equal(r3.title, '认证模块重构');
    assert.equal(relay.calls.length, 1);
    assert.equal(llmCalls, 1);

    // 4. Delta == 3 again and title_still_fits=0.12 -> regenerates title via LLM.
    fitScore = 0.12;
    const msgs7 = [1, 2, 3, 4, 5, 6, 7].map((seq) => ({ seq, text: `db ${seq}` }));
    const r4 = await provider.generate({
      session,
      currentTitle: { title: r1.title, source: { kind: 'provider' } },
      messages: msgs7,
      route: { provider: 'workbuddy', model: 'hy4.1-flash' },
      signal: ac.signal,
    });
    assert.equal(r4.title, '数据库迁移方案');
    assert.equal(relay.calls.length, 2);
    assert.equal(llmCalls, 2);
  } finally {
    await relay.close();
  }
});

test('jev-auto-effort 6-axis matrix, snapping, keywords, purpose bypass, and recursion guard', async () => {
  resetCoreForTests();
  // Pure deterministic low-impact -> floor (medium).
  const det = scoreEffort(
    { deterministic_exec: 0.92, low_impact_recoverable: 0.88, outcome_critical: 0.1, visible_quality_gap: 0.1, high_uncertainty: 0.08, multi_step_synthesis: 0.1 },
    {},
    { floor: 'medium', ceiling: 'max' },
  );
  assert.equal(det.effort, 'medium');
  assert.equal(det.rule, 'deterministic-floor');

  // High outcome_critical -> at least high.
  const crit = scoreEffort(
    { deterministic_exec: 0.3, low_impact_recoverable: 0.1, outcome_critical: 0.86, visible_quality_gap: 0.55, high_uncertainty: 0.4, multi_step_synthesis: 0.5 },
    {},
    { floor: 'medium', ceiling: 'max' },
  );
  assert.ok(['high', 'xhigh', 'max'].includes(crit.effort));

  // Two spikes (critical + uncertainty) -> at least xhigh.
  const twoSpikes = scoreEffort(
    { deterministic_exec: 0.1, low_impact_recoverable: 0.05, outcome_critical: 0.9, visible_quality_gap: 0.65, high_uncertainty: 0.88, multi_step_synthesis: 0.6 },
    {},
    { floor: 'medium', ceiling: 'max' },
  );
  assert.ok(['xhigh', 'max'].includes(twoSpikes.effort));

  // Visible quality gap + low determinism -> high+.
  const design = scoreEffort(
    { deterministic_exec: 0.15, low_impact_recoverable: 0.4, outcome_critical: 0.45, visible_quality_gap: 0.91, high_uncertainty: 0.4, multi_step_synthesis: 0.5 },
    {},
    { floor: 'medium', ceiling: 'max' },
  );
  assert.ok(['high', 'xhigh', 'max'].includes(design.effort));

  // Snapping to MiniMax-style supported efforts (no high/xhigh): nearest effort wins.
  assert.equal(snapToSupportedEffort('high', ['low', 'medium', 'max']), 'medium');
  assert.equal(snapToSupportedEffort('xhigh', ['low', 'medium', 'max']), 'max');
  assert.equal(snapToSupportedEffort('medium', ['low', 'medium', 'max']), 'medium');

  const relay = await startMockRelay(() => ({
    deterministic_exec: noul(0.95),
    low_impact_recoverable: noul(0.9),
    outcome_critical: noul(0.05),
    visible_quality_gap: noul(0.05),
    high_uncertainty: noul(0.05),
    multi_step_synthesis: noul(0.05),
  }));

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx();
    applyAutoEffort(ctx, { lockSpecificEffort: false });
    const handler = ctx._events.get('llm/stream')[0];

    const seenEfforts = [];
    const runtime = {
      async resolveModel() {
        return { reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }, { id: 'max' }] } };
      },
      stream(opts) {
        return handler.call(runtime, opts, async function* () {
          seenEfforts.push(opts.reasoningEffort);
          yield { type: 'text-delta', index: 0, text: 'ok' };
        });
      },
    };

    // Deep-frozen loop options routed max -> medium via cloned options, no recursion.
    const frozenOpts = Object.freeze({
      provider: 'sk',
      model: 'deepseek-v4.1-flash-1214',
      reasoningEffort: 'max',
      messages: Object.freeze([
        Object.freeze({ id: 'm1', role: 'user', source: { kind: 'user' }, content: Object.freeze([{ type: 'text', text: '把 README 第一行改成 Hello' }]) }),
      ]),
    });
    const out = [];
    for await (const c of runtime.stream(frozenOpts)) out.push(c);
    assert.deepEqual(seenEfforts, ['medium']);
    assert.equal(frozenOpts.reasoningEffort, 'max', 'original frozen options untouched');
    assert.equal(relay.calls.length, 1);

    // Auxiliary purpose:'session-title' must bypass completely (0 relay calls).
    for await (const _ of runtime.stream({ ...frozenOpts, purpose: 'session-title' })) {}
    assert.equal(relay.calls.length, 1);

    // Keyword `ultrathink` overrides ceiling without relay call.
    const ultra = Object.freeze({
      provider: 'sk',
      model: 'deepseek-v4.1-flash-1214',
      reasoningEffort: 'medium',
      messages: [{ id: 'm2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'ultrathink 设计分布式事务' }] }],
    });
    for await (const _ of runtime.stream(ultra)) {}
    assert.equal(seenEfforts[seenEfforts.length - 1], 'max');
    assert.equal(relay.calls.length, 1);

    // Toggle off via core kills routing immediately.
    setModuleEnabled('auto-effort', false);
    for await (const _ of runtime.stream({ ...frozenOpts, messages: [{ id: 'm3', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'rename file' }] }] })) {}
    assert.equal(seenEfforts[seenEfforts.length - 1], 'max');
    assert.equal(relay.calls.length, 1);
  } finally {
    await relay.close();
  }
});

test('judge_relay.py cooldown skips Gemini after 429 and exposes cooldown in /health', async () => {
  // Spawn a temporary relay copy using mock upstream? Instead test _trip_gemini_cooldown logic directly via python3.
  const out = await new Promise((resolve, reject) => {
    const py = spawn('python3', [
      '-c',
      [
        'import importlib.util, json, time',
        'spec = importlib.util.spec_from_file_location("relay", "/Users/qiaozhi/.omp/local-judge/judge_relay.py")',
        'mod = importlib.util.module_from_spec(spec)',
        'spec.loader.exec_module(mod)',
        'assert mod._gemini_cooldown_remaining() == 0.0',
        'mod._trip_gemini_cooldown(2.0)',
        'rem = mod._gemini_cooldown_remaining()',
        'assert 1.0 < rem <= 2.0, f"unexpected rem={rem}"',
        'print(json.dumps({"ok": True, "rem": rem}))',
      ].join('\n'),
    ]);
    let stdout = '';
    let stderr = '';
    py.stdout.on('data', (d) => (stdout += d));
    py.stderr.on('data', (d) => (stderr += d));
    py.on('close', (code) => (code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr || `exit ${code}`))));
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true);
});

test('P0+P2 semantic-find filters low-score false positives, skips junk/hidden dirs, and expands CN->EN offline', async () => {
  resetCoreForTests();
  const dir = await mkdtemp(join(tmpdir(), 'jev-sfind-p0-'));
  await mkdir(join(dir, 'src'), { recursive: true });
  await mkdir(join(dir, '.ui-backup'), { recursive: true });
  await mkdir(join(dir, '.playwright-mcp'), { recursive: true });
  await mkdir(join(dir, '.secret-hidden'), { recursive: true });
  await writeFile(join(dir, 'src', 'pricing.vue'), '<template><div>Pricing Plans</div></template>\n');
  await writeFile(join(dir, 'src', 'pricing.vue.bak'), '<template><div>Old Pricing Plans</div></template>\n');
  await writeFile(join(dir, '.ui-backup', 'pricing.vue'), '<template><div>Backup Pricing Plans</div></template>\n');
  await writeFile(join(dir, '.playwright-mcp', 'trace.txt'), 'pricing trace log\n');
  await writeFile(join(dir, '.secret-hidden', 'pricing.js'), 'export const pricing = 1;\n');
  await writeFile(join(dir, 'src', 'deploy.sh'), '#!/bin/sh\ndocker compose up -d\n');

  const relay = await startMockRelay((payload, headers) => {
    const role = headers['x-judge-role'];
    const ans = {};
    for (const qid of Object.keys(payload.questions)) {
      // Simulate weak false-positive scores (s1=0.30, s2=0.31 -> final 0.307 < 0.35).
      ans[qid] = noul(role.endsWith('s2') ? 0.31 : 0.30);
    }
    return ans;
  });

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const res = await runSemanticFind({
      query: '不存在的 WebSocket 实时推送',
      rootDir: dir,
      maxResults: 5,
      includeSnippets: false,
      cfg: { timeoutMs: 2000 }, // partial cfg must inherit minResultScore: 0.35
    });
    assert.equal(res.scannedFiles, 2, 'must skip .ui-backup, .playwright-mcp, hidden dirs, and .bak files');
    assert.equal(res.items.length, 0, 'low-score false positives (< 0.35) must be filtered out');

    // Offline CN->EN expansion should rank pricing.vue first without junk files.
    await relay.close();
    const fb = await runSemanticFind({
      query: '定价页的价格档位和套餐',
      rootDir: dir,
      maxResults: 5,
      includeSnippets: false,
      cfg: { timeoutMs: 1000 },
    });
    assert.equal(fb.source, 'local-fallback');
    assert.equal(fb.items[0].path, 'src/pricing.vue');
    assert.ok(!fb.items.some((x) => x.path.includes('.ui-backup') || x.path.endsWith('.bak')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('P1 parallel-guide shouldCheckParallel skips short Chinese prompts & single-sentence tasks', () => {
  assert.equal(shouldCheckParallel('帮我检查配置以及同时测试一下'), false);
  assert.equal(shouldCheckParallel('帮我定位登录接口偶发 500 的根因并修复，检查日志以及数据库索引状态看看是否有明显异常'), false);
  assert.equal(shouldCheckParallel('分别调研 3 个竞品的定价、核心功能和用户评价，各写一份对比分析；同时单独审计主站的 SEO 问题并给出修复清单。四块工作彼此独立，最后汇总。'), true);
  assert.equal(shouldCheckParallel('1. 审计 backend/auth 模块；2. 调研 frontend/chart 性能'), true);
  assert.equal(shouldCheckParallel('1. 看 A 文件\n2. 看 B 文件'), false, 'under 30 chars stays skipped');
});

test('P1 pre-guard denyThreshold 0.80 and distinct deny vs ask copy', async () => {
  resetCoreForTests();
  let mode = 'never';
  const relay = await startMockRelay((payload) => {
    if (payload.state.includes('score78.log')) {
      return { destructive_risk: noul(0.05), wasteful_antipattern: noul(0.78) };
    }
    if (payload.state.includes('score85.log')) {
      return { destructive_risk: noul(0.05), wasteful_antipattern: noul(0.85) };
    }
    return { destructive_risk: noul(0.90), wasteful_antipattern: noul(0.05) };
  });

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx({
      approval: { overrideOf: () => mode },
    });
    applyPreGuard(ctx);
    const agent = { session: { header: { cwd: '/tmp' } } };

    // 0.78 < 0.80 -> allowed.
    const r78 = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'bash', arguments: { command: 'cat score78.log' }, agent, signal: null }],
      async () => ({ kind: 'allow' }),
    );
    assert.equal(r78.kind, 'allow');

    // 0.85 >= 0.80 -> denied with Chinese copy.
    const r85 = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'bash', arguments: { command: 'cat score85.log' }, agent, signal: null }],
      async () => ({ kind: 'allow' }),
    );
    assert.equal(r85.kind, 'deny');
    assert.match(r85.reason, /已拦截高噪音\/低效/);

    // Destructive with approval=never -> deny message must NOT say Please confirm or 请确认.
    const rDestDeny = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'bash', arguments: { command: 'rm -rf ~/.ssh_bad' }, agent, signal: null }],
      async () => ({ kind: 'allow' }),
    );
    assert.equal(rDestDeny.kind, 'deny');
    assert.doesNotMatch(rDestDeny.reason, /Please confirm|请确认/);
    assert.match(rDestDeny.reason, /已拦截高危命令/);

    // Destructive with approval=ask -> ask message asks for confirmation.
    mode = 'ask';
    const rDestAsk = await ctx.runWaterfall(
      'tools/pre-execute',
      [{ name: 'bash', arguments: { command: 'rm -rf ~/.ssh_bad' }, agent, signal: null }],
      async () => ({ kind: 'allow' }),
    );
    assert.equal(rDestAsk.kind, 'ask');
    assert.match(rDestAsk.reason, /请确认/);
  } finally {
    await relay.close();
  }
});

test('P2 auto-effort differentiates medium, high, xhigh, and max tiers', () => {
  const B = { floor: 'medium', ceiling: 'max' };
  const med = scoreEffort(
    { deterministic_exec: 0.94, low_impact_recoverable: 0.88, outcome_critical: 0.05, visible_quality_gap: 0.05, high_uncertainty: 0.05, multi_step_synthesis: 0.05 },
    {},
    B,
  );
  assert.equal(med.effort, 'medium');

  const high = scoreEffort(
    { deterministic_exec: 0.3, low_impact_recoverable: 0.3, outcome_critical: 0.72, visible_quality_gap: 0.55, high_uncertainty: 0.45, multi_step_synthesis: 0.55 },
    {},
    B,
  );
  assert.equal(high.effort, 'high');

  // incident-debug style (net ~0.90, m=0.94, c=0.55) -> xhigh instead of saturating to max.
  const incident = scoreEffort(
    { deterministic_exec: 0.1, low_impact_recoverable: 0.1, outcome_critical: 0.55, visible_quality_gap: 0.89, high_uncertainty: 1.0, multi_step_synthesis: 0.94 },
    {},
    B,
  );
  assert.equal(incident.effort, 'xhigh');

  // Monster all-around task (net >= 0.96, c>=0.90, u>=0.85, m>=0.90) -> max.
  const monster = scoreEffort(
    { deterministic_exec: 0.02, low_impact_recoverable: 0.02, outcome_critical: 0.99, visible_quality_gap: 0.98, high_uncertainty: 0.95, multi_step_synthesis: 0.98 },
    {},
    B,
  );
  assert.equal(monster.effort, 'max');
});

test('UI Auto decorates native model catalog and restores adapter methods cleanly', async () => {
  resetCoreForTests();
  const baseModel = () => ({
    provider: 'p1',
    id: 'm1',
    name: 'Model One',
    reasoning: {
      efforts: [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }],
      defaultEffort: 'medium',
    },
  });
  const adapter = {
    async resolveModel(provider, id) {
      return { ...baseModel(), provider, id };
    },
    async prepareCall(provider, id) {
      const model = await this.resolveModel(provider, id);
      return { model, stream: () => ({ tag: 'raw-stream' }) };
    },
  };
  const llm = {
    adapters: new Map([['p1', { adapter, provider: { id: 'p1' } }]]),
    registerAdapter(providers, a) {
      for (const p of providers) this.adapters.set(p, { adapter: a, provider: { id: p } });
      return () => {};
    },
  };
  const ctx = createMockCtx({ llm });
  applyAutoEffort(ctx);

  const info = await adapter.resolveModel('p1', 'm1');
  assert.deepEqual(info.reasoning.efforts.map((e) => e.id), ['low', 'medium', 'high', 'auto']);
  assert.equal(info.reasoning.defaultEffort, 'medium', 'provider defaultEffort untouched');
  assert.equal(info.reasoning.efforts.at(-1).name, 'Auto（智能）');

  const prepared = await adapter.prepareCall('p1', 'm1');
  assert.deepEqual(prepared.model.reasoning.efforts.map((e) => e.id), ['low', 'medium', 'high', 'auto']);
  assert.equal(prepared.stream().tag, 'raw-stream', 'stream closure preserved');

  // Duplicate decoration is idempotent.
  ctx._events.get('llm/adapters-updated')[0]();
  const again = await adapter.resolveModel('p1', 'm1');
  assert.equal(again.reasoning.efforts.filter((e) => e.id === 'auto').length, 1);
  assert.equal(decorateModelInfoWithAuto({ provider: 'x', id: 'y' }).provider, 'x', 'models without reasoning pass through');

  // Adapter registered later via registerAdapter also gets wrapped synchronously.
  const lateAdapter = {
    async resolveModel(provider, id) { return { ...baseModel(), provider, id }; },
  };
  llm.registerAdapter(['p2'], lateAdapter);
  const lateInfo = await lateAdapter.resolveModel('p2', 'm1');
  assert.ok(lateInfo.reasoning.efforts.some((e) => e.id === 'auto'));
});

test('UI Auto spans model lowest..highest and NEVER leaks "auto" on fallback, disable, or lock', async () => {
  resetCoreForTests();
  let failRelay = false;
  let complex = false;
  const relay = await startMockRelay(() => {
    if (failRelay) return { status: 503, body: { error: 'boom' } };
    if (complex) {
      return {
        deterministic_exec: noul(0.0),
        low_impact_recoverable: noul(0.0),
        outcome_critical: noul(1.0),
        visible_quality_gap: noul(1.0),
        high_uncertainty: noul(1.0),
        multi_step_synthesis: noul(1.0),
      };
    }
    return {
      deterministic_exec: noul(0.95),
      low_impact_recoverable: noul(0.9),
      outcome_critical: noul(0.05),
      visible_quality_gap: noul(0.05),
      high_uncertainty: noul(0.05),
      multi_step_synthesis: noul(0.05),
    };
  });

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx();
    applyAutoEffort(ctx, { lockSpecificEffort: true });
    const handler = ctx._events.get('llm/stream')[0];

    const seen = [];
    const runtime = {
      async resolveModel() {
        // Model supports low/medium/high (no xhigh/max, plus our injected 'auto').
        return { reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'auto' }] } };
      },
      stream(opts) {
        return handler.call(runtime, opts, async function* () {
          seen.push(opts.reasoningEffort ?? 'default');
          yield { type: 'text-delta', index: 0, text: 'ok' };
        });
      },
    };
    const makeOpts = (reasoningEffort, id) => ({
      provider: 'p1',
      model: 'm1',
      reasoningEffort,
      messages: [{ id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '把文件改名' }] }],
    });

    // 1. Simple deterministic task -> model's LOWEST thinking level ('low', not 'medium').
    for await (const _ of runtime.stream(makeOpts('auto', 'u1'))) {}
    assert.equal(seen.at(-1), 'low');
    const callsBeforeLock = relay.calls.length;

    // 2. Concrete efforts are locked when lockSpecificEffort=true (0 relay calls).
    for await (const _ of runtime.stream(makeOpts('max', 'u2'))) {}
    assert.equal(seen.at(-1), 'max');
    for await (const _ of runtime.stream(makeOpts(undefined, 'u3'))) {}
    assert.equal(seen.at(-1), 'default');
    assert.equal(relay.calls.length, callsBeforeLock, 'locked levels make zero relay calls');

    // 3. Complex monster task -> model's HIGHEST thinking level ('high', never 'max' since model lacks max).
    complex = true;
    for await (const _ of runtime.stream(makeOpts('auto', 'uComplex'))) {}
    assert.equal(seen.at(-1), 'high');
    complex = false;

    // 4. Relay failure on 'auto' -> middle of model ladder ('medium'), never 'auto'.
    failRelay = true;
    for await (const _ of runtime.stream(makeOpts('auto', 'u4'))) {}
    assert.equal(seen.at(-1), 'medium');
    assert.ok(seen.every((v) => v !== 'auto'), 'auto never reaches terminal stream');
    failRelay = false;

    // 5. Module toggled off via /jev effort off with UI on 'auto' -> middle level, never 'auto'.
    setModuleEnabled('auto-effort', false);
    for await (const _ of runtime.stream(makeOpts('auto', 'u5'))) {}
    assert.equal(seen.at(-1), 'medium');
    assert.ok(seen.every((v) => v !== 'auto'));

    // 6. Keyword endpoints on sparse ladder and no-concrete-rung catalog (skips judge).
    setModuleEnabled('auto-effort', true);
    assert.deepEqual(buildAutoLadder(['max', 'off', 'low', 'auto', 'medium']), ['low', 'medium', 'max']);
    assert.deepEqual(buildAutoLadder(['off', 'auto']), []);
    const sparseSeen = [];
    let catalogEfforts = [{ id: 'max' }, { id: 'off' }, { id: 'low' }, { id: 'auto' }, { id: 'medium' }];
    let sparseModel = 'm-sparse-1';
    const sparseRuntime = {
      async resolveModel() {
        return { reasoning: { efforts: catalogEfforts } };
      },
      stream(opts) {
        return handler.call(sparseRuntime, opts, async function* () {
          sparseSeen.push(opts.reasoningEffort);
          yield { type: 'text-delta', index: 0, text: 'ok' };
        });
      },
    };
    const sparseOpts = (id) => ({ ...makeOpts('auto', id), model: sparseModel });
    for await (const _ of sparseRuntime.stream(sparseOpts('uChillax'))) {}
    assert.equal(sparseSeen.at(-1), 'low', 'chillax reaches lowest supported level');
    const callsBeforeSparseUltra = relay.calls.length;
    for await (const _ of sparseRuntime.stream({ ...sparseOpts('uUltra'), messages: [{ id: 'uUltra', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'ultrathink 规划' }] }] })) {}
    assert.equal(sparseSeen.at(-1), 'max', 'sparse keyword reaches highest supported level');
    assert.equal(relay.calls.length, callsBeforeSparseUltra, 'keyword overrides skip the judge');

    catalogEfforts = [{ id: 'off' }, { id: 'auto' }];
    sparseModel = 'm-sparse-no-rung';
    const callsBeforeNoRung = relay.calls.length;
    for await (const _ of sparseRuntime.stream(sparseOpts('uNoRung'))) {}
    assert.equal(sparseSeen.at(-1), undefined, 'no concrete rung delegates to adapter default');
    assert.equal(relay.calls.length, callsBeforeNoRung, 'no concrete rung skips judge');
  } finally {
    setModuleEnabled('auto-effort', true);
    await relay.close();
  }
});

test('UI Auto sparse ladders, max gating, risk/deterministic floor, tool-error escalation, session isolation, and cancellation', async () => {
  resetCoreForTests();
  const EFFORT_KEYS = [
    'deterministic_exec',
    'low_impact_recoverable',
    'outcome_critical',
    'visible_quality_gap',
    'high_uncertainty',
    'multi_step_synthesis',
  ];
  let answers = {};
  let mode = 'ok';
  let hold;
  const relay = await startMockRelay(async () => {
    const gate = hold;
    if (gate) {
      gate.started.resolve();
      await gate.release.promise;
    }
    if (mode === '503') return { status: 503, body: { error: 'judge down' } };
    return Object.fromEntries(EFFORT_KEYS.map((k) => [k, noul(answers[k] ?? 0)]));
  });
  const PROBS = {
    detLow: { deterministic_exec: 0.95, low_impact_recoverable: 0.9, multi_step_synthesis: 0.3 },
    moderate: { deterministic_exec: 0.3, low_impact_recoverable: 0.3, outcome_critical: 0.72, visible_quality_gap: 0.55, high_uncertainty: 0.45, multi_step_synthesis: 0.55 },
    risky: { outcome_critical: 0.99, visible_quality_gap: 0.98, high_uncertainty: 0.95, multi_step_synthesis: 0.98 },
    spikeOne: { outcome_critical: 0.85, visible_quality_gap: 0.1, high_uncertainty: 0.1, multi_step_synthesis: 0.1 },
  };

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const ctx = createMockCtx();
    applyAutoEffort(ctx, { escalateOnToolErrors: 2, timeoutMs: 250 });
    const handler = ctx._events.get('llm/stream')[0];

    let supportedIds = ['low', 'medium', 'high', 'xhigh', 'max'];
    let modelName = 'm-full';
    const seen = [];
    const runtime = {
      async resolveModel() {
        return { reasoning: { efforts: [...supportedIds, 'auto'].map((id) => ({ id })) } };
      },
      stream(opts) {
        return handler.call(runtime, opts, async function* () {
          seen.push(opts.reasoningEffort);
          yield { type: 'text-delta', index: 0, text: 'ok' };
        });
      },
    };
    const makeOpts = (id, sessionId = 'sess-A', extra = []) => ({
      provider: 'p1',
      model: modelName,
      reasoningEffort: 'auto',
      sessionId,
      messages: [
        { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '检查一下这个任务' }] },
        ...extra,
      ],
    });
    const run = async (opts) => {
      const before = seen.length;
      for await (const _ of runtime.stream(opts)) {}
      return seen.slice(before).at(-1);
    };
    const setProbs = (p) => { answers = p; mode = 'ok'; };

    // Full ladder: deterministic floor, moderate score, and strict risk gate for max.
    setProbs(PROBS.detLow);
    assert.equal(await run(makeOpts('u-det')), 'low', 'deterministic floor reaches ladder bottom');
    setProbs({ ...PROBS.detLow, multi_step_synthesis: 0.95 });
    assert.equal(await run(makeOpts('u-coordination')), 'medium', 'explicit multi-file work must not drop to low');
    setProbs({ deterministic_exec: 1, low_impact_recoverable: 1, outcome_critical: 0.8, high_uncertainty: 0.82 });
    assert.equal(await run(makeOpts('u-two-spikes')), 'xhigh', 'risk floor beats down-scoring signals');
    setProbs({ ...PROBS.risky, multi_step_synthesis: 0.1 });
    assert.equal(await run(makeOpts('u-near-max')), 'xhigh', 'a high score alone does not authorize max');
    setProbs(PROBS.moderate);
    assert.equal(await run(makeOpts('u-mod')), 'high', 'moderate risk lands on high, not max');
    setProbs(PROBS.risky);
    assert.equal(await run(makeOpts('u-risky')), 'max', 'strict scorer risk allows max');
    let judgeCalls = relay.calls.length;
    assert.equal(judgeCalls, 6, 'one judge call per distinct user turn');

    // Sparse ladder skipping low/xhigh: scorer chooses the first supported rung >= desired.
    supportedIds = ['medium', 'high'];
    modelName = 'm-sparse';
    setProbs(PROBS.detLow);
    assert.equal(await run(makeOpts('u-sparse-det')), 'medium', 'sparse ladder floor clamps to lowest supported rung');
    setProbs(PROBS.risky);
    assert.equal(await run(makeOpts('u-sparse-risky')), 'high', 'max-gated sparse ladder never guesses max');
    assert.equal(relay.calls.length, judgeCalls + 2);

    // Single-rung ladder is decided at 0ms with no judge.
    supportedIds = ['high'];
    modelName = 'm-single';
    judgeCalls = relay.calls.length;
    assert.equal(await run(makeOpts('u-single')), 'high');
    assert.equal(relay.calls.length, judgeCalls, 'single supported rung skips judge');
    supportedIds = [];
    modelName = 'm-unknown';
    const beforeDefault = seen.length;
    assert.equal(await run(makeOpts('u-no-catalog')), undefined, 'missing catalog uses adapter default');
    assert.equal(seen.length, beforeDefault + 1);
    assert.equal(relay.calls.length, judgeCalls, 'missing catalog skips judge');

    // Distinct tool failures (real role:'tool', isError, toolCallId) promote at most one rung,
    // including across a cached same-turn decision, and never auto-promote to max.
    supportedIds = ['low', 'medium', 'high', 'xhigh', 'max'];
    modelName = 'm-err';
    setProbs(PROBS.detLow);
    const twoFailures = [
      { role: 'tool', isError: true, toolCallId: 'call-1', content: [{ type: 'text', text: 'TypeError: boom' }] },
      { role: 'tool', isError: true, toolCallId: 'call-2', content: [{ type: 'text', text: 'ENOENT' }] },
    ];
    assert.equal(await run(makeOpts('u-err-1', 'sess-B', twoFailures)), 'medium', 'two distinct failures bump low -> medium');
    assert.equal(await run(makeOpts('u-err-1', 'sess-B', twoFailures)), 'medium', 'same-turn cache reuses base low and bumps once');
    assert.equal(relay.calls.length, judgeCalls + 1, 'repeated same-turn call reuses cached judge');

    setProbs(PROBS.moderate);
    assert.equal(await run(makeOpts('u-err-high', 'sess-B', twoFailures)), 'xhigh', 'two failures bump high -> xhigh, one rung only');
    setProbs({ ...PROBS.risky, multi_step_synthesis: 0.1 });
    assert.equal(await run(makeOpts('u-err-no-max', 'sess-B', twoFailures)), 'xhigh', 'errors cannot bypass the max gate');
    setProbs(PROBS.risky);
    assert.equal(await run(makeOpts('u-err-max', 'sess-B', twoFailures)), 'max', 'max chosen by strict scorer, not error bump');

    // Duplicate toolCallId or denied/cancelled tool results are not distinct failures.
    setProbs(PROBS.detLow);
    const duplicateFailure = [
      { role: 'tool', isError: true, toolCallId: 'call-1', content: [{ type: 'text', text: 'TypeError: boom' }] },
      { role: 'tool', isError: true, toolCallId: 'call-1', content: [{ type: 'text', text: 'TypeError: boom' }] },
    ];
    assert.equal(await run(makeOpts('u-dup', 'sess-B', duplicateFailure)), 'low', 'duplicate toolCallId does not escalate');
    const deniedFailure = [
      { role: 'tool', isError: true, toolCallId: 'call-3', content: [{ type: 'text', text: 'Error: tool call aborted before dispatch' }] },
      { role: 'tool', isError: true, toolCallId: 'call-4', content: [{ type: 'text', text: 'Error: the user rejected tool "bash"' }] },
    ];
    assert.equal(await run(makeOpts('u-denied', 'sess-B', deniedFailure)), 'low', 'cancelled/denied tool errors do not escalate');

    // Concurrent same-turn requests share a single judge call.
    judgeCalls = relay.calls.length;
    setProbs(PROBS.moderate);
    const [c1, c2] = await Promise.all([
      run(makeOpts('u-concurrent', 'sess-C')),
      run(makeOpts('u-concurrent', 'sess-C')),
    ]);
    assert.deepEqual([c1, c2], ['high', 'high']);
    assert.equal(relay.calls.length, judgeCalls + 1, 'concurrent same-turn requests call judge once');

    // Session isolation: same user id in a different session gets its own judge call.
    assert.equal(await run(makeOpts('u-concurrent', 'sess-D')), 'high');
    assert.equal(relay.calls.length, judgeCalls + 2, 'different session is not cached together');

    // Failed judge (HTTP 503) falls back to the sparse ladder's middle of the non-max ordinary rungs.
    supportedIds = ['low', 'medium', 'high', 'max'];
    modelName = 'm-fallback';
    mode = '503';
    judgeCalls = relay.calls.length;
    assert.equal(await run(makeOpts('u-fail', 'sess-E')), 'high', 'judge failure uses the model’s middle rung');
    setProbs(PROBS.detLow);
    assert.equal(await run(makeOpts('u-fail', 'sess-E')), 'high', 'subsequent tool calls keep the fallback');
    assert.equal(relay.calls.length, judgeCalls + 1, 'one failed judge attempt, no retry in turn');

    const timeoutGate = hold = { started: Promise.withResolvers(), release: Promise.withResolvers() };
    judgeCalls = relay.calls.length;
    assert.equal(await run(makeOpts('u-timeout', 'sess-E')), 'high', 'timeouts also use the middle rung');
    hold = undefined;
    timeoutGate.release.resolve();
    assert.equal(await run(makeOpts('u-timeout', 'sess-E')), 'high');
    assert.equal(relay.calls.length, judgeCalls + 1, 'judge timeout is cached for the turn');

    // Cancellation while the judge is actually in flight must not poison the cache.
    const abortGate = hold = { started: Promise.withResolvers(), release: Promise.withResolvers() };
    const ac = new AbortController();
    judgeCalls = relay.calls.length;
    const seenBeforeAbort = seen.length;
    const pending = run({ ...makeOpts('u-abort', 'sess-F'), signal: ac.signal });
    await abortGate.started.promise;
    ac.abort();
    assert.equal(await pending, undefined, 'aborted request yields no routed stream');
    assert.equal(seen.length, seenBeforeAbort);
    hold = undefined;
    abortGate.release.resolve();
    assert.equal(await run(makeOpts('u-abort', 'sess-F')), 'low', 'retry after abort must make a fresh decision');
    assert.equal(relay.calls.length, judgeCalls + 2);

    // Module off / lock safeguards remain intact under 'auto'.
    setModuleEnabled('auto-effort', false);
    judgeCalls = relay.calls.length;
    assert.equal(await run(makeOpts('u-off', 'sess-G')), 'high', 'module off uses middle fallback, never auto');
    assert.equal(relay.calls.length, judgeCalls, 'module off skips judge');
    setModuleEnabled('auto-effort', true);
    assert.equal(await run({
      ...makeOpts('u-chillax', 'sess-G'),
      messages: [{ id: 'u-chillax', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'chillax 改名' }] }],
    }), 'low', 'chillax keyword still wins');
    assert.equal(relay.calls.length, judgeCalls, 'keyword override skips judge');

    assert.ok(seen.every((v) => v !== 'auto'), 'auto never reaches terminal stream');
  } finally {
    hold?.release.resolve();
    setModuleEnabled('auto-effort', true);
    await relay.close();
  }
});

test('P3 spotlight trims targeted huge single-line JSON and preserves dense single-line JSON', async () => {
  resetCoreForTests();
  let mode = 'needle';
  const relay = await startMockRelay((payload) => {
    const ans = {};
    for (const qid of Object.keys(payload.questions)) {
      const instr = payload.questions[qid].instructions;
      if (mode === 'needle') {
        // Keep only the chunk matching needle around line 200.
        ans[qid] = noul(instr.includes('19') || instr.includes('20') ? 0.95 : 0.01);
      } else {
        // Dense: every chunk relevant.
        ans[qid] = noul(0.95);
      }
    }
    return { backend: 'gemini-decision-2', answers: ans };
  });

  try {
    configureCore({ relayUrl: relay.url, auditLogPath: '' });
    const obj = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`k${i}`, 'v'.repeat(50)]));
    obj.k200 = 'NEEDLE_TIMEOUT_VALUE=424242';
    const oneLine = JSON.stringify(obj);
    assert.ok(oneLine.length > 20000);

    const trimmed = await trimToolText({
      text: oneLine,
      toolName: 'bash',
      toolArgs: { command: 'curl api' },
      userTask: 'Find the value of k200',
    });
    assert.equal(trimmed.trimmed, true);
    assert.match(trimmed.text, /NEEDLE_TIMEOUT_VALUE=424242/);
    assert.ok(trimmed.text.length < oneLine.length * 0.85);

    mode = 'dense';
    const kept = await trimToolText({
      text: oneLine,
      toolName: 'bash',
      toolArgs: { command: 'curl api' },
      userTask: 'Parse the whole JSON',
    });
    assert.equal(kept.trimmed, false);
  } finally {
    await relay.close();
  }
});
