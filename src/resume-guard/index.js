import {
  bumpStat,
  isModuleEnabled,
  recordDecision,
} from '../core/runtime.js';
import {
  createNoticeUserMessage,
  extractText,
  isRealUserMessage,
  readRecentSessionEvents,
  truncateText,
} from '../core/message.js';

export const name = 'jev-resume-guard';
export const inject = [];

const DEFAULTS = {
  enabled: true,
  tailEvents: 300,
};

const CONTINUE_RE = /^(?:继续|接着|接着做|接着干|继续吧|继续干|继续做|继续上次|继续刚才|再试|重试|go on|continue|resume|proceed|try again|retry)[\s。.!！~～,，]*$/i;
// A user-initiated abort only warrants a hint when the user asks to continue;
// error/interrupted/max-tokens endings always get one.
const AUTO_RESUME_KINDS = new Set(['error', 'interrupted', 'max-tokens', 'blocked']);

export function summarizePriorTurn(events, currentTurn) {
  let endIdx = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.type === 'turn/end' && typeof ev.data?.turn === 'number' && ev.data.turn < currentTurn) {
      endIdx = i;
      break;
    }
  }
  if (endIdx < 0) return null;
  const endData = events[endIdx].data ?? {};
  const prevTurn = endData.turn;
  const kind = endData?.reason?.kind ?? 'unknown';
  let userText = '';
  let assistantText = '';
  let toolText = '';
  let toolName = '';

  for (let i = endIdx - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.type === 'turn/end') break;
    if (!userText && ev?.type === 'user/message' && isRealUserMessage(ev.data)) {
      const t = extractText(ev.data.content).trim();
      if (t) userText = t;
    }
    if (!assistantText && ev?.type === 'assistant/message') {
      const t = extractText(ev.data?.message?.content).trim();
      if (t) assistantText = t;
    }
    if (!toolText && !toolName) {
      if (ev?.type === 'tool/result') {
        const msg = ev.data?.message;
        const t = extractText(msg?.content).trim();
        if (t) {
          toolText = t;
          toolName = msg?.toolCallId ?? 'tool';
        }
      } else if (ev?.type === 'tool/call' && typeof ev.data?.name === 'string') {
        toolName = ev.data.name;
      }
    }
  }
  return { prevTurn, kind, userText, assistantText, toolText, toolName };
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config };
  const lastHintTurn = new WeakMap(); // agent -> turn

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next();
    if (!isModuleEnabled('resume-guard', cfg.enabled)) return decision;
    if (!decision || decision.kind !== 'enter') return decision;
    if (payload?.step !== 1) return decision;
    const agent = payload.agent;
    const session = agent?.session;
    if (!session) return decision;
    if (lastHintTurn.get(agent) === payload.turn) return decision;

    const currentUser = (Array.isArray(payload.messages) ? payload.messages : [])
      .filter(isRealUserMessage)
      .map((m) => extractText(m.content).trim())
      .filter(Boolean)
      .join('\n');
    const events = await readRecentSessionEvents(session, cfg.tailEvents);
    const info = summarizePriorTurn(events, payload.turn);
    if (!info) return decision;

    const wantsContinue = CONTINUE_RE.test(currentUser.trim());
    if (!AUTO_RESUME_KINDS.has(info.kind) && !wantsContinue) return decision;
    if (!info.userText && !info.assistantText) return decision;

    lastHintTurn.set(agent, payload.turn);
    bumpStat('resume-guard', 'actions', 1);
    recordDecision({
      module: 'resume-guard',
      role: 'dsh-resume-guard',
      ok: true,
      recordType: 'action',
      meta: {
        summary: `resume hint turn ${info.prevTurn} (${info.kind})`,
        prevTurn: info.prevTurn,
        reason: info.kind,
        wantsContinue,
      },
    });

    const abnormal = AUTO_RESUME_KINDS.has(info.kind) || info.kind === 'aborted';
    const lines = [
      abnormal
        ? `[jev-resume-guard] The previous turn (turn ${info.prevTurn}) ended abnormally: ${info.kind}.`
        : `[jev-resume-guard] Continuing after the previous turn (turn ${info.prevTurn}, completed).`,
      'Before redoing work from scratch, check the current repository/session state and continue from where it stopped.',
    ];
    if (info.userText) lines.push(`Previous user request:\n${truncateText(info.userText, 700)}`);
    if (info.assistantText) lines.push(`Last assistant output:\n${truncateText(info.assistantText, 500)}`);
    if (info.toolText) lines.push(`Last tool output (${info.toolName}):\n${truncateText(info.toolText, 400)}`);

    const notice = createNoticeUserMessage(
      'jev-resume-guard',
      `Resume after turn ${info.prevTurn} ${info.kind}`,
      lines.join('\n'),
    );
    return {
      ...decision,
      messages: [...(Array.isArray(decision.messages) ? decision.messages : []), notice],
    };
  });
}
