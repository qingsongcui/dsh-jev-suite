import { resolveSecret } from './settings.js';

const OPENAI_SYSTEM_PROMPT = [
  'You are a fast, calibrated binary decision scorer.',
  'Given a state/context and a map of question IDs to yes/no instructions, output ONLY a single valid JSON object mapping each question ID to a number in [0.0, 1.0] representing P(Yes).',
  'Rules:',
  '- Include EVERY requested question ID as a top-level key.',
  '- Values MUST be numbers between 0 and 1 (e.g. 0.05, 0.5, 0.92).',
  '- Output raw JSON only. No markdown fences, no commentary.',
].join('\n');

const COOLDOWN_BASE_MS = 10_000;
const COOLDOWN_MAX_MS = 90_000;

function clamp01(x) {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

export function buildOpenAiChatUrl(baseUrl) {
  const clean = String(baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v\d+(?:alpha|beta)?$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export function parseOpenAiScores(rawText, questionIds) {
  const text = String(rawText ?? '').trim();
  if (!text) return null;
  let cleaned = text;
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) cleaned = fence[1].trim();
  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      try {
        parsed = JSON.parse(cleaned.slice(first, last + 1));
      } catch {
        return null;
      }
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const source = parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : parsed;
  const answers = {};
  let found = 0;
  for (const qid of questionIds) {
    if (!Object.prototype.hasOwnProperty.call(source, qid)) continue;
    const v = source[qid];
    let p = null;
    if (typeof v === 'number' && Number.isFinite(v)) p = clamp01(v);
    else if (typeof v === 'boolean') p = v ? 1 : 0;
    else if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) p = clamp01(n);
      else if (/^(?:yes|true)$/i.test(v.trim())) p = 1;
      else if (/^(?:no|false)$/i.test(v.trim())) p = 0;
    } else if (v && typeof v === 'object') {
      const cand = v.noul ?? v.probability ?? v.yes ?? v.true ?? v.score;
      if (typeof cand === 'number' && Number.isFinite(cand)) p = clamp01(cand);
    }
    if (p !== null) {
      answers[qid] = { type: 'noul', noul: p };
      found += 1;
    }
  }
  return found > 0 ? answers : null;
}

export async function callSystemOneBackend({
  judge,
  inputState,
  questions,
  role,
  source,
  signal,
  fetchImpl = fetch,
}) {
  const url = `${String(judge.baseUrl).replace(/\/+$/, '')}/v1/systemone`;
  const headers = {
    'Content-Type': 'application/json',
    'X-Judge-Source': source || 'dsh',
    'X-Judge-Role': role || 'dsh-judge',
  };
  const key = resolveSecret(judge.apiKey);
  if (key) headers.Authorization = `Bearer ${key}`;

  const started = performance.now();
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ state: inputState, questions }),
    signal,
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    const retryAfter = Number(resp.headers?.get?.('retry-after'));
    return {
      ok: false,
      status: resp.status,
      retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null,
      error: `HTTP ${resp.status}: ${text.slice(0, 200)}`,
      latencyMs: Math.round(performance.now() - started),
    };
  }
  const data = await resp.json();
  return {
    ok: true,
    answers: data?.answers ?? {},
    backend: data?.backend ?? judge.name ?? judge.id,
    fallbackFrom: data?.fallback_from ?? null,
    fallbackReason: data?.fallback_reason ?? null,
    latencyMs: Math.round(data?.latency_ms ?? (performance.now() - started)),
    usage: data?.usage ?? null,
  };
}

export async function callOpenAiBackend({
  judge,
  inputState,
  questions,
  signal,
  fetchImpl = fetch,
}) {
  const url = buildOpenAiChatUrl(judge.baseUrl);
  if (!url) return { ok: false, error: 'Missing baseUrl', latencyMs: 0 };
  if (!judge.model) return { ok: false, error: 'Missing model id', latencyMs: 0 };

  const headers = { 'Content-Type': 'application/json' };
  const key = resolveSecret(judge.apiKey);
  if (key) headers.Authorization = `Bearer ${key}`;

  const qIds = Object.keys(questions || {});
  const questionLines = qIds.map((qid) => {
    const q = questions[qid];
    const instr = typeof q === 'string' ? q : (q?.instructions ?? '');
    return `- "${qid}": ${instr}`;
  });
  const userContent = [
    'STATE:',
    typeof inputState === 'string' ? inputState : JSON.stringify(inputState),
    '',
    'QUESTIONS (return JSON object with each key mapped to a float 0.0..1.0):',
    ...questionLines,
  ].join('\n');

  const basePayload = {
    model: judge.model,
    temperature: 0,
    max_tokens: Math.max(128, Math.min(1024, qIds.length * 28 + 64)),
    messages: [
      { role: 'system', content: OPENAI_SYSTEM_PROMPT },
      { role: 'user', content: userContent },
    ],
  };

  const started = performance.now();
  async function send(withJsonFormat) {
    const body = withJsonFormat
      ? { ...basePayload, response_format: { type: 'json_object' } }
      : basePayload;
    return fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  }

  let resp = await send(true);
  if (resp.status === 400) {
    const firstErr = await resp.text().catch(() => '');
    if (/response_format|json_object/i.test(firstErr)) {
      resp = await send(false);
    } else {
      return {
        ok: false,
        status: 400,
        error: `HTTP 400: ${firstErr.slice(0, 200)}`,
        latencyMs: Math.round(performance.now() - started),
      };
    }
  }

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    const retryAfter = Number(resp.headers?.get?.('retry-after'));
    return {
      ok: false,
      status: resp.status,
      retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null,
      error: `HTTP ${resp.status}: ${text.slice(0, 200)}`,
      latencyMs: Math.round(performance.now() - started),
    };
  }

  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  const rawText = Array.isArray(content)
    ? content.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('')
    : String(content ?? '');
  const answers = parseOpenAiScores(rawText, qIds);
  const latencyMs = Math.round(performance.now() - started);
  if (!answers) {
    return {
      ok: false,
      error: `Unparseable judge JSON: ${rawText.slice(0, 120)}`,
      latencyMs,
    };
  }
  return {
    ok: true,
    answers,
    backend: judge.model || judge.name || judge.id,
    fallbackFrom: null,
    fallbackReason: null,
    latencyMs,
    usage: data?.usage ?? null,
  };
}

export class JudgeCooldownTracker {
  constructor() {
    this.map = new Map(); // id -> { untilMs, streak }
  }

  isCooling(id, now = Date.now()) {
    const rec = this.map.get(id);
    return Boolean(rec && rec.untilMs > now);
  }

  remainingSeconds(id, now = Date.now()) {
    const rec = this.map.get(id);
    if (!rec || rec.untilMs <= now) return 0;
    return Math.round(((rec.untilMs - now) / 1000) * 10) / 10;
  }

  noteSuccess(id) {
    this.map.delete(id);
  }

  noteFailure(id, retryAfterMs = null, now = Date.now()) {
    const prev = this.map.get(id);
    const streak = (prev?.streak ?? 0) + 1;
    const backoff = retryAfterMs && retryAfterMs > 0
      ? Math.min(COOLDOWN_MAX_MS, retryAfterMs)
      : Math.min(COOLDOWN_MAX_MS, COOLDOWN_BASE_MS * (2 ** Math.min(4, streak - 1)));
    this.map.set(id, { untilMs: now + backoff, streak });
  }

  clear() {
    this.map.clear();
  }
}

export async function invokeJudgeBackend(params) {
  if (params.judge?.type === 'openai') {
    return callOpenAiBackend(params);
  }
  return callSystemOneBackend(params);
}

export async function testJudgeConnection(judge, { timeoutMs = 8000, fetchImpl = fetch } = {}) {
  const signal = AbortSignal.timeout(Math.max(500, timeoutMs));
  try {
    const res = await invokeJudgeBackend({
      judge,
      inputState: 'Health check: 2 + 2 equals 4.',
      questions: {
        math_ok: {
          type: 'noul',
          instructions: 'Is the statement "2 + 2 equals 4" mathematically true?',
        },
      },
      role: 'dsh-judge-test',
      source: 'dsh',
      signal,
      fetchImpl,
    });
    if (!res.ok) {
      return { ok: false, error: res.error, latencyMs: res.latencyMs ?? 0 };
    }
    const score = res.answers?.math_ok?.noul ?? res.answers?.math_ok ?? null;
    return {
      ok: true,
      backend: res.backend,
      latencyMs: res.latencyMs,
      sampleScore: typeof score === 'number' ? score : null,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      latencyMs: 0,
    };
  }
}
