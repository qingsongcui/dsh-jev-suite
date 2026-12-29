import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, utimes, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import zlib from 'node:zlib';

import { backfillHistoryAttribution } from '../src/dashboard/history-attribution.js';
import { aggregateDashboard } from '../src/dashboard/stats.js';
import { createDashboardSnapshotGetter } from '../src/dashboard/service.js';
import { configureCore, resetCoreForTests } from '../src/core/runtime.js';
import { estimateTextTokens } from '../src/core/tokens.js';

const SPOTLIGHT_MARKER = '[jev-spotlight: kept 1/1 lines (via gemini-decision-2)]';
const BASE_TS = Date.now() - 2 * 3600_000;

function auditRow(tsMs, overrides = {}) {
  const text = overrides.text ?? `trimmed output ${overrides.tag ?? 'a'}\n${SPOTLIGHT_MARKER}`;
  return {
    ts: new Date(tsMs).toISOString(),
    module: 'spotlight',
    role: 'dsh-spotlight-applied',
    ok: true,
    recordType: 'action',
    meta: {
      summary: `${overrides.toolName ?? 'bash'}: 2L→1L (-50%)`,
      toolName: overrides.toolName ?? 'bash',
      originalChars: 1000,
      trimmedChars: overrides.trimmedChars ?? text.length,
      savedChars: 500,
      originalTokensEst: 250,
      trimmedTokensEst: overrides.trimmedTokensEst ?? estimateTextTokens(text),
      savedTokensEst: 125,
      ...(overrides.meta ?? {}),
    },
  };
}

function assistantEvent(callId, name, provider, model, ts, nested = true) {
  const block = { type: 'tool-call', id: callId, name };
  const source = { kind: 'model', provider, model };
  const data = nested
    ? { message: { role: 'assistant', source, content: [block] } }
    : { source, content: [block] };
  return { type: 'assistant/message', seq: 1, time: ts, data };
}

function resultEvent(callId, text, ts, nested = true, marker = true) {
  const content = [{ type: 'text', text: marker ? text : 'plain text without spotlight' }];
  const message = { role: 'tool', toolCallId: callId, source: { kind: 'tool', callId }, content };
  const data = nested ? { message } : { toolCallId: callId, content };
  return { type: 'tool/result', seq: 2, time: ts, data };
}

function sessionLines(events, sessionId = 'session-test') {
  return [
    JSON.stringify({ type: 'session', id: sessionId, createdAt: BASE_TS }),
    ...events.map((e) => JSON.stringify(e)),
  ].join('\n') + '\n';
}

async function writeSession(dir, name, events, { mtimeMs = BASE_TS + 5000, zstd = false } = {}) {
  const filePath = join(dir, name);
  const text = typeof events === 'string' ? events : sessionLines(events);
  const payload = zstd ? zlib.zstdCompressSync(Buffer.from(text, 'utf8')) : Buffer.from(text, 'utf8');
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, payload);
  await utimes(filePath, new Date(mtimeMs), new Date(mtimeMs));
  return filePath;
}

function fixture(text, tag = 'a') {
  return auditRow(BASE_TS, { text, tag });
}

test('history attribution: strict match, UTF-16 chars, alternate event shape, zstd, and immutable inputs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-history-match-'));
  try {
    const textNested = `中文全角输出 ${SPOTLIGHT_MARKER}`;
    const textFlat = `flat 输出 ${SPOTLIGHT_MARKER}`;
    const textZstd = `zstd 输出 plus extra characters ${SPOTLIGHT_MARKER}`;
    const rows = [
      fixture(textNested, 'nested'),
      fixture(textFlat, 'flat'),
      fixture(textZstd, 'zstd'),
    ];
    assert.equal(rows[0].meta.trimmedChars, textNested.length, 'UTF-16 code units');

    await writeSession(dir, 'a/session.v4.jsonl.zstd', [
      assistantEvent('call-1', 'bash', 'trae', 'kimi-k3.2-flash', BASE_TS - 1000),
      resultEvent('call-1', textNested, BASE_TS + 100),
    ], { zstd: true });
    await writeSession(dir, 'b/session.v3.jsonl.zstd', [
      assistantEvent('call-2', 'bash', 'sk', 'deepseek-v4.1-flash-1214', BASE_TS - 500, false),
      resultEvent('call-2', textFlat, BASE_TS + 500, false),
    ], { zstd: true });
    await writeSession(dir, 'c/session.jsonl', [
      assistantEvent('call-3', 'bash', 'a', 'deepseek-v4.1-flash-1017', BASE_TS - 200),
      resultEvent('call-3', textZstd, BASE_TS + 1000),
    ]);

    const before = JSON.stringify(rows);
    const { records, stats } = await backfillHistoryAttribution(rows, { sessionsDir: dir, now: BASE_TS + 10_000 });
    assert.equal(stats.matched, 3);
    assert.equal(stats.ambiguous, 0);
    assert.equal(stats.unmatched, 0);
    assert.equal(JSON.stringify(rows), before, 'input rows are never mutated');
    assert.equal(records[0].meta.model, 'kimi-k3.2-flash');
    assert.equal(records[0].meta.provider, 'trae');
    assert.equal(records[1].meta.model, 'deepseek-v4.1-flash-1214');
    assert.equal(records[2].meta.model, 'deepseek-v4.1-flash-1017');
    assert.notEqual(records[0], rows[0], 'matched rows are cloned');

    const snap = aggregateDashboard(records, { window: '24h', now: BASE_TS + 10_000 });
    assert.equal(snap.spotlight.byModel.length, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('history attribution: ambiguity, time window, unlinked calls, and missing spotlight marker never infer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-history-ambig-'));
  try {
    const ambiguousText = `同一个裁剪结果 ${SPOTLIGHT_MARKER}`;
    const lateText = `too late ${SPOTLIGHT_MARKER}`;
    const unlinkedText = `unlinked ${SPOTLIGHT_MARKER}`;
    const plainText = 'no spotlight marker here';
    const rows = [
      fixture(ambiguousText, 'amb'),
      fixture(lateText, 'late'),
      fixture(unlinkedText, 'unlinked'),
      fixture(plainText, 'plain'),
    ];
    await writeSession(dir, 's1/session.v4.jsonl', [
      assistantEvent('c1', 'bash', 'trae', 'kimi-k3.2-flash', BASE_TS - 100),
      assistantEvent('c2', 'bash', 'sk', 'deepseek-v4.1-flash-1214', BASE_TS - 100),
      resultEvent('c1', ambiguousText, BASE_TS + 10),
      resultEvent('c2', ambiguousText, BASE_TS + 10),
      assistantEvent('c3', 'bash', 'sk', 'deepseek-v4.1-flash-1214', BASE_TS - 100),
      resultEvent('c3', lateText, BASE_TS + 5000),
      assistantEvent('c4', 'bash', 'sk', 'deepseek-v4.1-flash-1214', BASE_TS - 100),
      resultEvent('c4', unlinkedText, BASE_TS + 10, true, false),
      assistantEvent('c5', 'bash', 'sk', 'deepseek-v4.1-flash-1214', BASE_TS - 100),
      resultEvent('c5', plainText, BASE_TS + 10),
    ]);

    const { records, stats } = await backfillHistoryAttribution(rows, { sessionsDir: dir, now: BASE_TS + 20_000 });
    assert.equal(stats.matched, 0);
    assert.equal(stats.ambiguous, 1);
    assert.equal(stats.unmatched, 3);
    for (let i = 0; i < rows.length; i++) {
      assert.equal(records[i].meta.model, undefined);
      assert.equal(records[i].meta.provider, undefined);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('history attribution: one-to-one matching, cross-session collisions stay unknown, no block reuse', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-history-onetoone-'));
  try {
    const sharedText = `shared trimmed ${SPOTLIGHT_MARKER}`;
    const uniqueText = `unique longer trimmed output ${SPOTLIGHT_MARKER}`;
    const rows = [
      fixture(sharedText, 's1'),
      fixture(sharedText, 's2'),
      fixture(uniqueText, 'u1'),
    ];
    await writeSession(dir, 'one/session.v4.jsonl', [
      assistantEvent('c1', 'bash', 'trae', 'kimi-k3.2-flash', BASE_TS - 100),
      resultEvent('c1', sharedText, BASE_TS + 10),
      assistantEvent('c2', 'bash', 'sk', 'deepseek-v4.1-flash-1214', BASE_TS - 100),
      resultEvent('c2', uniqueText, BASE_TS + 20),
    ]);
    await writeSession(dir, 'two/session.v4.jsonl', [
      assistantEvent('c3', 'bash', 'a', 'deepseek-v4.1-flash-1017', BASE_TS - 100),
      resultEvent('c3', sharedText, BASE_TS + 10),
    ]);

    const { records, stats } = await backfillHistoryAttribution(rows, { sessionsDir: dir, now: BASE_TS + 20_000 });
    assert.equal(stats.matched, 1);
    assert.equal(stats.ambiguous, 2, 'cross-session collision must not be guessed');
    assert.equal(records[0].meta.model, undefined);
    assert.equal(records[1].meta.model, undefined);
    assert.equal(records[2].meta.model, 'deepseek-v4.1-flash-1214');

    // Re-running with a second audit row for the same unique block must not reuse it.
    const second = await backfillHistoryAttribution([rows[2], rows[2]], {
      sessionsDir: dir,
      now: BASE_TS + 20_000,
    });
    assert.equal(second.stats.matched, 0);
    assert.equal(second.stats.ambiguous, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('history attribution: mtime scoping, cached parsed sessions, corrupt files skipped, desktop pricing intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-history-cache-'));
  const auditDir = await mkdtemp(join(tmpdir(), 'jev-history-audit-'));
  try {
    const text = `cached output ${SPOTLIGHT_MARKER}`;
    const oldText = `old session ${SPOTLIGHT_MARKER}`;
    const row = fixture(text, 'cached');
    const logFile = join(auditDir, 'decisions.jsonl');
    await writeFile(logFile, JSON.stringify(row) + '\n', 'utf8');

    await writeSession(dir, 'old/session.v4.jsonl', [
      assistantEvent('old', 'bash', 'a', 'old-model', BASE_TS - 100),
      resultEvent('old', oldText, BASE_TS + 10),
    ], { mtimeMs: BASE_TS - 60_000 });
    await writeSession(dir, 'good/session.v4.jsonl.zstd', [
      assistantEvent('good', 'bash', 'sk', 'deepseek-v4.1-flash-1214', BASE_TS - 100),
      resultEvent('good', text, BASE_TS + 10),
    ], { zstd: true });
    await writeSession(dir, 'corrupt/session.v4.jsonl.zstd', 'not a zstd stream', { zstd: false });

    const cache = new Map();
    const first = await backfillHistoryAttribution([row], { sessionsDir: dir, cache, now: BASE_TS + 10_000 });
    assert.equal(first.stats.matched, 1);
    assert.equal(first.stats.cacheHits, 0);
    assert.equal(first.stats.filesSkipped, 1, 'corrupt zstd skipped');
    assert.equal(first.records[0].meta.model, 'deepseek-v4.1-flash-1214');
    assert.equal(cache.size, 1, 'only eligible session cached');

    const second = await backfillHistoryAttribution([row], { sessionsDir: dir, cache, now: BASE_TS + 11_000 });
    assert.equal(second.stats.cacheHits, 1);
    assert.equal(second.stats.matched, 1);

    const cachePath = join(dir, 'good/session.v4.jsonl.zstd');
    const mtime = BASE_TS + 12_000;
    await utimes(cachePath, new Date(mtime), new Date(mtime));
    const third = await backfillHistoryAttribution([row], { sessionsDir: dir, cache, now: BASE_TS + 13_000 });
    assert.equal(third.stats.cacheHits, 0, 'mtime change invalidates cache');
    assert.equal(third.stats.matched, 1);

    resetCoreForTests();
    configureCore({ auditLogPath: logFile, relayUrl: 'http://127.0.0.1:1' });
    const getter = createDashboardSnapshotGetter({ sessionsDir: dir, todayUsageResetFile: join(dir, 'no-reset.json') });
    const snap = await getter.getSnapshot({ window: '24h' });
    assert.equal(snap.historyAttribution.matched, 1);
    assert.equal(snap.spotlight.byModel.find((m) => m.key === 'sk/deepseek-v4.1-flash-1214')?.trims, 1);
    assert.equal(snap.summary.savedCny, 0.00025);
    const raw = await readFile(logFile, 'utf8');
    assert.equal(raw, JSON.stringify(row) + '\n', 'audit log untouched');

    // AuditLogReader.samples are { r, tsMs } wrappers; the getter must handle them too.
    const wrapped = [{ r: row, tsMs: BASE_TS, byteLength: 100 }];
    const wrappedResult = await backfillHistoryAttribution(wrapped, {
      sessionsDir: dir,
      cache,
      now: BASE_TS + 10_000,
    });
    assert.equal(wrappedResult.stats.matched, 1);
    assert.equal(wrapped[0].r.meta.model, undefined, 'wrapped input untouched');
    assert.equal(wrappedResult.records[0].r.meta.model, 'deepseek-v4.1-flash-1214');
    assert.equal(wrappedResult.records[0].tsMs, BASE_TS);
  } finally {
    resetCoreForTests();
    await rm(dir, { recursive: true, force: true });
    await rm(auditDir, { recursive: true, force: true });
  }
});
