import {
  bumpStat,
  decide,
  isModuleEnabled,
  probYes,
  recordDecision,
} from '../core/runtime.js';
import {
  extractText,
  isRealUserMessage,
  readRecentSessionEvents,
  readSelectedModelFromSession,
  truncateText,
} from '../core/message.js';
import { estimateTextTokens } from '../core/tokens.js';
import { shapeToolOutput } from './core_v2.js';

export const name = 'jev-spotlight';
export const inject = ['tools'];

const DEFAULTS = {
  enabled: true,
  minLines: 80,
  minChars: 3500,
  headLines: 5,
  tailLines: 8,
  chunkLines: 15,
  maxChunks: 40,
  threshold: 0.12,
  minSavingsRatio: 0.15,
  singleLineMinChars: 8000,
  singleLineHeadChars: 800,
  singleLineTailChars: 800,
  singleLineChunkChars: 800,
  singleLineMaxChunks: 30,
  timeoutMs: 8000,
  targetTools: ['bash', 'grep', 'glob', 'web_fetch', 'web_search', 'run_code', 'terminal_read'],
  skipTools: ['read', 'read_image', 'edit', 'write', 'apply_patch', 'str_replace_editor', 'semantic_find'],
};

function mergeSpans(spans) {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const out = [sorted[0].slice()];
  for (let i = 1; i < sorted.length; i++) {
    const prev = out[out.length - 1];
    const cur = sorted[i];
    if (cur[0] <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      out.push(cur.slice());
    }
  }
  return out;
}

function buildChunks(lines, headCount, tailCount, baseChunkLines, maxChunks) {
  const middleStart = headCount;
  const middleEnd = lines.length - tailCount; // exclusive
  const middleLen = middleEnd - middleStart;
  if (middleLen <= 0) return [];

  const chunkSize = Math.max(
    baseChunkLines,
    Math.ceil(middleLen / Math.max(1, maxChunks)),
  );
  const chunks = [];
  let idx = 0;
  for (let start = middleStart; start < middleEnd; start += chunkSize) {
    const end = Math.min(middleEnd, start + chunkSize);
    chunks.push({
      id: `c${idx}`,
      start, // 0-indexed inclusive
      end,   // 0-indexed exclusive
      text: lines.slice(start, end).join('\n'),
    });
    idx++;
  }
  return chunks;
}

function formatTrimmedText(lines, keptSpans, totalLines, backend) {
  const out = [];
  let cursor = 0;
  let keptLines = 0;
  const tag = backend ? `via ${backend}` : 'via jev';
  for (const [start, end] of keptSpans) {
    if (start > cursor) {
      out.push(`[jev-spotlight: omitted lines ${cursor + 1}–${start} (${start - cursor} lines)]`);
    }
    for (let i = start; i < end; i++) {
      out.push(lines[i]);
    }
    keptLines += end - start;
    cursor = end;
  }
  if (cursor < totalLines) {
    out.push(`[jev-spotlight: omitted lines ${cursor + 1}–${totalLines} (${totalLines - cursor} lines)]`);
  }
  out.push(`[jev-spotlight: kept ${keptLines}/${totalLines} lines (${tag})]`);
  return out.join('\n');
}

function selectTargetTextBlock(blocks) {
  if (!Array.isArray(blocks) || blocks.length === 0) return null;
  let bestIdx = -1;
  let bestLen = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b && b.type === 'text' && typeof b.text === 'string' && b.text.length > bestLen) {
      bestIdx = i;
      bestLen = b.text.length;
    }
  }
  return bestIdx >= 0 ? { index: bestIdx, text: blocks[bestIdx].text } : null;
}

function safeArgsPreview(args) {
  try {
    return truncateText(JSON.stringify(args ?? {}), 400);
  } catch {
    return '';
  }
}

function buildCharChunks(text, headChars, tailChars, baseChunkChars, maxChunks) {
  const middleStart = Math.min(headChars, text.length);
  const middleEnd = Math.max(middleStart, text.length - tailChars);
  const middleLen = middleEnd - middleStart;
  if (middleLen <= 0) return [];
  const chunkSize = Math.max(
    baseChunkChars,
    Math.ceil(middleLen / Math.max(1, maxChunks)),
  );
  const chunks = [];
  let idx = 0;
  for (let start = middleStart; start < middleEnd; start += chunkSize) {
    const end = Math.min(middleEnd, start + chunkSize);
    chunks.push({
      id: `c${idx}`,
      start,
      end,
      text: text.slice(start, end),
    });
    idx++;
  }
  return chunks;
}

function formatTrimmedChars(text, keptSpans, totalChars, backend) {
  const out = [];
  let cursor = 0;
  let keptChars = 0;
  const tag = backend ? `via ${backend}` : 'via jev';
  for (const [start, end] of keptSpans) {
    if (start > cursor) {
      out.push(`\n[jev-spotlight: omitted chars ${cursor + 1}–${start} (${start - cursor} chars)]\n`);
    }
    out.push(text.slice(start, end));
    keptChars += end - start;
    cursor = end;
  }
  if (cursor < totalChars) {
    out.push(`\n[jev-spotlight: omitted chars ${cursor + 1}–${totalChars} (${totalChars - cursor} chars)]\n`);
  }
  out.push(`\n[jev-spotlight: kept ${keptChars}/${totalChars} chars (${tag})]`);
  return out.join('');
}

async function trimSingleLineText({
  text,
  toolName,
  toolArgs,
  userTask,
  cfg,
  signal,
}) {
  // 1. If valid compact JSON expands cleanly into enough lines, reuse line-chunk scoring.
  const trimmedRaw = text.trim();
  if (trimmedRaw.startsWith('{') || trimmedRaw.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmedRaw);
      const pretty = JSON.stringify(parsed, null, 2);
      const prettyLines = pretty.split('\n');
      if (prettyLines.length > cfg.headLines + cfg.tailLines + 5) {
        const res = await trimLineText({
          text: pretty,
          lines: prettyLines,
          originalCompareLength: text.length,
          toolName,
          toolArgs,
          userTask,
          cfg,
          signal,
        });
        if (res.trimmed) {
          return res;
        }
        return {
          trimmed: false,
          reason: res.reason === 'no-char-savings' || res.reason === 'insufficient-savings'
            ? res.reason
            : res.reason,
          backend: res.backend,
        };
      }
    } catch {
      // Not valid JSON; fall through to char-chunk trimming.
    }
  }

  // 2. Fallback: char-window chunk scoring for non-JSON single-line blobs.
  const chunks = buildCharChunks(
    text,
    cfg.singleLineHeadChars,
    cfg.singleLineTailChars,
    cfg.singleLineChunkChars,
    cfg.singleLineMaxChunks,
  );
  if (chunks.length === 0) {
    return { trimmed: false, reason: 'no-chunks' };
  }

  const stateLines = [
    `Tool: ${toolName}`,
    `Args: ${safeArgsPreview(toolArgs)}`,
    userTask ? `User task: ${truncateText(userTask, 500)}` : '',
    'Single-line large output split into character chunks. Score each chunk for whether it contains data directly useful for the user task.',
    '',
    ...chunks.map((c) => `[${c.id.toUpperCase()} C${c.start + 1}-${c.end}]\n${truncateText(c.text, 1200)}`),
  ].filter(Boolean);

  const questions = {};
  for (const c of chunks) {
    questions[c.id] = {
      type: 'noul',
      instructions: `Is chunk ${c.id.toUpperCase()} (chars ${c.start + 1}-${c.end}) directly useful, diagnostic, or needed to answer the user task or debug errors?`,
    };
  }

  const res = await decide({
    role: 'dsh-spotlight',
    state: stateLines.join('\n'),
    questions,
    timeoutMs: cfg.timeoutMs,
    signal,
    cacheTtlMs: 30_000,
    meta: {
      summary: `${toolName} ${text.length}C (${chunks.length} char-chunks)`,
    },
  });

  if (!res.ok || !res.answers) {
    return { trimmed: false, reason: 'relay-error', error: res.error };
  }

  const keptSpans = [
    [0, Math.min(cfg.singleLineHeadChars, text.length)],
    [Math.max(0, text.length - cfg.singleLineTailChars), text.length],
  ];
  let scoredChunks = 0;
  for (const c of chunks) {
    const p = probYes(res.answers, c.id);
    if (p === null) {
      keptSpans.push([c.start, c.end]);
    } else {
      scoredChunks++;
      if (p >= cfg.threshold) {
        keptSpans.push([c.start, c.end]);
      }
    }
  }
  if (scoredChunks === 0) {
    return { trimmed: false, reason: 'no-valid-scores' };
  }

  const merged = mergeSpans(keptSpans);
  const keptChars = merged.reduce((sum, [s, e]) => sum + (e - s), 0);
  const savingsRatio = (text.length - keptChars) / text.length;
  if (savingsRatio < cfg.minSavingsRatio) {
    return { trimmed: false, reason: 'insufficient-savings', savingsRatio, backend: res.backend };
  }
  const trimmedText = formatTrimmedChars(text, merged, text.length, res.backend);
  if (trimmedText.length >= text.length * (1 - cfg.minSavingsRatio)) {
    return { trimmed: false, reason: 'no-char-savings', backend: res.backend };
  }

  return {
    trimmed: true,
    text: trimmedText,
    originalLines: 1,
    keptLines: 1,
    savingsRatio: (text.length - trimmedText.length) / text.length,
    backend: res.backend,
    latencyMs: res.latencyMs,
  };
}

async function trimLineText({
  text,
  lines,
  originalCompareLength,
  toolName,
  toolArgs,
  userTask,
  cfg,
  signal,
}) {
  const chunks = buildChunks(
    lines,
    cfg.headLines,
    cfg.tailLines,
    cfg.chunkLines,
    cfg.maxChunks,
  );
  if (chunks.length === 0) {
    return { trimmed: false, reason: 'no-chunks' };
  }

  // Cap preview per chunk so huge single lines don't blow up request size.
  const stateLines = [
    `Tool: ${toolName}`,
    `Args: ${safeArgsPreview(toolArgs)}`,
    userTask ? `User task: ${truncateText(userTask, 500)}` : '',
    'Score each numbered chunk for whether it contains information useful for answering the user task, diagnosing failures, or understanding the tool result.',
    '',
    ...chunks.map((c) => `[${c.id.toUpperCase()} L${c.start + 1}-${c.end}]\n${truncateText(c.text, 1200)}`),
  ].filter(Boolean);

  const questions = {};
  for (const c of chunks) {
    questions[c.id] = {
      type: 'noul',
      instructions: `Is chunk ${c.id.toUpperCase()} (lines ${c.start + 1}-${c.end}) directly useful, diagnostic, or needed to answer the user task or debug errors?`,
    };
  }

  const res = await decide({
    role: 'dsh-spotlight',
    state: stateLines.join('\n'),
    questions,
    timeoutMs: cfg.timeoutMs,
    signal,
    cacheTtlMs: 30_000,
    meta: {
      summary: `${toolName} ${lines.length}L (${chunks.length} chunks)`,
    },
  });

  if (!res.ok || !res.answers) {
    return { trimmed: false, reason: 'relay-error', error: res.error };
  }

  const keptSpans = [
    [0, Math.min(cfg.headLines, lines.length)],
    [Math.max(0, lines.length - cfg.tailLines), lines.length],
  ];

  let scoredChunks = 0;
  for (const c of chunks) {
    const p = probYes(res.answers, c.id);
    if (p === null) {
      // Missing score for a chunk: fail-open by keeping it.
      keptSpans.push([c.start, c.end]);
    } else {
      scoredChunks++;
      if (p >= cfg.threshold) {
        keptSpans.push([c.start, c.end]);
      }
    }
  }

  if (scoredChunks === 0) {
    return { trimmed: false, reason: 'no-valid-scores' };
  }

  const merged = mergeSpans(keptSpans);
  const keptLines = merged.reduce((sum, [s, e]) => sum + (e - s), 0);
  const savingsRatio = (lines.length - keptLines) / lines.length;
  if (savingsRatio < cfg.minSavingsRatio) {
    return { trimmed: false, reason: 'insufficient-savings', savingsRatio, backend: res.backend };
  }

  const trimmedText = formatTrimmedText(lines, merged, lines.length, res.backend);
  const compareLen = originalCompareLength ?? text.length;
  const maxAllowedLen = originalCompareLength !== undefined
    ? compareLen * (1 - cfg.minSavingsRatio)
    : compareLen;
  if (trimmedText.length >= maxAllowedLen) {
    return { trimmed: false, reason: 'no-char-savings', backend: res.backend };
  }

  return {
    trimmed: true,
    text: trimmedText,
    originalLines: lines.length,
    keptLines,
    savingsRatio: originalCompareLength !== undefined
      ? (compareLen - trimmedText.length) / compareLen
      : savingsRatio,
    backend: res.backend,
    latencyMs: res.latencyMs,
  };
}

function toDshSpotlightFormat(coreResult) {
  let body = coreResult.text
    .replace(/… \[lines (\d+)-(\d+) omitted([^\]]*)\]/g, (_, a, b, rest) => `[jev-spotlight: omitted lines ${a}–${b}${rest}]`)
    .replace(/… \[line (\d+) omitted\]/g, (_, a) => `[jev-spotlight: omitted line ${a}]`)
    .replace(/… \[(\d+) lines omitted: (\d+)-(\d+)(?: \| ([^\]]*))?\]/g, (_, n, a, b, pv) =>
      `[jev-spotlight: omitted lines ${a}–${b} (${n} lines)${pv ? ` | ${pv}` : ''}]`);
  return `${body.replace(/\s+$/, '')}\n[jev-spotlight: kept ${coreResult.keptLines}/${coreResult.origLines} lines (via ${coreResult.backend})]`;
}

async function trimWithCoreV2({ text, toolName, toolArgs, userTask, cfg, signal }) {
  const args = toolArgs && typeof toolArgs === 'object' ? toolArgs : {};
  const pathStr = typeof args.path === 'string' ? args.path : (typeof args.file_path === 'string' ? args.file_path : '');
  const isRangedRead = toolName === 'read' && (
    /:(\d+(?:-\d+)?|raw)\b/.test(pathStr) ||
    (Number(args.offset ?? args.start_line ?? 1) > 1) ||
    args.limit != null
  );
  const res = await shapeToolOutput(text, {
    toolName,
    intent: userTask || '',
    toolInput: args,
    path: pathStr,
    isRangedRead,
    minChars: 0,
    judge: async ({ state, questions }) => {
      const r = await decide({
        role: 'dsh-spotlight',
        state,
        questions,
        timeoutMs: cfg.timeoutMs,
        signal,
        cacheTtlMs: 30_000,
      });
      return { ok: r.ok, answers: r.answers, backend: r.backend };
    },
  });
  if (!res.changed) {
    return { trimmed: false, reason: res.reason || 'no-change', backend: res.backend };
  }
  const outText = toDshSpotlightFormat(res);
  return {
    trimmed: true,
    text: outText,
    originalLines: res.origLines,
    keptLines: res.keptLines,
    savingsRatio: Math.max(0, (text.length - outText.length) / Math.max(1, text.length)),
    backend: res.backend,
    latencyMs: res.ms,
  };
}

export async function trimToolText({
  text,
  toolName,
  toolArgs,
  userTask,
  cfg = DEFAULTS,
  signal,
}) {
  const resolvedCfg = { ...DEFAULTS, ...cfg };
  const lines = text.split('\n');
  if (lines.length < resolvedCfg.minLines && text.length < resolvedCfg.minChars) {
    return { trimmed: false, reason: 'below-threshold' };
  }
  if (lines.length <= resolvedCfg.headLines + resolvedCfg.tailLines + 5) {
    if (text.length < resolvedCfg.singleLineMinChars) {
      return { trimmed: false, reason: 'too-few-lines' };
    }
    return trimSingleLineText({
      text,
      toolName,
      toolArgs,
      userTask,
      cfg: resolvedCfg,
      signal,
    });
  }

  return trimWithCoreV2({
    text,
    toolName,
    toolArgs,
    userTask,
    cfg: resolvedCfg,
    signal,
  });
}

export function apply(ctx, config = {}) {
  const cfg = {
    ...DEFAULTS,
    ...config,
    targetTools: Array.isArray(config.targetTools) ? config.targetTools : DEFAULTS.targetTools,
    skipTools: Array.isArray(config.skipTools) ? config.skipTools : DEFAULTS.skipTools,
  };
  const targetSet = new Set(cfg.targetTools);
  const skipSet = new Set(cfg.skipTools);

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next();
    if (!isModuleEnabled('spotlight', cfg.enabled)) return decision;
    if (!decision || decision.kind !== 'accept') return decision;
    if (result?.isError) return decision;
    const toolName = exec?.name;
    if (!toolName || skipSet.has(toolName) || !targetSet.has(toolName)) {
      return decision;
    }

    const blocks = decision.content ?? result?.content;
    const target = selectTargetTextBlock(blocks);
    if (!target) return decision;

    const lineCount = target.text.split('\n').length;
    if (lineCount < cfg.minLines && target.text.length < cfg.minChars) {
      return decision;
    }

    const session = exec.agent?.session;
    const events = await readRecentSessionEvents(session, 80);
    // DSH commits the assistant message before dispatching its tools. Its source
    // identifies the real issuer even in sessions with no model-selection event.
    const rootCallId = exec.rootCallId ?? exec.callId;
    let issuer;
    let userTask = '';
    for (let i = events.length - 1; i >= 0 && (!issuer || !userTask); i--) {
      const ev = events[i];
      if (!userTask && ev?.type === 'user/message' && isRealUserMessage(ev.data)) {
        userTask = extractText(ev.data.content).trim();
      }
      if (!issuer && rootCallId && ev?.type === 'assistant/message') {
        const message = ev.data?.message;
        const source = message?.source;
        if (typeof source?.provider === 'string' && source.provider && typeof source.model === 'string' && source.model
          && message.content?.some((block) => block?.type === 'tool-call' && block.id === rootCallId)) {
          issuer = source;
        }
      }
    }
    const trimmed = await trimToolText({
      text: target.text,
      toolName,
      toolArgs: exec.arguments,
      userTask,
      cfg,
      signal: exec.signal,
    });

    if (!trimmed.trimmed) {
      bumpStat('spotlight', 'skipped', 1);
      recordDecision({
        module: 'spotlight',
        role: 'dsh-spotlight-skipped',
        ok: true,
        recordType: 'action',
        meta: {
          summary: `${toolName} skipped (${trimmed.reason ?? 'unknown'})`,
          toolName,
          reason: trimmed.reason ?? 'unknown',
          originalChars: target.text.length,
          originalLines: lineCount,
        },
      });
      return decision;
    }

    bumpStat('spotlight', 'actions', 1);
    const originalChars = target.text.length;
    const trimmedChars = trimmed.text.length;
    const savedChars = Math.max(0, originalChars - trimmedChars);
    const originalTokensEst = estimateTextTokens(target.text);
    const trimmedTokensEst = estimateTextTokens(trimmed.text);
    const charSavingsRatio = originalChars > 0 ? savedChars / originalChars : 0;
    const tokenSavingsRatio = originalTokensEst > 0
      ? Math.max(0, (originalTokensEst - trimmedTokensEst) / originalTokensEst)
      : charSavingsRatio;
    const route = issuer ?? await readSelectedModelFromSession(session);
    recordDecision({
      module: 'spotlight',
      role: 'dsh-spotlight-applied',
      ok: true,
      recordType: 'action',
      backend: trimmed.backend,
      latencyMs: trimmed.latencyMs,
      meta: {
        summary: `${toolName}: ${trimmed.originalLines}L→${trimmed.keptLines}L (-${Math.round(trimmed.savingsRatio * 100)}%)`,
        toolName,
        provider: route?.provider ?? null,
        model: route?.model ?? null,
        sessionId: session?.id ?? exec.agent?.id,
        toolCallId: exec.callId,
        rootCallId,
        originalChars,
        trimmedChars,
        savedChars,
        originalLines: trimmed.originalLines,
        keptLines: trimmed.keptLines,
        charSavingsRatio,
        tokenSavingsRatio,
        originalTokensEst,
        trimmedTokensEst,
        savedTokensEst: Math.max(0, originalTokensEst - trimmedTokensEst),
      },
    });

    const replacedBlocks = blocks.map((b, i) =>
      i === target.index ? { ...b, text: trimmed.text } : b,
    );
    // Strict PostToolDecision union: NEVER include `value` alongside `content`.
    const out = {
      kind: 'accept',
      content: replacedBlocks,
    };
    if (decision.additionalContexts !== undefined) {
      out.additionalContexts = decision.additionalContexts;
    }
    return out;
  });
}
