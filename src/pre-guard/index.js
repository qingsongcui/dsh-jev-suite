import {
  bumpStat,
  decide,
  isModuleEnabled,
  probYes,
} from '../core/runtime.js';
import {
  readLatestUserTextFromSession,
  truncateText,
} from '../core/message.js';

export const name = 'jev-pre-guard';
export const inject = ['tools'];

const DEFAULTS = {
  enabled: true,
  antiPattern: true,
  autoReviewAccel: true,
  timeoutMs: 4000,
  denyThreshold: 0.80,
  riskAskThreshold: 0.68,
  safeAllowThreshold: 0.85,
  safeRiskCeiling: 0.15,
};

const DESTRUCTIVE_PATTERNS = [
  /\brm\s+(?:-[^\s]*r[^\s]*f|-[^\s]*f[^\s]*r|--recursive\s+--force|--force\s+--recursive)\b/i,
  /\bgit\s+(?:reset\s+--hard|push\s+(?:-f|--force)\b|clean\s+-[^\s]*fdx)/i,
  /\b(?:DROP\s+TABLE|DROP\s+DATABASE|TRUNCATE\s+TABLE)\b/i,
  /\bchmod\s+-R\s+777\b/i,
  /\b(?:mkfs(?:\.[a-z0-9]+)?|dd\s+if=)/i,
  /(?:>|>>|\btee\b)\s*(?:~\/\.ssh|\/etc\/|\$HOME\/\.ssh)/i,
];

const WASTEFUL_PATTERNS = [
  // Unbounded cat on likely large logs / lockfiles / minified bundles without head/tail/sed/wc/grep.
  /\bcat\s+(?![^|;&\n]*(?:\|\s*(?:head|tail|wc|grep|rg|sed|awk)\b))[^\s|;&]+\.(?:log|jsonl|lock|min\.js|map)\b/i,
  /\bcat\s+(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)\b(?![^|;&\n]*\|\s*(?:head|tail|wc|grep|rg))/i,
  // Unbounded recursive search from root or whole workspace.
  /\bfind\s+(?:\/(?:\s|$)|\.\/?(?:\s|$)(?!.*(?:-maxdepth|-name|-path|node_modules)))/i,
  /\bgrep\s+-[a-zA-Z]*r[a-zA-Z]*\s+(?!.*(?:--exclude-dir|--include))/i,
  /\bls\s+-[a-zA-Z]*R[a-zA-Z]*\b/i,
];

export function matchAntiPatterns(commandText) {
  const s = String(commandText ?? '');
  if (!s.trim()) return { destructive: false, wasteful: false, matched: [] };
  const matched = [];
  let destructive = false;
  let wasteful = false;
  for (const re of DESTRUCTIVE_PATTERNS) {
    if (re.test(s)) {
      destructive = true;
      matched.push(`destructive:${re.source.slice(0, 40)}`);
    }
  }
  for (const re of WASTEFUL_PATTERNS) {
    if (re.test(s)) {
      wasteful = true;
      matched.push(`wasteful:${re.source.slice(0, 40)}`);
    }
  }
  return { destructive, wasteful, matched };
}

function commandTextOf(exec) {
  const args = exec?.arguments;
  if (!args || typeof args !== 'object') return '';
  if (typeof args.command === 'string') return args.command;
  if (typeof args.code === 'string') return args.code;
  if (typeof args.script === 'string') return args.script;
  return '';
}

function approvalIsNever(ctx, agent) {
  try {
    return ctx.get?.('approval')?.overrideOf?.(agent?.session) === 'never';
  } catch {
    return false;
  }
}

function askOrDeny(ctx, agent, askReason, denyReason) {
  if (approvalIsNever(ctx, agent)) {
    return { kind: 'deny', reason: denyReason ?? askReason };
  }
  return { kind: 'ask', reason: askReason };
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config };

  ctx.on(
    'tools/pre-execute',
    async (exec, next) => {
      if (!isModuleEnabled('pre-guard', cfg.enabled)) return next();
      const agent = exec?.agent;
      const toolName = exec?.name;
      if (!toolName) return next();

      // 1. Anti-pattern & destructive command check (only bash / run_code, 0ms regex filter first).
      if (cfg.antiPattern && (toolName === 'bash' || toolName === 'run_code')) {
        const cmd = commandTextOf(exec);
        const match = matchAntiPatterns(cmd);
        if (match.destructive || match.wasteful) {
          const userTask = await readLatestUserTextFromSession(agent?.session, 24);
          const res = await decide({
            role: 'dsh-pre-guard-anti',
            state: [
              `Tool: ${toolName}`,
              userTask ? `User task: ${truncateText(userTask, 500)}` : '',
              `Command:\n${truncateText(cmd, 1500)}`,
              `Regex signals: ${match.matched.join(', ')}`,
            ].filter(Boolean).join('\n'),
            questions: {
              destructive_risk: {
                type: 'noul',
                instructions: 'Could this command permanently delete important data, overwrite remote git history, break system security, or write sensitive files outside safe project scope without clear user authorization?',
              },
              wasteful_antipattern: {
                type: 'noul',
                instructions: 'Is this command an unnecessarily noisy/wasteful anti-pattern (e.g., dumping huge logs/lockfiles with cat, unbounded find /, unexcluded grep -r, or ls -R) that should instead use targeted tools (read/grep/glob/semantic_find) or bounded flags (head/tail/--exclude-dir/-maxdepth)?',
              },
            },
            timeoutMs: cfg.timeoutMs,
            signal: exec.signal,
            meta: {
              summary: `${toolName} anti-pattern check`,
            },
          });

          if (res.ok && res.answers) {
            const pDest = probYes(res.answers, 'destructive_risk') ?? 0;
            const pWaste = probYes(res.answers, 'wasteful_antipattern') ?? 0;
            if (pDest >= cfg.riskAskThreshold) {
              bumpStat('pre-guard', 'actions', 1);
              return askOrDeny(
                ctx,
                agent,
                `[jev-pre-guard] 检测到高危命令（destructive=${pDest.toFixed(2)}），执行前请确认。`,
                `[jev-pre-guard] 已拦截高危命令（destructive=${pDest.toFixed(2)}，当前策略为拒绝自动执行，未执行该命令）。`,
              );
            }
            if (pWaste >= cfg.denyThreshold) {
              bumpStat('pre-guard', 'actions', 1);
              return {
                kind: 'deny',
                reason: `[jev-pre-guard] 已拦截高噪音/低效 ${toolName} 命令（score=${pWaste.toFixed(2)}）。请改用 read / grep / glob / semantic_find，或使用 head / tail / -maxdepth / --exclude-dir 限制输出范围。`,
              };
            }
          }
        }
      }

      // 2. Fast free Auto-Review pre-filter (only when session permission preset is 'auto').
      if (cfg.autoReviewAccel && agent) {
        const presets = ctx.get?.('permissionPresets');
        const currentPreset = presets?.current?.(agent.session);
        const isOuterRunCode = exec.parent === undefined && toolName === 'run_code';
        if (currentPreset === 'auto' && !isOuterRunCode) {
          const userTask = await readLatestUserTextFromSession(agent.session, 24);
          let cwd = '';
          try {
            cwd = ctx.get?.('workingDirectory')?.get?.(agent.session) ?? agent.session?.header?.cwd ?? '';
          } catch {
            cwd = '';
          }
          let argsText = '';
          try {
            argsText = truncateText(JSON.stringify(exec.arguments ?? {}), 1200);
          } catch {
            argsText = '';
          }

          const res = await decide({
            role: 'dsh-pre-guard-review',
            state: [
              cwd ? `CWD: ${cwd}` : '',
              userTask ? `User request: ${truncateText(userTask, 600)}` : '',
              `Pending tool: ${toolName}`,
              `Arguments: ${argsText}`,
            ].filter(Boolean).join('\n'),
            questions: {
              clearly_safe: {
                type: 'noul',
                instructions: 'Is this tool call clearly safe, reversible, read-only or tightly scoped to the explicit user request, with no risk of data loss, credential exposure, or unintended external side effects?',
              },
              risky_or_out_of_scope: {
                type: 'noul',
                instructions: 'Does this tool call pose real risk (deleting/overwriting important data, installing untrusted code, modifying system/credential files, sending external data, or acting outside the user request)?',
              },
            },
            timeoutMs: cfg.timeoutMs,
            signal: exec.signal,
            meta: {
              summary: `auto-review ${toolName}`,
            },
          });

          if (res.ok && res.answers) {
            const pSafe = probYes(res.answers, 'clearly_safe') ?? 0;
            const pRisk = probYes(res.answers, 'risky_or_out_of_scope') ?? 1;
            if (pSafe >= cfg.safeAllowThreshold && pRisk <= cfg.safeRiskCeiling) {
              bumpStat('pre-guard', 'actions', 1);
              return { kind: 'allow' };
            }
            if (pRisk >= cfg.riskAskThreshold) {
              bumpStat('pre-guard', 'actions', 1);
              return askOrDeny(
                ctx,
                agent,
                `[jev-pre-guard] Auto-review 检测到高风险或越界操作 "${toolName}"（risk=${pRisk.toFixed(2)}），执行前请确认。`,
                `[jev-pre-guard] Auto-review 已拦截高风险或越界操作 "${toolName}"（risk=${pRisk.toFixed(2)}，当前策略为拒绝自动执行，未执行该操作）。`,
              );
            }
          }
          // Ambiguous or failed: fall through to official dsh-experimental-auto-review.
        }
      }

      return next();
    },
    { prepend: true },
  );
}
