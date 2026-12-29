import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  checkHealth,
  configureCore,
  decide,
  getPublicUserSettings,
  probYes,
  resetCoreForTests,
  setModuleEnabled,
  testConfiguredJudge,
  updateUserSettings,
} from '../src/core/runtime.js';
import { maskSecret, resolveSecret } from '../src/core/settings.js';
import { buildOpenAiChatUrl, parseOpenAiScores } from '../src/core/judge-router.js';
import { createDashboardHandler, createDashboardSnapshotGetter } from '../src/dashboard/service.js';

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
      await handler(req, res, body);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('settings helpers: maskSecret, resolveSecret, buildOpenAiChatUrl, parseOpenAiScores', () => {
  assert.equal(maskSecret('env:OPENAI_API_KEY'), 'env:OPENAI_API_KEY');
  assert.equal(maskSecret('sk-1234567890abcdef'), 'sk-1****cdef');
  assert.equal(resolveSecret('env:MY_KEY', { MY_KEY: 'secret-val' }), 'secret-val');
  assert.equal(buildOpenAiChatUrl('https://api.deepseek.com'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(buildOpenAiChatUrl('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(buildOpenAiChatUrl('https://api.deepseek.com/v1/chat/completions'), 'https://api.deepseek.com/v1/chat/completions');

  const parsed = parseOpenAiScores('```json\n{"a": 0.9, "b": false, "c": "0.25"}\n```', ['a', 'b', 'c']);
  assert.equal(parsed.a.noul, 0.9);
  assert.equal(parsed.b.noul, 0);
  assert.equal(parsed.c.noul, 0.25);
});

test('multi-backend judge router: OpenAI-compatible direct call + failover chain + secret retention', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-settings-router-'));
  const settingsPath = join(dir, 'settings.json');
  let primaryCalls = 0;
  let backupCalls = 0;
  let seenAuth = '';

  const primary = await startServer((req, res) => {
    primaryCalls += 1;
    res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '10' });
    res.end(JSON.stringify({ error: 'rate limited' }));
  });

  const backup = await startServer((req, res, body) => {
    backupCalls += 1;
    seenAuth = req.headers.authorization || '';
    if (body.response_format) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'response_format json_object unsupported' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { content: '{"is_ok": 0.88, "math_ok": 0.99}' } }],
    }));
  });

  try {
    resetCoreForTests();
    configureCore({ settingsPath, auditLogPath: '' });

    await updateUserSettings({
      language: 'en',
      currency: 'USD',
      usdToCny: 7.5,
      judges: [
        { id: 'p1', name: 'Primary', type: 'openai', baseUrl: primary.url, model: 'm-primary', apiKey: 'sk-primary-secret' },
        { id: 'p2', name: 'Backup', type: 'openai', baseUrl: backup.url, model: 'm-backup', apiKey: 'sk-backup-12345678' },
      ],
      modelPricing: {
        'custom/my-model': { currency: 'USD', input: 1, cachedInput: 0.1, output: 4, cacheWrite: 1.2 },
      },
    });

    // Public view masks plaintext keys; saving back masked value retains original secret.
    const pub = getPublicUserSettings();
    assert.equal(pub.language, 'en');
    assert.equal(pub.currency, 'USD');
    assert.equal(pub.judges[1].apiKeyMasked, 'sk-b****5678');

    await updateUserSettings({
      judges: [
        { id: 'p1', name: 'Primary', type: 'openai', baseUrl: primary.url, model: 'm-primary', apiKey: pub.judges[0].apiKeyMasked },
        { id: 'p2', name: 'Backup', type: 'openai', baseUrl: backup.url, model: 'm-backup', apiKey: pub.judges[1].apiKeyMasked },
      ],
    });

    const res = await decide({
      role: 'dsh-auto-effort',
      state: 'Test prompt',
      questions: { is_ok: { type: 'noul', instructions: 'Is this ok?' } },
      timeoutMs: 3000,
    });
    assert.equal(res.ok, true);
    assert.equal(probYes(res.answers, 'is_ok'), 0.88);
    assert.equal(res.backend, 'm-backup');
    assert.equal(res.fallbackFrom, 'm-primary');
    assert.equal(primaryCalls, 1);
    assert.equal(backupCalls, 2, 'retries once without response_format when 400');
    assert.equal(seenAuth, 'Bearer sk-backup-12345678');

    const health = await checkHealth();
    assert.equal(health.ok, true);
    assert.equal(health.data.mode, 'direct');

    const probe = await testConfiguredJudge('p2');
    assert.equal(probe.ok, true);
    assert.equal(probe.backend, 'm-backup');

    // Persisted toggle writes to settings.json.
    setModuleEnabled('spotlight', false, { persist: true });
    await new Promise((r) => setTimeout(r, 30));
    const disk = JSON.parse(await readFile(settingsPath, 'utf8'));
    assert.equal(disk.language, 'en');
    assert.equal(disk.modules.spotlight, false);
  } finally {
    await primary.close();
    await backup.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('dashboard settings API: GET/POST /api/settings, /api/test-judge, and USD pricing conversion', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jev-dash-settings-'));
  const settingsPath = join(dir, 'settings.json');
  const auditPath = join(dir, 'decisions.jsonl');

  const openaiMock = await startServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '{"math_ok": 0.99}' } }] }));
  });

  try {
    resetCoreForTests();
    configureCore({ settingsPath, auditLogPath: auditPath });

    const { getSnapshot, invalidateCaches, routePath } = createDashboardSnapshotGetter({
      todayUsage: false,
      historyAttribution: false,
    });
    const handler = createDashboardHandler({ getSnapshot, invalidateCaches, routePath });
    const dash = await new Promise((resolve) => {
      const s = http.createServer((req, res) => handler(req, res));
      s.listen(0, '127.0.0.1', () => {
        const { port } = s.address();
        resolve({ url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => s.close(r)) });
      });
    });

    try {
      const getRes = await fetch(`${dash.url}/jev-suite/api/settings`);
      assert.equal(getRes.status, 200);
      const getData = await getRes.json();
      assert.equal(getData.ok, true);
      assert.ok(Array.isArray(getData.modules));

      const postRes = await fetch(`${dash.url}/jev-suite/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: 'en',
          currency: 'USD',
          usdToCny: 7.0,
          judges: [{ id: 'oa', name: 'OA', type: 'openai', baseUrl: openaiMock.url, model: 'gpt-4o-mini', apiKey: '' }],
          modelPricing: { 'openai/gpt-4o-mini': { currency: 'USD', input: 2, cachedInput: 0.5, output: 8 } },
        }),
      });
      assert.equal(postRes.status, 200);
      const postData = await postRes.json();
      assert.equal(postData.ok, true);
      assert.equal(postData.settings.language, 'en');
      assert.equal(postData.snapshot.settings.currency, 'USD');

      const testRes = await fetch(`${dash.url}/jev-suite/api/test-judge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'oa' }),
      });
      const testData = await testRes.json();
      assert.equal(testData.ok, true);
      assert.equal(testData.sampleScore, 0.99);
    } finally {
      await dash.close();
    }
  } finally {
    await openaiMock.close();
    await rm(dir, { recursive: true, force: true });
  }
});
