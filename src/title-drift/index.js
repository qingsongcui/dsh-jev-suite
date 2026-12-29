import { randomUUID } from 'node:crypto';
import {
  bumpStat,
  decide,
  isModuleEnabled,
  probYes,
  recordDecision,
} from '../core/runtime.js';
import { truncateText } from '../core/message.js';

export const name = 'jev-title-drift';
export const inject = [];

const DEFAULTS = {
  enabled: true,
  refreshEvery: 3,
  keepThreshold: 0.55,
  targetWords: 5,
  targetCjkCharacters: 10,
  maxInputBytes: 4096,
  maxOutputTokens: 128,
  judgeTimeoutMs: 4000,
  timeoutMs: 30_000,
  provider: undefined,
  model: undefined,
};

function cleanGeneratedTitle(raw) {
  const line = String(raw ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.length > 0) ?? '';
  let t = line
    .replace(/^(\*{1,3})(.*)\1$/, '$2')
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, '')
    .replace(/^title:\s*/i, '')
    .trim();
  return t;
}

function buildSystemPrompt(cfg, hasAnchor) {
  const lines = [
    'Create a concise title for an AI coding-assistant session from the supplied human messages.',
    'Return only the title on one line, in plain text, with no quotes, prefix, explanation, or Markdown.',
    'Use the language of the messages.',
    `Aim for about ${cfg.targetWords} words in non-CJK languages or ${cfg.targetCjkCharacters} CJK characters.`,
    'If the messages give little to name, return a short best-effort title.',
  ];
  if (hasAnchor) {
    lines.push('The previous title drifted from the current topic; produce a new accurate title.');
  }
  return lines.join('\n');
}

function truncateUtf8(str, maxBytes) {
  const buf = Buffer.from(String(str ?? ''), 'utf8');
  if (buf.length <= maxBytes) return str;
  // Walk back to avoid splitting a multi-byte UTF-8 sequence.
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString('utf8');
}

function pickLowestEffort(modelInfo) {
  const efforts = modelInfo?.reasoning?.efforts;
  if (!Array.isArray(efforts) || efforts.length === 0) return undefined;
  return efforts[0]?.id;
}

async function generateTitleWithLlm(ctx, cfg, request, hasAnchor) {
  const route = cfg.provider && cfg.model
    ? { provider: cfg.provider, model: cfg.model }
    : request.route;
  if (!route?.provider || !route?.model) {
    throw new Error('jev-title-drift: no LLM route available');
  }

  let reasoningEffort;
  if (typeof ctx.llm.resolveModel === 'function') {
    try {
      const info = await ctx.llm.resolveModel(route.provider, route.model, request.signal);
      reasoningEffort = pickLowestEffort(info);
    } catch {
      reasoningEffort = undefined;
    }
  }

  const recentMsgs = request.messages.slice(-8).map((m) => ({
    seq: m.seq,
    text: truncateText(m.text, 600),
  }));
  const input = truncateUtf8(
    JSON.stringify({
      ...(hasAnchor && request.currentTitle?.title ? { previousTitle: request.currentTitle.title } : {}),
      messages: recentMsgs,
    }),
    cfg.maxInputBytes,
  );

  const signal = typeof AbortSignal.any === 'function'
    ? AbortSignal.any([request.signal, AbortSignal.timeout(cfg.timeoutMs)])
    : request.signal;

  const opts = {
    provider: route.provider,
    model: route.model,
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    system: buildSystemPrompt(cfg, hasAnchor),
    messages: [
      {
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: input }],
        source: { kind: 'user' },
      },
    ],
    maxTokens: cfg.maxOutputTokens,
    purpose: 'session-title',
    signal,
  };

  let text = '';
  let finishErr = null;
  for await (const chunk of ctx.llm.stream(opts)) {
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text;
    } else if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
      finishErr = chunk.reason.failure?.message ?? chunk.reason.kind;
    }
  }
  if (finishErr && !text.trim()) {
    throw new Error(`jev-title-drift LLM failed: ${finishErr}`);
  }
  const title = cleanGeneratedTitle(text);
  if (!title) {
    throw new Error('jev-title-drift: LLM produced empty title');
  }
  return { title, model: { provider: route.provider, model: route.model } };
}

export function createTitleDriftProvider(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config };
  const lastCheckedCount = new WeakMap();

  return {
    id: 'jev-title-drift',
    automatic: 'all-prompts',
    async generate(request) {
      const messageSeqs = request.messages.map((m) => m.seq);
      const src = request.currentTitle?.source;
      const isProviderTitle =
        (typeof src === 'object' && src?.kind === 'provider') || src === 'provider';
      const anchor = isProviderTitle && typeof request.currentTitle?.title === 'string'
        ? request.currentTitle.title
        : undefined;

      if (anchor) {
        const lastCount = lastCheckedCount.get(request.session) ?? 1;
        const delta = request.messages.length - lastCount;
        if (!isModuleEnabled('title-drift', cfg.enabled) || delta < cfg.refreshEvery) {
          bumpStat('title-drift', 'skipped', 1);
          return { title: anchor, messageSeqs };
        }
        lastCheckedCount.set(request.session, request.messages.length);

        const recent = request.messages
          .slice(-4)
          .map((m, i) => `Msg ${i + 1}: ${truncateText(m.text, 400)}`)
          .join('\n');
        const res = await decide({
          role: 'dsh-title-drift',
          state: `Current session title: "${anchor}"\n\nRecent user messages:\n${recent}`,
          questions: {
            title_still_fits: {
              type: 'noul',
              instructions: 'Does the current session title still accurately describe the main topic or task? Follow-up questions, details, or "thanks/continue" within the same topic count as Yes; only answer No when the topic clearly shifted to something new.',
            },
          },
          timeoutMs: cfg.judgeTimeoutMs,
          signal: request.signal,
          meta: {
            summary: `check "${truncateText(anchor, 32)}" (msgs=${request.messages.length})`,
          },
        });

        if (res.ok && res.answers) {
          const pFit = probYes(res.answers, 'title_still_fits');
          if (pFit !== null && pFit >= cfg.keepThreshold) {
            recordDecision({
              module: 'title-drift',
              role: 'dsh-title-drift-keep',
              ok: true,
              recordType: 'action',
              backend: res.backend,
              latencyMs: res.latencyMs,
              meta: { summary: `kept "${truncateText(anchor, 28)}" (fit=${pFit.toFixed(2)})` },
            });
            return { title: anchor, messageSeqs };
          }
        } else {
          // Relay error: preserve existing title rather than burning extra LLM calls.
          return { title: anchor, messageSeqs };
        }
      } else {
        lastCheckedCount.set(request.session, request.messages.length);
      }

      try {
        const generated = await generateTitleWithLlm(ctx, cfg, request, Boolean(anchor));
        bumpStat('title-drift', 'actions', 1);
        recordDecision({
          module: 'title-drift',
          role: 'dsh-title-drift-update',
          ok: true,
          recordType: 'action',
          backend: 'llm',
          meta: {
            summary: `${anchor ? `"${truncateText(anchor, 18)}"→` : 'init '}"${truncateText(generated.title, 28)}"`,
            kind: anchor ? 'rename' : 'init',
          },
        });
        return {
          title: generated.title,
          messageSeqs,
          model: generated.model,
        };
      } catch (err) {
        if (anchor) {
          return { title: anchor, messageSeqs };
        }
        throw err;
      }
    },
  };
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config };
  if (typeof ctx.inject !== 'function') return;

  ctx.inject(['sessionTitle', 'llm'], (scope) => {
    try {
      const provider = createTitleDriftProvider(scope, cfg);
      const dispose = scope.sessionTitle.register(provider);
      scope.effect(() => dispose);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (scope.logger?.warn) {
        scope.logger.warn(`jev-title-drift: skipped registration (${msg})`);
      } else {
        console.warn(`[jev-title-drift] skipped registration: ${msg}`);
      }
    }
  });
}
