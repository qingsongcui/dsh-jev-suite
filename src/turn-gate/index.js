import {
  bumpStat,
  decide,
  isModuleEnabled,
  probYes,
  recordDecision,
} from '../core/runtime.js';
import {
  createNoticeUserMessage,
  extractText,
  isRealUserMessage,
  readRecentSessionEvents,
  truncateText,
} from '../core/message.js';

export const name = 'jev-turn-gate';
export const inject = [];

const DEFAULTS = {
  enabled: true,
  maxSteersPerTurn: 1,
  threshold: 0.78,
  timeoutMs: 6000,
  customRules: [], // [{ id, instructions, label }]
};

const BUILTIN_RULES = [
  {
    id: 'unverified_claim',
    label: 'Unverified fix/build claim',
    instructions: 'Did the assistant modify code/config OR claim a fix/build/test passes, WITHOUT running any verification/test/read-back check in this turn (or while ignoring a failed verification result)? Answer No if no code/config changes were claimed or if verification clearly ran and succeeded.',
  },
  {
    id: 'missed_deliverable',
    label: 'Missed explicit deliverable',
    instructions: 'Did the assistant clearly skip or ignore an explicit task, file, or deliverable requested by the user in this turn without explaining why it was blocked or deferred?',
  },
  {
    id: 'violated_constraint',
    label: 'Violated negative constraint',
    instructions: 'Did the assistant directly violate an explicit negative or scoping constraint stated by the user (e.g., "do not edit X", "only do Y", "do not run paid APIs")?',
  },
  {
    id: 'premature_stop',
    label: 'Premature stop with unfinished promise',
    instructions: 'Did the assistant stop by saying it will now go check/edit/run something next, without actually invoking the tool to do it?',
  },
];

const CLAIM_RE = /(?:已修复|已修改|已完成|已搞定|已通过|没问题了|fixed|updated|completed|implemented|passes|all tests pass|done)/i;

function extractTurnSummary(events, turn) {
  let startIdx = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.type === 'turn/start' && events[i].data?.turn === turn) {
      startIdx = i;
      break;
    }
  }
  const slice = startIdx >= 0 ? events.slice(startIdx + 1) : events;
  const userTexts = [];
  const toolCalls = [];
  const toolResults = [];
  const assistantTexts = [];

  for (const ev of slice) {
    if (!ev) continue;
    if (ev.type === 'user/message' && isRealUserMessage(ev.data)) {
      const t = extractText(ev.data.content).trim();
      if (t) userTexts.push(t);
    } else if (ev.type === 'tool/call' && (ev.data?.turn === turn || startIdx >= 0)) {
      toolCalls.push({
        name: ev.data.name,
        args: truncateText(ev.data.arguments ?? '', 180),
      });
    } else if (ev.type === 'tool/result' && (ev.data?.turn === turn || startIdx >= 0)) {
      const msg = ev.data.message;
      toolResults.push({
        name: msg?.source?.toolName ?? msg?.name ?? 'tool',
        isError: Boolean(msg?.isError),
        preview: truncateText(extractText(msg?.content), 160),
      });
    } else if (ev.type === 'assistant/message' && (ev.data?.turn === turn || startIdx >= 0)) {
      const t = extractText(ev.data.message?.content).trim();
      if (t) assistantTexts.push(t);
    }
  }

  return {
    userText: userTexts.join('\n\n'),
    toolCalls,
    toolResults,
    lastAssistantText: assistantTexts[assistantTexts.length - 1] ?? '',
    hadEdits: toolCalls.some((c) => /^(?:edit|write|apply_patch|str_replace_editor)$/.test(c.name)),
  };
}

export function apply(ctx, config = {}) {
  const cfg = {
    ...DEFAULTS,
    ...config,
    customRules: Array.isArray(config.customRules) ? config.customRules : [],
  };
  const steerCounts = new WeakMap();

  ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
    if (!isModuleEnabled('turn-gate', cfg.enabled)) return;
    if (!agent || typeof agent.steer !== 'function') return;

    const prev = steerCounts.get(agent);
    const usedSteers = prev && prev.turn === turn ? prev.steers : 0;
    if (usedSteers >= cfg.maxSteersPerTurn) return;

    const events = await readRecentSessionEvents(agent.session, 200);
    const summary = extractTurnSummary(events, turn);
    if (!summary.lastAssistantText) return;

    // Skip trivially short pure chat turns with no tools and no completion claims.
    const isTrivial =
      summary.toolCalls.length === 0 &&
      summary.userText.length < 60 &&
      summary.lastAssistantText.length < 200 &&
      !CLAIM_RE.test(summary.lastAssistantText);
    if (isTrivial) {
      bumpStat('turn-gate', 'skipped', 1);
      return;
    }

    const rules = [
      ...BUILTIN_RULES,
      ...cfg.customRules
        .filter((r) => r && r.id && r.instructions)
        .map((r) => ({ id: String(r.id), label: String(r.label ?? r.id), instructions: String(r.instructions) })),
    ];

    const stateParts = [
      `User request:\n${truncateText(summary.userText || '(unavailable)', 1800)}`,
      '',
      `Tools executed in turn ${turn} (${summary.toolCalls.length} calls, editedFiles=${summary.hadEdits}):`,
      ...summary.toolCalls.slice(-15).map((c, i) => `  ${i + 1}. ${c.name}(${c.args})`),
      summary.toolResults.length > 0 ? 'Tool outcomes:' : '',
      ...summary.toolResults.slice(-15).map((r, i) => `  ${i + 1}. [${r.isError ? 'ERROR' : 'OK'}] ${r.name}: ${r.preview}`),
      '',
      `Assistant final response:\n${truncateText(summary.lastAssistantText, 2400)}`,
    ];
    const stateText = truncateText(stateParts.filter((x) => x !== undefined).join('\n'), 6000);

    const questions = {};
    for (const rule of rules) {
      questions[rule.id] = { type: 'noul', instructions: rule.instructions };
    }

    const res = await decide({
      role: 'dsh-turn-gate',
      state: stateText,
      questions,
      timeoutMs: cfg.timeoutMs,
      signal,
      meta: {
        summary: `turn ${turn} (${summary.toolCalls.length} tools)`,
      },
    });

    if (!res.ok || !res.answers) return;

    const triggered = [];
    for (const rule of rules) {
      const p = probYes(res.answers, rule.id);
      if (p !== null && p >= cfg.threshold) {
        triggered.push({ id: rule.id, label: rule.label, score: p });
      }
    }

    if (triggered.length === 0) return;

    steerCounts.set(agent, { turn, steers: usedSteers + 1 });
    bumpStat('turn-gate', 'actions', 1);
    recordDecision({
      module: 'turn-gate',
      role: 'dsh-turn-gate-steer',
      ok: true,
      recordType: 'action',
      backend: res.backend,
      latencyMs: res.latencyMs,
      meta: {
        summary: `steered turn ${turn}: ${triggered.map((t) => `${t.id}=${t.score.toFixed(2)}`).join(', ')}`,
        turn,
        rules: triggered.map((t) => t.id),
      },
    });

    const noticeText = [
      '[jev-turn-gate] Pre-stop verification flagged potential gap(s) before closing this turn:',
      ...triggered.map((t) => `- ${t.label} (confidence ${t.score.toFixed(2)})`),
      'Resolve these briefly (or state clearly why they are blocked/not applicable), then finish.',
    ].join('\n');

    agent.steer(
      createNoticeUserMessage(
        'jev-turn-gate',
        `Pre-stop check: ${triggered.map((t) => t.id).join(', ')}`,
        noticeText,
      ),
    );
  });
}
