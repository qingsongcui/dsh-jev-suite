import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, utimes, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';

import { computeTodayUsage } from '../src/dashboard/today-usage.js';
import { desktopModelPrices } from '../src/dashboard/desktop-pricing.js';
import { resolveModelPrice } from '../src/core/pricing.js';
import { createDashboardSnapshotGetter } from '../src/dashboard/service.js';
import { configureCore, resetCoreForTests } from '../src/core/runtime.js';

// Derived from the host's local calendar day so the tests are deterministic in
// any timezone and on any date without pinning UTC offsets.
const NOW = Date.now();
const TODAY_DATE = new Date(NOW);
const DAY_START = new Date(TODAY_DATE.getFullYear(), TODAY_DATE.getMonth(), TODAY_DATE.getDate()).getTime();
const TODAY = DAY_START + Math.min(3_600_000, Math.floor((NOW - DAY_START) / 2));
const LATE_TODAY = Math.max(TODAY + 1, NOW - 60_000);
const YESTERDAY = DAY_START - 3600_000;
const TOMORROW = DAY_START + 24 * 3600_000;

function head(opts = {}) {
  return {
    type: 'session', version: 4,
    id: opts.id ?? 'session-test',
    createdAt: opts.createdAt ?? TODAY - 10_000,
    isSeeded: opts.isSeeded === true,
  };
}

function usageEvent({ time = TODAY, provider = 'sk', model = 'deepseek-v4.1-flash-1214', sourceShape = 'nested', id, usage }) {
  const source = {
    kind: 'model', provider, model,
    ...(id ? { replayState: { response: { responseId: id } } } : {}),
  };
  const message = { role: 'assistant', source, content: [{ type: 'text', text: 'ok' }] };
  const data = sourceShape === 'flat'
    ? { source, content: message.content, usage }
    : { message, usage, stream: [{ type: 'chunk', time, usage: { inputTokens: 99999, outputTokens: 99999 } }] };
  return { type: 'assistant/message', seq: 10, time, data };
}

function seedEvent(time) {
  return { type: 'session/end-seed', seq: 5, time, data: {} };
}

function encodeEvents(events) {
  return events.map((e) => JSON.stringify(e)).join('\n') + '\n';
}

async function writeSession(dir, name, events, { mtimeMs = NOW, zstd = false } = {}) {
  const full = join(dir, name);
  await mkdir(join(full, '..'), { recursive: true });
  const payload = Buffer.from(typeof events === 'string' ? events : encodeEvents(events), 'utf8');
  const content = zstd ? zlib.zstdCompressSync(payload) : payload;
  await writeFile(full, content);
  await utimes(full, new Date(mtimeMs), new Date(mtimeMs));
  return full;
}

// Built-in official list price for deepseek-v4.1-flash-1214:
// ¥2 input, ¥0.04 cachedInput, ¥8 output, ¥2 cacheWrite (per 1M tokens).
const PRICE = { input: 2, cachedInput: 0.04, output: 8, cacheWrite: 2 };
function costOf(u) {
  return ((u.inputTokens ?? 0) * PRICE.input
    + (u.cacheReadTokens ?? 0) * PRICE.cachedInput
    + (u.outputTokens ?? 0) * PRICE.output
    + (u.cacheWriteTokens ?? 0) * PRICE.cacheWrite) / 1_000_000;
}

test('todayUsage: local day, exact usage fields, exact provider/model pricing, flat shape, zstd', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-today-basic-'));
  try {
    const u1 = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 4000, totalTokens: 999999 };
    const u2 = { inputTokens: 500, outputTokens: 100, cacheReadTokens: 2000, cacheWriteTokens: 300, totalTokens: 888888 };
    const u3 = { inputTokens: 100, outputTokens: 50, totalTokens: 150 };
    await writeSession(dir, 'a/session.v4.jsonl.zstd', [
      head(),
      usageEvent({ time: YESTERDAY, id: 'old', usage: { inputTokens: 99_999, outputTokens: 99_999 } }),
      usageEvent({ time: TODAY, id: 'r1', usage: u1 }),
      usageEvent({ time: TODAY, id: 'r2', sourceShape: 'flat', provider: 'trae', model: 'DeepSeek-V4.1-Flash-1214', usage: u2 }),
      usageEvent({ time: LATE_TODAY, id: 'r3', usage: u3 }),
      usageEvent({ time: TOMORROW, id: 'tomorrow', usage: { inputTokens: 77_777, outputTokens: 77_777 } }),
    ], { zstd: true });

    const result = await computeTodayUsage({ sessionsDir: dir, now: NOW });
    assert.equal(result.available, true);
    assert.equal(result.events, 3);
    assert.equal(result.inputTokens, 1600);
    assert.equal(result.outputTokens, 350);
    assert.equal(result.cacheReadTokens, 6000);
    assert.equal(result.cacheWriteTokens, 300);
    assert.equal(result.totalTokens, 8250, 'cumulative totalTokens and stream chunks are ignored');
    assert.equal(result.unknownTokens, 8250);
    assert.equal(result.missingTokens, 0);
    assert.equal(result.unpricedTokens, 0);
    assert.ok(Math.abs(result.estimatedCny - (costOf(u1) + costOf(u2) + costOf(u3))) < 1e-6);
    assert.equal(result.byModel.length, 2);
    assert.deepEqual(result.byModel.map((m) => m.key).sort(), ['sk/deepseek-v4.1-flash-1214', 'trae/DeepSeek-V4.1-Flash-1214']);
    assert.equal(result.byModel.find((m) => m.key === 'trae/DeepSeek-V4.1-Flash-1214').events, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('todayUsage: versioned copies, seeded inherited history, retries and duplicate responseIds never double count', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-today-dedupe-'));
  try {
    const u1 = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 2000 };
    const u2 = { inputTokens: 300, outputTokens: 40, cacheWriteTokens: 64 };
    const u3 = { inputTokens: 700, outputTokens: 60 };
    // Legacy + v3 + v4 copies of the same session directory replay identical events.
    await writeSession(dir, 's1/session.jsonl.zstd', [head(), usageEvent({ id: 'r1', usage: u1 })], { zstd: true });
    await writeSession(dir, 's1/session.v3.jsonl.zstd', [head({ createdAt: TODAY - 9_000 }), usageEvent({ id: 'r1', usage: u1 })], { zstd: true });
    await writeSession(dir, 's1/session.v4.jsonl.zstd', [
      head({ createdAt: TODAY - 8_000 }),
      usageEvent({ id: 'r1', usage: u1 }),
      // Same responseId retried (stream retry) must not count twice.
      usageEvent({ time: TODAY + 1, id: 'r1', usage: u1 }),
      usageEvent({ id: 'r2', usage: u2 }),
    ], { zstd: true });

    // Seeded child session inherits parent history before end-seed, then adds its own call.
    await writeSession(dir, 's2/session.v4.jsonl.zstd', [
      head({ id: 'child', isSeeded: true, createdAt: TODAY }),
      usageEvent({ id: 'r1', usage: u1 }),
      usageEvent({ id: 'r2', usage: u2 }),
      seedEvent(TODAY + 20),
      usageEvent({ time: TODAY + 40 <= NOW ? TODAY + 40 : TODAY + 1, id: 'r3', usage: u3 }),
    ], { zstd: true });

    // Non-seeded session checkpoint: end-seed marks compaction, not inherited parent history.
    await writeSession(dir, 's3/session.v4.jsonl.zstd', [
      head({ id: 's3', createdAt: TODAY }),
      usageEvent({ id: 'r4', usage: u3 }),
      seedEvent(TODAY + 20),
    ], { zstd: true });

    const result = await computeTodayUsage({ sessionsDir: dir, now: NOW });
    assert.equal(result.events, 4);
    assert.equal(result.inputTokens, 1000 + 300 + 700 + 700);
    assert.equal(result.outputTokens, 100 + 40 + 60 + 60);
    assert.equal(result.cacheReadTokens, 2000);
    assert.equal(result.cacheWriteTokens, 64);
    assert.equal(result.totalTokens, 5024);
    assert.ok(Math.abs(result.estimatedCny - (costOf(u1) + costOf(u2) + 2 * costOf(u3))) < 1e-6);
    assert.equal(result.filesScanned, 3, 'only the newest version per session dir is scanned');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('todayUsage: unknown price and missing dimensions yield null, not zero', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-today-unknown-'));
  try {
    await writeSession(dir, 'unknown/session.v4.jsonl.zstd', [
      head(),
      usageEvent({ provider: 'mystery', model: 'unpriced-model', id: 'u1', usage: { inputTokens: 1000, outputTokens: 200 } }),
    ], { zstd: true });
    const unknown = await computeTodayUsage({ sessionsDir: dir, now: NOW });
    assert.equal(unknown.available, true);
    assert.equal(unknown.totalTokens, 1200);
    assert.equal(unknown.estimatedCny, null, 'unknown price must be null, not ¥0');
    assert.equal(unknown.unpricedTokens, 1200);
    assert.equal(unknown.byModel[0].priced, false);
    assert.equal(unknown.byModel[0].estimatedCny, null);

    await writeSession(dir, 'missing/session.v4.jsonl.zstd', [
      head({ id: 'missing' }),
      usageEvent({ id: 'm1', usage: { inputTokens: 1000, cacheReadTokens: 500 } }),
    ], { zstd: true });
    const missing = await computeTodayUsage({ sessionsDir: dir, now: NOW });
    assert.equal(missing.available, true);
    assert.equal(missing.totalTokens, null, 'missing outputTokens makes total unknown');
    assert.equal(missing.outputTokens, null);
    assert.equal(missing.estimatedCny, null, 'missing outputTokens cannot be priced');
    assert.equal(missing.missingTokens, 1);

    const overrides = { 'mystery/unpriced-model': { input: 2, output: 8, cachedInput: 0.04, cacheWrite: 2 } };
    const priced = await computeTodayUsage({ sessionsDir: dir, now: NOW, modelPricing: overrides });
    assert.equal(priced.unpricedTokens, 1500, 'incomplete usage remains unpriced');
    assert.equal(priced.estimatedCny, null, 'incomplete usage keeps the total unknown');
    assert.equal(priced.byModel.find((m) => m.key === 'mystery/unpriced-model').priced, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('todayUsage: desktop loader pricing includes output and cacheWrite explicitly', () => {
  const rows = [{
    id: 'llm-pi-ai',
    config: {
      providers: {
        sk: {
          models: [{
            id: 'deepseek-v4.1-flash-1214',
            cost: { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0.3 },
          }],
        },
        'fixed-rate': {
          models: [{ id: 'model-a', cost: { input_cost_per_million: 2, output_cost_per_million: 8 } }],
        },
      },
    },
  }];
  const prices = desktopModelPrices(rows, [], 7);
  assert.deepEqual(prices['sk/deepseek-v4.1-flash-1214'], {
    input: 2.1, output: 8.4, cachedInput: 0.042, cacheWrite: 2.1,
  });
  assert.equal(prices['fixed-rate/model-a'].output, 56);

  const entry = resolveModelPrice({ provider: 'sk', model: 'deepseek-v4.1-flash-1214' }, new Map(), prices);
  assert.equal(entry.output, 8.4);
  assert.equal(entry.cacheWrite, 2.1);
  const builtin = resolveModelPrice({ provider: 'sk', model: 'deepseek-v4.1-flash-1214' });
  assert.equal(builtin.output, 8);
  assert.equal(builtin.cacheWrite, 2);
});

test('todayUsage: snapshot getter caches and invalidates on mtime/size/day, attaches to getSnapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-today-cache-'));
  const auditDir = await mkdtemp(join(tmpdir(), 'jev-today-audit-'));
  try {
    const u1 = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500 };
    const file = await writeSession(dir, 'live/session.v4.jsonl.zstd', [
      head(),
      usageEvent({ id: 'r1', usage: u1 }),
    ], { zstd: true });
    await writeFile(join(auditDir, 'decisions.jsonl'), '', 'utf8');

    resetCoreForTests();
    configureCore({ auditLogPath: join(auditDir, 'decisions.jsonl'), relayUrl: 'http://127.0.0.1:1' });
    const cache = new Map();
    const getter = createDashboardSnapshotGetter(
      { sessionsDir: dir, todayUsageCacheMs: 60_000, historyAttribution: false, todayUsageResetFile: join(dir, 'no-reset.json') },
      { todayUsageCache: cache },
    );
    const first = await getter.getSnapshot({ window: '24h' });
    assert.equal(first.todayUsage.available, true);
    assert.equal(first.todayUsage.events, 1);
    assert.equal(first.todayUsage.totalTokens, 1700);
    assert.equal(first.todayUsage.estimatedCny, costOf(u1));
    assert.equal(first.todayUsage.filesScanned, 1);
    assert.equal(first.todayUsage.cacheHits, 0);
    assert.equal(cache.size, 1);
    assert.equal(first.ok, true);

    const second = await getter.getSnapshot({ window: '24h' });
    assert.deepEqual(second.todayUsage, first.todayUsage, 'snapshot reused from cache');
    assert.equal(second.todayUsage.events, 1);

    // New usage event appended to the same file -> mtime/size invalidation.
    const u2 = { inputTokens: 200, outputTokens: 50 };
    await writeSession(dir, 'live/session.v4.jsonl.zstd', [
      head(),
      usageEvent({ id: 'r1', usage: u1 }),
      usageEvent({ id: 'r2', usage: u2 }),
    ], { zstd: true, mtimeMs: NOW + 1000 });
    const third = await computeTodayUsage({ sessionsDir: dir, now: NOW + 2000, cache });
    assert.equal(third.events, 2, 'cache invalidated by size/mtime change');
    assert.equal(third.totalTokens, 1700 + 250);
    assert.equal(third.estimatedCny, costOf(u1) + costOf(u2));

    const empty = await computeTodayUsage({ sessionsDir: dir, now: TOMORROW + 3600_000 });
    assert.equal(empty.available, false, 'local calendar day boundary excludes prior-day events');
    assert.equal(empty.totalTokens, null);
    assert.equal(empty.estimatedCny, null);
    assert.ok(file.endsWith('session.v4.jsonl.zstd'));
  } finally {
    resetCoreForTests();
    await rm(dir, { recursive: true, force: true });
    await rm(auditDir, { recursive: true, force: true });
  }
});

test('todayUsage: reset baseline excludes earlier usage and invalidates the snapshot cache', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-today-reset-'));
  const auditDir = await mkdtemp(join(tmpdir(), 'jev-today-reset-audit-'));
  try {
    const u1 = { inputTokens: 1000, outputTokens: 100 };
    const u2 = { inputTokens: 200, outputTokens: 20 };
    const resetAt = TODAY + Math.max(1, Math.floor((LATE_TODAY - TODAY) / 2));
    await writeSession(dir, 'live/session.v4.jsonl.zstd', [
      head(),
      usageEvent({ id: 'r1', time: TODAY, usage: u1 }),
      usageEvent({ id: 'r2', time: LATE_TODAY, usage: u2 }),
    ], { zstd: true });
    await writeFile(join(auditDir, 'decisions.jsonl'), '', 'utf8');

    const all = await computeTodayUsage({ sessionsDir: dir, now: NOW });
    assert.equal(all.events, 2, 'without reset both events count');

    const afterReset = await computeTodayUsage({ sessionsDir: dir, now: NOW, resetAt });
    assert.equal(afterReset.events, 1, 'only usage after resetAt counts');
    assert.equal(afterReset.totalTokens, 220);
    assert.ok(Math.abs(afterReset.estimatedCny - costOf(u2)) < 1e-9);

    resetCoreForTests();
    configureCore({ auditLogPath: join(auditDir, 'decisions.jsonl'), relayUrl: 'http://127.0.0.1:1' });
    const resetFile = join(dir, 'today-usage-reset.json');
    await writeFile(resetFile, JSON.stringify({ resetAt }), 'utf8');
    const getter = createDashboardSnapshotGetter(
      { sessionsDir: dir, todayUsageCacheMs: 60_000, todayUsageResetFile: resetFile, historyAttribution: false },
    );
    const first = await getter.getSnapshot({ window: '24h' });
    assert.equal(first.todayUsage.events, 1);

    // A later reset point invalidates the cached snapshot even inside the TTL.
    await writeFile(resetFile, JSON.stringify({ resetAt: LATE_TODAY + 1 }), 'utf8');
    const second = await getter.getSnapshot({ window: '24h' });
    assert.equal(second.todayUsage.available, false, 'reset to now leaves zero usage');
    assert.equal(second.todayUsage.totalTokens, null);
  } finally {
    resetCoreForTests();
    await rm(dir, { recursive: true, force: true });
    await rm(auditDir, { recursive: true, force: true });
  }
});
