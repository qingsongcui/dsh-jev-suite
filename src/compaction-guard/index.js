import {
  bumpStat,
  isModuleEnabled,
  recordDecision,
} from '../core/runtime.js';
import {
  createNoticeUserMessage,
  extractText,
  isRealUserMessage,
  truncateText,
} from '../core/message.js';

export const name = 'jev-compaction-guard';
export const inject = [];

const DEFAULTS = {
  enabled: true,
};

const CONSTRAINT_RE = /(?:不要|别|必须|禁止|只能|不能|务必|切记|never|must|don't|do not|only|avoid|required)/i;
const ERROR_LINE_RE = /(?:Error:|Traceback|FAIL\b|failed|exception|ENOENT|ECONNREFUSED|exit code [1-9]|报错|失败|异常)/i;

async function readShadowedEvents(session, shadowedSeqs) {
  const seqs = Array.isArray(shadowedSeqs) ? shadowedSeqs.filter((s) => typeof s === 'number') : [];
  if (typeof session?.readEvents !== 'function' || seqs.length === 0) return [];
  let from = Math.max(0, Math.min(...seqs) - 2);
  let to = Math.max(...seqs) + 1;
  try {
    if (typeof session.seq === 'number') to = Math.min(to, session.seq);
  } catch {
    /* ignore */
  }
  let events = [];
  try {
    events = await session.readEvents(from, to);
  } catch {
    return [];
  }
  if (!Array.isArray(events)) return [];
  const set = new Set(seqs);
  const matched = events.filter((e) => e && set.has(e.seq));
  return matched.length > 0 ? matched : events;
}

export function extractCompactionFacts(events) {
  const userTexts = [];
  const errorLines = [];
  const files = [];
  const constraints = [];
  const seenFiles = new Set();
  const seenErrors = new Set();

  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.type === 'user/message' && isRealUserMessage(ev.data)) {
      const t = extractText(ev.data.content).trim();
      if (t) {
        userTexts.push(t);
        for (const line of t.split('\n')) {
          const l = line.trim();
          if (l && CONSTRAINT_RE.test(l) && constraints.length < 4 && l.length <= 200) {
            constraints.push(l);
          }
        }
      }
    }
    if (ev.type === 'tool/call' && typeof ev.data?.name === 'string') {
      if (['edit', 'write', 'read', 'apply_patch', 'str_replace_editor'].includes(ev.data.name)) {
        try {
          const args = typeof ev.data.arguments === 'string' ? JSON.parse(ev.data.arguments) : ev.data.arguments;
          const p = args?.path ?? args?.file_path ?? args?.filePath ?? args?.target_file;
          if (typeof p === 'string' && p.trim() && !seenFiles.has(p) && files.length < 8) {
            seenFiles.add(p);
            files.push(p);
          }
        } catch {
          /* ignore non-JSON args */
        }
      }
    }
    if (ev.type === 'tool/result') {
      const msg = ev.data?.message;
      const t = extractText(msg?.content);
      if (!t) continue;
      if (msg?.isError || ERROR_LINE_RE.test(t)) {
        const line = t.split('\n').find((l) => ERROR_LINE_RE.test(l)) ?? t.slice(0, 200);
        const key = line.trim().slice(0, 120);
        if (key && !seenErrors.has(key) && errorLines.length < 4) {
          seenErrors.add(key);
          errorLines.push(truncateText(line.trim(), 200));
        }
      }
    }
  }

  const lines = [];
  if (userTexts.length > 0) {
    lines.push(`- 用户目标: ${truncateText(userTexts[userTexts.length - 1], 300).replace(/\s+/g, ' ')}`);
  }
  if (constraints.length > 0) lines.push(`- 明确约束: ${constraints.join(' | ')}`);
  if (errorLines.length > 0) lines.push(`- 关键报错: ${errorLines.join(' || ')}`);
  if (files.length > 0) lines.push(`- 涉及文件: ${files.join(', ')}`);
  return lines.join('\n');
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config };
  const pending = new WeakMap(); // session -> Promise<{ text, seqCount } | null>

  ctx.on('session/event', (session, event) => {
    if (!isModuleEnabled('compaction-guard', cfg.enabled)) return;
    if (!session || event?.type !== 'compaction/summary') return;
    const data = event.data ?? {};
    const shadowedSeqs = Array.isArray(data.shadowedSeqs) ? data.shadowedSeqs : [];
    if (shadowedSeqs.length === 0) return;
    const task = readShadowedEvents(session, shadowedSeqs)
      .then((events) => {
        const text = extractCompactionFacts(events);
        return text ? { text, seqCount: shadowedSeqs.length } : null;
      })
      .catch(() => null);
    pending.set(session, task);
  });

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next();
    if (!isModuleEnabled('compaction-guard', cfg.enabled)) return decision;
    if (!decision || decision.kind !== 'enter') return decision;
    const session = payload?.agent?.session;
    const task = session ? pending.get(session) : null;
    if (!task) return decision;
    pending.delete(session);
    const digest = await task;
    if (!digest?.text) return decision;

    bumpStat('compaction-guard', 'actions', 1);
    recordDecision({
      module: 'compaction-guard',
      role: 'dsh-compaction-guard',
      ok: true,
      recordType: 'action',
      meta: {
        summary: `compacted ${digest.seqCount} events; re-injected key facts`,
        seqCount: digest.seqCount,
      },
    });

    const notice = createNoticeUserMessage(
      'jev-compaction-guard',
      'Key facts preserved across context compaction',
      `[jev-compaction-guard] 刚发生过上下文压缩。以下是压缩前窗口里的关键事实，若仍相关请继续使用/遵守：\n${digest.text}`,
    );
    return {
      ...decision,
      messages: [...(Array.isArray(decision.messages) ? decision.messages : []), notice],
    };
  });
}
