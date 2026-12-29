import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { configureCore, resetCoreForTests } from '../src/core/runtime.js';
import { apply as applyRetryGuard } from '../src/retry-guard/index.js';
import { apply as applyResumeGuard, summarizePriorTurn } from '../src/resume-guard/index.js';
import { apply as applyCompactionGuard, extractCompactionFacts } from '../src/compaction-guard/index.js';
import { apply as applyAutoEffort, isTrivialAck } from '../src/auto-effort/index.js';

function noul(p) {
  return { type: 'noul', noul: p };
}

function createMockCtx() {
  const events = new Map();
  return {
    logger: { warn() {}, info() {}, error() {} },
    get() { return undefined; },
    on(name, handler) {
      if (!events.has(name)) events.set(name, []);
      events.get(name).push(handler);
      return () => {};
    },
    effect(fn) { return fn(); },
    _events: events,
    async runWaterfall(name, args, terminal) {
      const handlers = events.get(name) ?? [];
      let idx = 0;
      const next = async () => {
        if (idx >= handlers.length) return terminal();
        const h = handlers[idx++];
        return h(...args, next);
      };
      return next();
    },
  };
}

async function startMockRelay(handler) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/systemone') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body);
      calls.push(payload);
      const result = await handler(payload, calls.length);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ backend: 'gemini-decision-2', latency_ms: 10, answers: result }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, calls, close: () => new Promise((r) => server.close(r)) };
}

test('retry-guard stops permanent failures locally and lets the judge veto futile retries', async () => {
  resetCoreForTests();
  let mode = 'transient';
  const relay = await startMockRelay(() => {
    if (mode === 'futile') return { transient_recoverable: noul(0.05), permanently_futile: noul(0.95) };
    return { transient_recoverable: noul(0.9), permanently_futile: noul(0.05) };
  });
  configureCore({ relayUrl: relay.url, auditLogPath: '' });
  try {
    const ctx = createMockCtx();
    applyRetryGuard(ctx, {});
    const retry = { kind: 'retry' };
    const signal = new AbortController().signal;
    const policy = { mode: 'normal', retryableCodes: ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE'] };

    // Permanent auth failure: no judge call, no retry.
    const auth = await ctx.runWaterfall('agent/request-error', [{ failure: { code: 'AUTH', status: 401, message: 'bad key' }, retryPolicy: policy, signal, provider: 'p', turn: 1, step: 1 }], async () => retry);
    assert.equal(auth, undefined);
    assert.equal(relay.calls.length, 0);

    // Context overflow (status 400) must reach compaction-basic's overflow recovery.
    const overflow = await ctx.runWaterfall('agent/request-error', [{ failure: { code: 'CONTEXT_WINDOW_EXCEEDED', status: 400, message: 'context length exceeded' }, retryPolicy: undefined, signal, provider: 'p', turn: 1, step: 1 }], async () => retry);
    assert.deepEqual(overflow, retry);
    assert.equal(relay.calls.length, 0);

    // Transient failure judged recoverable: default policy still retries.
    const ok = await ctx.runWaterfall('agent/request-error', [{ failure: { code: 'RATE_LIMIT', status: 429, message: '429 too many requests' }, retryPolicy: policy, signal, provider: 'p', turn: 1, step: 1 }], async () => retry);
    assert.deepEqual(ok, retry);
    assert.equal(relay.calls.length, 1);

    // Judge says permanently futile: stop retrying.
    mode = 'futile';
    const blocked = await ctx.runWaterfall('agent/request-error', [{ failure: { code: 'RATE_LIMIT', status: 429, message: '429 quota exhausted' }, retryPolicy: policy, signal, provider: 'p', turn: 2, step: 1 }], async () => retry);
    assert.equal(blocked, undefined);
    assert.equal(relay.calls.length, 2);

    // Aborted signal never retries and never calls the judge.
    const aborted = new AbortController();
    aborted.abort();
    const cancelled = await ctx.runWaterfall('agent/request-error', [{ failure: { code: 'TIMEOUT', message: 'timeout' }, retryPolicy: policy, signal: aborted.signal, provider: 'p', turn: 3, step: 1 }], async () => retry);
    assert.equal(cancelled, undefined);
    assert.equal(relay.calls.length, 2);

    // Per-turn judge budget stops extra judge calls.
    mode = 'transient';
    await ctx.runWaterfall('agent/request-error', [{ failure: { code: 'TIMEOUT', message: 'timeout' }, retryPolicy: policy, signal, provider: 'p', turn: 4, step: 1 }], async () => retry);
    await ctx.runWaterfall('agent/request-error', [{ failure: { code: 'TIMEOUT', message: 'timeout' }, retryPolicy: policy, signal, provider: 'p', turn: 4, step: 1 }], async () => retry);
    const before = relay.calls.length;
    const capped = await ctx.runWaterfall('agent/request-error', [{ failure: { code: 'TIMEOUT', message: 'timeout' }, retryPolicy: policy, signal, provider: 'p', turn: 4, step: 1 }], async () => retry);
    assert.deepEqual(capped, retry, 'over budget delegates to default retry policy');
    assert.equal(relay.calls.length, before, 'no judge call beyond the per-turn budget');
  } finally {
    await relay.close();
  }
});

test('resume-guard injects a resume hint after an abnormal turn end', async () => {
  resetCoreForTests();
  configureCore({ auditLogPath: '' });
  const events = [
    { type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '修复登录 bug' }] } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '正在修改 auth.js' }] } } },
    { type: 'tool/result', data: { message: { toolCallId: 'call-1', isError: true, content: [{ type: 'text', text: 'Error: ENOENT auth.js' }] } } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } } },
  ];
  const session = { seq: events.length, readEvents: async (from, to) => events.slice(from, to) };

  const info = summarizePriorTurn(events, 2);
  assert.equal(info.prevTurn, 1);
  assert.equal(info.kind, 'aborted');
  assert.equal(info.userText, '修复登录 bug');

  const ctx = createMockCtx();
  applyResumeGuard(ctx, {});
  const payload = {
    agent: { session },
    messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续' }] }],
    turn: 2,
    step: 1,
    signal: new AbortController().signal,
  };
  const decision = await ctx.runWaterfall('agent/pre-step', [payload], async () => ({ kind: 'enter', messages: [] }));
  assert.equal(decision.messages.length, 1);
  const text = decision.messages[0].content[0].text;
  assert.match(text, /previous turn \(turn 1\) ended abnormally: aborted/);
  assert.match(text, /修复登录 bug/);

  // Step 2 of the same turn does not inject again.
  const step2 = await ctx.runWaterfall('agent/pre-step', [{ ...payload, step: 2 }], async () => ({ kind: 'enter', messages: [] }));
  assert.equal(step2.messages.length, 0);

  // User aborts the turn but then starts a new topic: no resume hint.
  const fresh = await ctx.runWaterfall('agent/pre-step', [{
    agent: { session },
    messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '换个话题，帮我看看别的' }] }],
    turn: 3,
    step: 1,
    signal: new AbortController().signal,
  }], async () => ({ kind: 'enter', messages: [] }));
  assert.equal(fresh.messages.length, 0, 'aborted turn without a continue request stays quiet');

  // A completed previous turn with a fresh (non-continue) request is not flagged.
  const completed = [
    ...events.slice(0, 3),
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ];
  const session2 = { seq: completed.length, readEvents: async (from, to) => completed.slice(from, to) };
  const decision2 = await ctx.runWaterfall('agent/pre-step', [{
    agent: { session: session2 },
    messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '下一个任务' }] }],
    turn: 2,
    step: 1,
    signal: new AbortController().signal,
  }], async () => ({ kind: 'enter', messages: [] }));
  assert.equal(decision2.messages.length, 0);
});

test('compaction-guard re-injects key facts from the shadowed range after compaction', async () => {
  resetCoreForTests();
  configureCore({ auditLogPath: '' });
  const events = [
    { seq: 0, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '修复登录 bug，不要改数据库' }] } },
    { seq: 1, type: 'tool/call', data: { name: 'edit', arguments: JSON.stringify({ path: 'src/auth.js' }) } },
    { seq: 2, type: 'tool/result', data: { message: { toolCallId: 'c1', isError: true, content: [{ type: 'text', text: 'Error: ENOENT auth.js' }] } } },
    { seq: 3, type: 'compaction/summary', data: { shadowedSeqs: [0, 1, 2], summary: [{ type: 'text', text: 'summary' }] } },
  ];
  const session = { seq: 4, readEvents: async (from, to) => events.slice(from, to) };

  const facts = extractCompactionFacts(events.slice(0, 3));
  assert.match(facts, /不要改数据库/);
  assert.match(facts, /src\/auth\.js/);
  assert.match(facts, /ENOENT/);

  const ctx = createMockCtx();
  applyCompactionGuard(ctx, {});
  const onEvent = ctx._events.get('session/event')[0];
  onEvent(session, events[3]);

  const payload = { agent: { session }, messages: [], turn: 2, step: 1, signal: new AbortController().signal };
  const decision = await ctx.runWaterfall('agent/pre-step', [payload], async () => ({ kind: 'enter', messages: [] }));
  assert.equal(decision.messages.length, 1);
  const text = decision.messages[0].content[0].text;
  assert.match(text, /不要改数据库/);
  assert.match(text, /ENOENT/);
  assert.match(text, /src\/auth\.js/);

  // Injected once only.
  const again = await ctx.runWaterfall('agent/pre-step', [payload], async () => ({ kind: 'enter', messages: [] }));
  assert.equal(again.messages.length, 0);
});

test('auto-effort skips the judge for trivial acknowledgements and reuses the last level', async () => {
  resetCoreForTests();
  assert.equal(isTrivialAck('继续'), true);
  assert.equal(isTrivialAck('好的'), true);
  assert.equal(isTrivialAck('ok'), true);
  assert.equal(isTrivialAck('改一下这个文件'), false);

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
    applyAutoEffort(ctx, { lockSpecificEffort: true });
    const handler = ctx._events.get('llm/stream')[0];
    const seen = [];
    const runtime = {
      async resolveModel() {
        return { reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'xhigh' }, { id: 'max' }] } };
      },
      stream(opts) {
        return handler.call(runtime, opts, async function* () {
          seen.push(opts.reasoningEffort);
          yield { type: 'text-delta', index: 0, text: 'ok' };
        });
      },
    };
    const opts = (id, text, sessionId = 'sess-A') => ({
      provider: 'p1',
      model: 'm1',
      reasoningEffort: 'auto',
      sessionId,
      messages: [{ id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }],
    });

    for await (const _ of runtime.stream(opts('u1', '把文件改名'))) {}
    assert.equal(seen.at(-1), 'low');
    const callsAfterFirst = relay.calls.length;

    for await (const _ of runtime.stream(opts('u2', '继续'))) {}
    assert.equal(seen.at(-1), 'low', 'ack reuses the previous routed level');
    assert.equal(relay.calls.length, callsAfterFirst, 'ack did not call the judge');

    // No remembered level for a fresh session: falls back to the middle level.
    for await (const _ of runtime.stream(opts('u3', '好的', 'sess-new'))) {}
    assert.equal(seen.at(-1), 'high');
    assert.equal(relay.calls.length, callsAfterFirst, 'ack fallback also skips the judge');
  } finally {
    await relay.close();
  }
});
