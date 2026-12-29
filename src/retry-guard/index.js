import {
  bumpStat,
  decide,
  isModuleEnabled,
  probYes,
  recordDecision,
} from '../core/runtime.js';
import { truncateText } from '../core/message.js';

export const name = 'jev-retry-guard';
export const inject = [];

const DEFAULTS = {
  enabled: true,
  timeoutMs: 1500,
  maxChecksPerTurn: 2,
  blockThreshold: 0.85,
  retryThreshold: 0.30,
};

// Failures that retrying the identical request cannot fix (0ms local rule).
const TERMINAL_CODES = new Set([
  'AUTH',
  'INVALID_REQUEST',
  'INVALID_MODEL',
  'INVALID_MODEL_REASONING',
  'INVALID_MODEL_MAX_TOKENS',
  'INVALID_MODEL_INFO',
  'INVALID_MODEL_CONTEXT',
  'INVALID_PREPARED_CALL',
  'UNSUPPORTED_REASONING_EFFORT',
  'NO_ADAPTER',
  'MISSING_CREDENTIAL',
  'INVALID_CREDENTIAL',
]);
const PERMANENT_HTTP = new Set([400, 401, 403, 404, 422]);

export function isPermanentFailure(failure) {
  if (!failure || typeof failure !== 'object') return false;
  const code = String(failure.code ?? '').toUpperCase();
  // Context overflow is recoverable by dsh-compaction-basic's overflow path,
  // which also listens on agent/request-error. Never short-circuit it here.
  if (code === 'CONTEXT_WINDOW_EXCEEDED') return false;
  if (TERMINAL_CODES.has(code)) return true;
  const status = Number(failure.status);
  return PERMANENT_HTTP.has(status);
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config };
  const checks = new WeakMap(); // agent -> { turn, count }
  let untracked = { turn: -1, count: 0 };

  ctx.on(
    'agent/request-error',
    async (payload, next) => {
      if (!isModuleEnabled('retry-guard', cfg.enabled)) return next();
      const { agent, failure, retryPolicy, signal, provider, turn, step } = payload ?? {};
      if (signal?.aborted) return undefined; // cancellation wins; never retry
      if (!failure) return next();

      const code = String(failure.code ?? '');
      const status = failure.status;
      if (isPermanentFailure(failure)) {
        bumpStat('retry-guard', 'actions', 1);
        recordDecision({
          module: 'retry-guard',
          role: 'dsh-retry-guard',
          ok: true,
          recordType: 'action',
          meta: {
            summary: `no-retry (${code || status})`,
            decision: 'no-retry',
            rule: 'permanent',
            provider,
            turn,
            step,
          },
        });
        return undefined;
      }

      const wouldRetry = retryPolicy !== undefined
        && (retryPolicy.mode === 'always'
          || (Array.isArray(retryPolicy.retryableCodes) && retryPolicy.retryableCodes.includes(code)));
      if (!wouldRetry) return next();

      const canTrack = Boolean(agent) && typeof agent === 'object';
      const prev = canTrack ? checks.get(agent) : untracked;
      const used = prev && prev.turn === turn ? prev.count : 0;
      if (used >= cfg.maxChecksPerTurn) return next();
      if (canTrack) checks.set(agent, { turn, count: used + 1 });
      else untracked = { turn, count: used + 1 };

      const res = await decide({
        role: 'dsh-retry-guard',
        state: [
          `Provider: ${provider ?? ''}`,
          `Failure code: ${code}${status ? ` (HTTP ${status})` : ''}`,
          `Failure message: ${truncateText(String(failure.message ?? ''), 600)}`,
        ].join('\n'),
        questions: {
          transient_recoverable: {
            type: 'noul',
            instructions: 'Is this failure a transient provider hiccup, rate limit, overload, or network timeout that a single automatic retry (after a short backoff) is likely to resolve?',
          },
          permanently_futile: {
            type: 'noul',
            instructions: 'Does the error clearly indicate that retrying the identical request will fail again — e.g. invalid credentials/permissions, nonexistent or invalid model, malformed request, content policy refusal, exhausted account quota, or unsupported parameter?',
          },
        },
        timeoutMs: cfg.timeoutMs,
        signal,
        meta: { summary: `retry check ${code}${status ? ` ${status}` : ''}`, provider, turn, step },
      });

      if (!res.ok || !res.answers) return next(); // fail-open: keep the default retry policy
      const transient = probYes(res.answers, 'transient_recoverable') ?? 0;
      const futile = probYes(res.answers, 'permanently_futile') ?? 0;
      if (futile >= cfg.blockThreshold && transient < cfg.retryThreshold) {
        bumpStat('retry-guard', 'actions', 1);
        recordDecision({
          module: 'retry-guard',
          role: 'dsh-retry-guard',
          ok: true,
          recordType: 'action',
          backend: res.backend,
          latencyMs: res.latencyMs,
          meta: {
            summary: `no-retry (${code} futile=${futile.toFixed(2)} transient=${transient.toFixed(2)})`,
            decision: 'no-retry',
            rule: 'judge',
            provider,
            turn,
            step,
          },
        });
        return undefined;
      }
      return next();
    },
    { prepend: true },
  );
}
