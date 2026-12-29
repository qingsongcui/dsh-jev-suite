import {
  bumpStat,
  decide,
  isModuleEnabled,
  probYes,
  recordDecision,
} from '../core/runtime.js';
import {
  createNoticeUserMessage,
  extractLatestUserText,
  truncateText,
} from '../core/message.js';

export const name = 'jev-parallel-guide';
export const inject = [];

const DEFAULTS = {
  enabled: true,
  minPromptChars: 60,
  timeoutMs: 5000,
  subagentCheap: null, // Optional: { provider, model, reasoning_effort }
  thresholds: {
    has_multiple_subtasks: 0.70,
    independent_parallelizable: 0.70,
    granularity_above_floor: 0.65,
    clean_merge_boundary: 0.65,
    wall_time_win: 0.65,
    context_isolation_value: 0.72,
    model_arbitrage_fit: 0.65,
  },
};

const STRONG_LIST_RE =
  /(?:(?:^|\n)\s*(?:\d+[\.\)、]|[-*•])\s+\S+[\s\S]*?\n\s*(?:\d+[\.\)、]|[-*•])\s+\S+|(?:^|[；;。\s])1[\.\)、]\s*\S+[\s\S]*?(?:[；;。\n]\s*)2[\.\)、]\s*\S+)/;
const EXPLICIT_PARALLEL_RE =
  /(?:并行|并发|分开[做写给查]|各自[做写查改列]|单独[做写查改审]|in parallel|simultaneously|separately)/i;
const MULTI_CLAUSE_SEP_RE = /[；;\n]/;
const MULTI_WORK_MARKER_RE = /(?:分别|各自|同时|另外|再顺便|and also)/i;

export function shouldCheckParallel(userText, minPromptChars = DEFAULTS.minPromptChars) {
  const text = String(userText ?? '').trim();
  if (!text) return false;
  if (text.length >= 30 && STRONG_LIST_RE.test(text)) return true;
  if (text.length < minPromptChars) return false;
  if (EXPLICIT_PARALLEL_RE.test(text)) return true;
  if (MULTI_CLAUSE_SEP_RE.test(text) && MULTI_WORK_MARKER_RE.test(text)) return true;
  return false;
}

const PARALLEL_QUESTIONS = {
  has_multiple_subtasks: {
    type: 'noul',
    instructions: 'Does the user request contain at least 2 distinct, actionable work items (not merely background context plus a single task)?',
  },
  independent_parallelizable: {
    type: 'noul',
    instructions: 'Are those subtasks genuinely independent and parallelizable — no strong sequential dependency and no likely write conflicts on the same files or shared state?',
  },
  wall_time_win: {
    type: 'noul',
    instructions: 'Would running those subtasks in parallel subagents meaningfully reduce total wall-clock time compared with doing them sequentially (exceeding the ~5–15s cold-start and merge overhead)?',
  },
  context_isolation_value: {
    type: 'noul',
    instructions: 'Does at least one subtask involve heavy exploration, codebase search, web research, or noisy test logs whose intermediate output should stay isolated inside a subagent to protect the main context window and prompt cache?',
  },
  granularity_above_floor: {
    type: 'noul',
    instructions: 'Does each proposed parallel branch require substantial multi-step work (roughly 2–3+ tool calls or multi-file analysis/edits), NOT a trivial 1-step lookup that the main model could answer immediately?',
  },
  clean_merge_boundary: {
    type: 'noul',
    instructions: 'Do the subtasks have clear, separate file, module, or deliverable boundaries so integrating their results will be straightforward without heavy conflict resolution?',
  },
  model_arbitrage_fit: {
    type: 'noul',
    instructions: 'Can at least one subtask (e.g., read-only research, file discovery, boilerplate, or isolated check) be cleanly delegated to a faster/cheaper subagent model rather than the main model?',
  },
};

export function evaluateParallelGate(probs, thresholds = DEFAULTS.thresholds) {
  const get = (k) => (typeof probs?.[k] === 'number' ? probs[k] : 0);
  const checks = {
    has_multiple_subtasks: get('has_multiple_subtasks') >= thresholds.has_multiple_subtasks,
    independent_parallelizable: get('independent_parallelizable') >= thresholds.independent_parallelizable,
    granularity_above_floor: get('granularity_above_floor') >= thresholds.granularity_above_floor,
    clean_merge_boundary: get('clean_merge_boundary') >= thresholds.clean_merge_boundary,
    wall_time_win: get('wall_time_win') >= thresholds.wall_time_win,
    context_isolation_value: get('context_isolation_value') >= thresholds.context_isolation_value,
  };
  const mandatoryOk =
    checks.has_multiple_subtasks &&
    checks.independent_parallelizable &&
    checks.granularity_above_floor &&
    checks.clean_merge_boundary;
  const roiOk = checks.wall_time_win || checks.context_isolation_value;
  const pass = mandatoryOk && roiOk;
  const arbitrage = get('model_arbitrage_fit') >= thresholds.model_arbitrage_fit;
  return { pass, mandatoryOk, roiOk, arbitrage, checks };
}

function hasSubagentTool(ctx) {
  try {
    const tools = ctx.get?.('tools');
    if (!tools) return true; // If tools service unavailable in unit mock, allow.
    const all = typeof tools.getAll === 'function' ? tools.getAll() : [];
    if (!Array.isArray(all) || all.length === 0) return true;
    return all.some((t) => /^(?:subagent|spawn_agent|task|team_task_create|delegate)/i.test(t?.name ?? ''));
  } catch {
    return true;
  }
}

export function apply(ctx, config = {}) {
  const cfg = {
    ...DEFAULTS,
    ...config,
    thresholds: { ...DEFAULTS.thresholds, ...(config.thresholds ?? {}) },
  };

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next();
    if (!isModuleEnabled('parallel-guide', cfg.enabled)) return decision;
    if (!decision || decision.kind !== 'enter') return decision;
    if (payload?.step !== 1) return decision;
    if (!hasSubagentTool(ctx)) return decision;

    const userText = extractLatestUserText(payload.messages);
    if (!shouldCheckParallel(userText, cfg.minPromptChars)) {
      return decision;
    }

    const res = await decide({
      role: 'dsh-parallel-guide',
      state: `User task:\n${truncateText(userText, 2400)}`,
      questions: PARALLEL_QUESTIONS,
      timeoutMs: cfg.timeoutMs,
      signal: payload.signal,
      cacheTtlMs: 60_000,
      meta: {
        summary: `step 1 (${userText.length} chars)`,
      },
    });

    if (!res.ok || !res.answers) return decision;

    const probs = {};
    for (const k of Object.keys(PARALLEL_QUESTIONS)) {
      probs[k] = probYes(res.answers, k) ?? 0;
    }
    const verdict = evaluateParallelGate(probs, cfg.thresholds);
    if (!verdict.pass) {
      bumpStat('parallel-guide', 'skipped', 1);
      return decision;
    }

    bumpStat('parallel-guide', 'actions', 1);
    recordDecision({
      module: 'parallel-guide',
      role: 'dsh-parallel-guide-hint',
      ok: true,
      recordType: 'action',
      backend: res.backend,
      latencyMs: res.latencyMs,
      meta: {
        summary: `parallel=YES (indep=${probs.independent_parallelizable.toFixed(2)}, time=${probs.wall_time_win.toFixed(2)}, iso=${probs.context_isolation_value.toFixed(2)})`,
        arbitrage: Boolean(verdict.arbitrage),
      },
    });

    const bullets = [
      '- Launch independent, non-overlapping subtasks in parallel in one assistant turn so you save wall-clock time and isolate noisy intermediate exploration out of the main context.',
      '- Assign clear file/module/output boundaries to each branch to keep integration clean and conflict-free.',
    ];
    if (verdict.arbitrage) {
      const cheap = cfg.subagentCheap;
      const route = cheap?.provider && cheap?.model
        ? ` (e.g. provider="${cheap.provider}", model="${cheap.model}"${cheap.reasoning_effort ? `, reasoning_effort="${cheap.reasoning_effort}"` : ''}; confirm with list_subagent_models first)`
        : '';
      bullets.push(`- Prefer a faster/cheaper subagent model for read-only discovery, search, or self-contained mechanical branches${route}.`);
    }
    const hint = createNoticeUserMessage(
      'jev-parallel-guide',
      'Parallel delegation candidate',
      `[jev-parallel-guide] This request passed the 6-axis parallel-delegation gate (independent=${probs.independent_parallelizable.toFixed(2)}, wall_time=${probs.wall_time_win.toFixed(2)}, isolation=${probs.context_isolation_value.toFixed(2)}, granularity=${probs.granularity_above_floor.toFixed(2)}, boundary=${probs.clean_merge_boundary.toFixed(2)}).\n${bullets.join('\n')}`,
    );

    return {
      ...decision,
      messages: [...(decision.messages ?? []), hint],
    };
  });
}
