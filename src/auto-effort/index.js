import {
  bumpStat,
  clamp01,
  decide,
  isModuleEnabled,
  probYes,
  recordDecision,
} from '../core/runtime.js';
import {
  extractLatestUserMessage,
  extractText,
  truncateText,
} from '../core/message.js';
import { createAutoTurnCache } from './turn-cache.js';

export const name = 'jev-auto-effort';
export const inject = ['llm'];

export const EFFORT_LADDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export const AUTO_EFFORT_ID = 'auto';

const BYPASS_SET = new WeakSet();

const DEFAULTS = {
  enabled: true,
  timeoutMs: 3500,
  respectUiCeiling: true,
  lockSpecificEffort: true,
  autoCeiling: 'max',
  autoFallbackEffort: 'high',
  decorateCatalog: true,
  uiAutoLabel: 'Auto（智能）',
  defaultFloor: 'medium',
  modelFloors: {
    deepseek: 'medium',
    kimi: 'medium',
    'hy4.1': 'medium',
    minimax: 'medium',
  },
  escalateOnToolErrors: 2,
  thresholds: {
    high: 0.35,
    xhigh: 0.75,
    max: 0.96,
  },
};

const ULTRATHINK_RE = /(?:^|\s)(?:ultrathink|深想|拉满思考)(?:\s|$)/i;
const CHILLAX_RE = /(?:^|\s)(?:chillax|快答|轻思考)(?:\s|$)/i;
const TRIVIAL_ACK_RE = /^(?:好的?|好滴|好嘞|行|可以|嗯+|哦|ok(?:ay)?|yes|yep|no|nope|继续|接着|继续吧|继续干|继续做|go on|continue|proceed|谢谢|多谢|thanks?|thx|收到|明白|了解|知道了)[\s,，.。!！~～]*$/i;

export function isTrivialAck(text) {
  const s = String(text ?? '').trim();
  return s.length > 0 && s.length <= 24 && TRIVIAL_ACK_RE.test(s);
}
const ERROR_STACK_RE = /(?:Error:|TypeError|ReferenceError|SyntaxError|Traceback \(most recent call last\)|Exception:|FAIL\b|panic:|ENOENT|ECONNREFUSED|status\s+[45]\d{2}|报错|栈溢出|崩溃|死锁)/i;
const TOOL_DENIED_OR_CANCELLED_RE = /^\s*(?:error:\s*)?(?:(?:tool(?: call| execution)? |operation |request )?(?:was )?(?:cancelled|canceled|aborted|denied|rejected)\b|permission denied\b|(?:the )?user (?:denied|rejected|cancelled|canceled)\b|approval for tool "[^"]+" was cancelled\b|(?:用户)?(?:已)?(?:取消|拒绝)|权限不足)/i;

export const EFFORT_QUESTIONS = {
  deterministic_exec: {
    type: 'noul',
    instructions: 'Are the path, target files/commands, and exact requested action already explicit and unambiguous, making this straightforward deterministic execution, copying, formatting, or simple lookup?',
  },
  low_impact_recoverable: {
    type: 'noul',
    instructions: 'Is the impact on the final outcome minor, with mistakes immediately obvious and almost zero cost to retry or revert?',
  },
  outcome_critical: {
    type: 'noul',
    instructions: 'Is this high-stakes for the final outcome — core architecture, critical business/financial/security logic, global config, irreversible changes, or expensive rework if wrong?',
  },
  visible_quality_gap: {
    type: 'noul',
    instructions: 'Would deeper reasoning visibly widen output quality — e.g., trade-off analysis, architecture/system design, visual/aesthetic craft, product or strategy judgment, nuanced writing, or multi-constraint synthesis?',
  },
  high_uncertainty: {
    type: 'noul',
    instructions: 'Does this involve high uncertainty — unknown root-cause debugging, ambiguous requirements hiding blind spots, or subtle cross-module edge cases?',
  },
  multi_step_synthesis: {
    type: 'noul',
    instructions: 'Does this require coordinating multiple files, modules, constraints, or multi-stage reasoning before acting?',
  },
};

export function effortIndex(level) {
  return EFFORT_LADDER.indexOf(level);
}

export function resolveFloor(provider, model, cfg = DEFAULTS) {
  const hay = `${provider ?? ''}/${model ?? ''}`.toLowerCase();
  const floors = cfg.modelFloors ?? {};
  for (const [needle, level] of Object.entries(floors)) {
    if (needle && hay.includes(needle.toLowerCase()) && effortIndex(level) >= 0) {
      return level;
    }
  }
  return effortIndex(cfg.defaultFloor) >= 0 ? cfg.defaultFloor : 'medium';
}

export function resolveEffortBounds(provider, model, uiEffort, cfg = DEFAULTS) {
  const floor = resolveFloor(provider, model, cfg);
  let ceiling = 'max';
  if (cfg.respectUiCeiling && typeof uiEffort === 'string' && effortIndex(uiEffort) >= 0) {
    ceiling = uiEffort;
  }
  // Ensure floor <= ceiling when user explicitly picked a lower UI ceiling (e.g. 'low').
  if (effortIndex(floor) > effortIndex(ceiling)) {
    return { floor: ceiling, ceiling };
  }
  return { floor, ceiling };
}

export function clampEffort(level, floor, ceiling) {
  let idx = effortIndex(level);
  if (idx < 0) idx = effortIndex(floor);
  const fIdx = Math.max(0, effortIndex(floor));
  const cIdx = Math.max(fIdx, effortIndex(ceiling));
  if (idx < fIdx) idx = fIdx;
  if (idx > cIdx) idx = cIdx;
  return EFFORT_LADDER[idx];
}

export function scoreEffort(probs, features = {}, bounds = { floor: 'medium', ceiling: 'max' }, thresholds = DEFAULTS.thresholds) {
  const d = clamp01(probs?.deterministic_exec ?? 0);
  const l = clamp01(probs?.low_impact_recoverable ?? 0);
  const c = clamp01(probs?.outcome_critical ?? 0);
  const q = clamp01(probs?.visible_quality_gap ?? 0);
  const u = clamp01(probs?.high_uncertainty ?? 0);
  const m = clamp01(probs?.multi_step_synthesis ?? 0);

  const peakUp = Math.max(c, q, u);
  const avgUp = (c + q + u + 0.5 * m) / 3.5;
  const upScore = 0.55 * peakUp + 0.45 * avgUp;
  const downScore = 0.60 * d + 0.40 * l;
  const contextBoost = (features.hasErrorStack ? 0.08 : 0) + (features.isLongMultiConstraint ? 0.06 : 0);
  const netScore = clamp01(upScore - 0.35 * downScore + contextBoost);

  let rawEffort;
  let rule = 'score';

  // Only simple, reversible work may drop below the ordinary medium tier.
  if (d >= 0.78 && l >= 0.70 && c < 0.40 && q < 0.45 && u < 0.40 && m < 0.50
    && !features.hasErrorStack && !features.isLongMultiConstraint) {
    rawEffort = bounds.floor;
    rule = 'deterministic-floor';
  } else {
    if (netScore < thresholds.high) rawEffort = 'medium';
    else if (netScore < thresholds.xhigh) rawEffort = 'high';
    else if (netScore >= thresholds.max && m >= 0.90 && c >= 0.90 && u >= 0.85) rawEffort = 'max';
    else rawEffort = 'xhigh';

    // Hard rule 2: high-stakes / uncertainty / visible-gap spikes enforce minimum floors.
    const spikes = [
      c >= 0.80,
      u >= 0.82,
      q >= 0.80 && d < 0.50,
    ].filter(Boolean).length;

    if (spikes >= 2 && effortIndex(rawEffort) < effortIndex('xhigh')) {
      rawEffort = 'xhigh';
      rule = 'spike-2-xhigh';
    } else if (spikes === 1 && effortIndex(rawEffort) < effortIndex('high')) {
      rawEffort = 'high';
      rule = 'spike-1-high';
    }
  }

  // Optional tool-error escalation (+1 notch).
  const bump = Number(features.toolErrorBump ?? 0);
  if (bump > 0) {
    const idx = Math.min(EFFORT_LADDER.length - 1, effortIndex(rawEffort) + bump);
    rawEffort = EFFORT_LADDER[idx];
    rule = `${rule}+errbump`;
  }

  const effort = clampEffort(rawEffort, bounds.floor, bounds.ceiling);
  return {
    effort,
    rawEffort,
    netScore: Number(netScore.toFixed(3)),
    upScore: Number(upScore.toFixed(3)),
    downScore: Number(downScore.toFixed(3)),
    rule,
  };
}

function previousAssistantSnippet(messages, userIdx) {
  for (let i = userIdx - 1; i >= 0; i--) {
    if (messages[i]?.role === 'assistant') return truncateText(extractText(messages[i].content).trim(), 300);
  }
  return '';
}

function hasRepeatedToolFailures(messages, userIdx, threshold) {
  let seen;
  if (!(threshold > 0)) return false;
  for (let i = messages.length - 1; i > userIdx; i--) {
    const m = messages[i];
    if (m?.role !== 'tool' || !m.isError) continue;
    const id = m.toolCallId ?? m.source?.callId ?? m.id;
    if (!id || seen?.has(id) || TOOL_DENIED_OR_CANCELLED_RE.test(extractText(m.content))) continue;
    (seen ??= new Set()).add(id);
    if (seen.size >= threshold) return true;
  }
  return false;
}

function isLongMultiConstraintText(text) {
  if (text.length < 220) return false;
  const markers = (text.match(/(?:\n\s*(?:\d+[\.\)]|[-*•])|必须|严禁|不能|不要|同时|另外|约束|红线)/g) ?? []).length;
  return markers >= 2 || text.length >= 500;
}

export function snapToSupportedEffort(target, supportedIds) {
  if (!Array.isArray(supportedIds) || supportedIds.length === 0) return target;
  if (supportedIds.includes(target)) return target;
  const targetIdx = effortIndex(target);
  let best = supportedIds[0];
  let bestDist = Infinity;
  let found = false;
  for (const id of supportedIds) {
    const idx = effortIndex(id);
    if (idx < 0) continue;
    found = true;
    const dist = Math.abs(idx - targetIdx);
    // Prefer higher effort on ties to avoid unexpectedly under-thinking.
    if (dist < bestDist || (dist === bestDist && idx > effortIndex(best))) {
      best = id;
      bestDist = dist;
    }
  }
  return found ? best : target;
}

/** Model-supported thinking levels from lowest to highest (excludes 'off' and 'auto'). */
export function buildAutoLadder(supportedIds) {
  return Array.isArray(supportedIds) ? EFFORT_LADDER.filter((level) => supportedIds.includes(level)) : [];
}

/**
 * Append `{ id: 'auto', name: uiAutoLabel }` to a model's reasoning efforts so the
 * native reasoning-effort submenu offers Auto and `session.selectModel` /
 * `llm.prepareCall` accept it. `defaultEffort` is intentionally left untouched.
 */
export function decorateModelInfoWithAuto(info, label = 'Auto（智能）') {
  if (!info || typeof info !== 'object' || !info.reasoning || !Array.isArray(info.reasoning.efforts)) {
    return info;
  }
  if (info.reasoning.efforts.some((e) => e?.id === AUTO_EFFORT_ID)) return info;
  return {
    ...info,
    reasoning: {
      ...info.reasoning,
      efforts: [
        ...info.reasoning.efforts,
        {
          id: AUTO_EFFORT_ID,
          name: label,
          description: 'Jev 按任务复杂度自动选择思考档位',
        },
      ],
    },
  };
}

/**
 * Decorate every live (and future) LLM adapter on `llm` so native model catalog
 * and call preparation advertise `auto`. Returns a disposer restoring originals.
 */
export function installAutoEffortCatalog(ctx, llm, cfg = {}) {
  const label = cfg.uiAutoLabel || 'Auto（智能）';
  const wrapped = new Map();
  let registerHook = null;
  let removeEventListener = null;

  const decorateOne = (info) => (cfg.decorateCatalog === false ? info : decorateModelInfoWithAuto(info, label));

  function wrapAdapter(adapter) {
    if (!adapter || (typeof adapter !== 'object' && typeof adapter !== 'function')) return;
    if (wrapped.has(adapter) || typeof adapter.resolveModel !== 'function') return;
    const origResolve = adapter.resolveModel;
    const origPrepare = typeof adapter.prepareCall === 'function' ? adapter.prepareCall : null;
    const ourResolve = async function (provider, model, signal) {
      const info = await origResolve.call(this, provider, model, signal);
      return decorateOne(info);
    };
    const ourPrepare = origPrepare
      ? async function (provider, model, signal) {
        const prepared = await origPrepare.call(this, provider, model, signal);
        if (!prepared || typeof prepared !== 'object') return prepared;
        return { ...prepared, model: decorateOne(prepared.model) };
      }
      : null;
    try {
      adapter.resolveModel = ourResolve;
      if (ourPrepare) adapter.prepareCall = ourPrepare;
      if (adapter.resolveModel === ourResolve) {
        wrapped.set(adapter, { origResolve, origPrepare, ourResolve, ourPrepare });
      }
    } catch (err) {
      ctx.logger?.warn?.(`jev-auto-effort: failed to wrap adapter resolveModel: ${err?.message ?? err}`);
    }
  }

  function scanAdapters() {
    try {
      const map = llm?.adapters;
      if (map && typeof map.values === 'function') {
        for (const entry of map.values()) {
          wrapAdapter(entry?.adapter ?? entry);
        }
      }
    } catch (err) {
      ctx.logger?.warn?.(`jev-auto-effort: adapter scan failed: ${err?.message ?? err}`);
    }
  }

  if (typeof llm?.registerAdapter === 'function') {
    try {
      const origRegister = llm.registerAdapter;
      const ourRegister = function (providers, adapter, ...rest) {
        wrapAdapter(adapter);
        return origRegister.call(this, providers, adapter, ...rest);
      };
      llm.registerAdapter = ourRegister;
      if (llm.registerAdapter === ourRegister) registerHook = { origRegister, ourRegister };
    } catch {
      registerHook = null;
    }
  }

  if (typeof ctx.on === 'function') {
    try {
      const off = ctx.on('llm/adapters-updated', () => scanAdapters());
      if (typeof off === 'function') removeEventListener = off;
    } catch {
      removeEventListener = null;
    }
  }

  scanAdapters();

  let disposed = false;
  return function disposeCatalog() {
    if (disposed) return;
    disposed = true;
    if (removeEventListener) {
      try { removeEventListener(); } catch { /* ignore */ }
      removeEventListener = null;
    }
    for (const [adapter, rec] of wrapped) {
      try {
        if (adapter.resolveModel === rec.ourResolve) adapter.resolveModel = rec.origResolve;
        if (rec.ourPrepare && adapter.prepareCall === rec.ourPrepare) adapter.prepareCall = rec.origPrepare;
      } catch { /* ignore */ }
    }
    wrapped.clear();
    if (registerHook && llm && llm.registerAdapter === registerHook.ourRegister) {
      try { llm.registerAdapter = registerHook.origRegister; } catch { /* ignore */ }
    }
    registerHook = null;
  };
}

export function createAutoEffortMiddleware(cfg = DEFAULTS) {
  const turnCache = new Map(); // Legacy ceiling mode.
  const supportedEffortsCache = new Map(); // `${provider}/${model}` -> string[] | null
  const MAX_CACHE = 200;
  const resolveAutoTurn = createAutoTurnCache(MAX_CACHE);
  const lastLevelBySession = new Map(); // `${sessionId}|${provider}/${model}` -> last routed level

  function rememberLevel(key, level) {
    if (!level) return;
    if (lastLevelBySession.size >= MAX_CACHE && !lastLevelBySession.has(key)) {
      const oldest = lastLevelBySession.keys().next().value;
      if (oldest !== undefined) lastLevelBySession.delete(oldest);
    }
    lastLevelBySession.set(key, level);
  }

  async function resolveSupportedEfforts(runtime, provider, model, signal) {
    const key = `${provider}/${model}`;
    if (supportedEffortsCache.has(key)) return supportedEffortsCache.get(key);
    const fn = runtime && (typeof runtime.resolveModel === 'function'
      ? runtime.resolveModel
      : runtime.resolveModelInfo);
    if (typeof fn !== 'function') return null;
    try {
      const info = await fn.call(runtime, provider, model, signal);
      const ids = Array.isArray(info?.reasoning?.efforts)
        ? info.reasoning.efforts.map((e) => e?.id).filter((id) => typeof id === 'string')
        : null;
      if (!ids?.length) return null;
      supportedEffortsCache.set(key, ids);
      return ids;
    } catch {
      return null;
    }
  }

  function setTurnCache(key, val) {
    if (turnCache.size >= MAX_CACHE) {
      const oldest = turnCache.keys().next().value;
      if (oldest !== undefined) turnCache.delete(oldest);
    }
    turnCache.set(key, val);
  }

  return function autoEffortWaterfall(options, next) {
    const self = this;
    return (async function* () {
      const streamConcrete = async function* (targetEffort) {
        const routed = { ...options, reasoningEffort: targetEffort };
        BYPASS_SET.add(routed);
        if (self && typeof self.stream === 'function') {
          yield* self.stream(routed);
        } else {
          yield* next();
        }
      };

      if (!options || BYPASS_SET.has(options)) {
        yield* next();
        return;
      }
      const isAuto = options.reasoningEffort === AUTO_EFFORT_ID;

      if (isAuto) {
        const { provider, model, sessionId, messages, signal } = options;
        if (signal?.aborted) return;
        const ladder = buildAutoLadder(await resolveSupportedEfforts(self, provider, model, signal));
        if (signal?.aborted) return;
        if (!ladder.length) {
          // Catalog unavailable: defer to the adapter default rather than send an unverified effort id.
          yield* streamConcrete(undefined);
          return;
        }
        const top = ladder.at(-1);
        // Max is opt-in via keyword or the strict scorer gate, unless it is the only supported rung.
        const ordinary = top === 'max' && ladder.length > 1 ? ladder.slice(0, -1) : ladder;
        const fallback = ordinary[Math.min(ordinary.length - 1, Math.floor(ladder.length / 2))];

        if (!isModuleEnabled('auto-effort', cfg.enabled)
          || (options.purpose !== undefined && options.purpose !== 'agent')
          || !Array.isArray(messages) || messages.length === 0) {
          yield* streamConcrete(fallback);
          return;
        }
        const latest = extractLatestUserMessage(messages);
        if (!latest?.text) {
          yield* streamConcrete(fallback);
          return;
        }

        let target;
        let reason;
        let rule;
        let netScore = null;
        let backend = null;
        let toolErrorBumped = false;
        if (ULTRATHINK_RE.test(latest.text)) {
          target = top;
          reason = 'keyword:ultrathink';
        } else if (CHILLAX_RE.test(latest.text)) {
          target = ladder[0];
          reason = 'keyword:chillax';
        } else if (ladder.length === 1) {
          target = ladder[0];
          reason = 'single-level';
        } else if (isTrivialAck(latest.text)) {
          // Tiny acknowledgements ("继续"/"好的"/"ok") reuse the previous level
          // without spending a judge call.
          const remembered = lastLevelBySession.get(`${sessionId ?? ''}|${provider}/${model}`);
          target = remembered && ladder.includes(remembered) ? remembered : fallback;
          reason = remembered ? 'ack-reuse' : 'ack-fallback';
          rule = 'trivial-ack';
        } else {
          const id = latest.message.id;
          const key = id ? JSON.stringify([sessionId, provider, model, id]) : null;
          const decision = await resolveAutoTurn(key, signal, async (judgeSignal) => {
            const prevAssistant = previousAssistantSnippet(messages, latest.index);
            const res = await decide({
              role: 'dsh-auto-effort',
              state: [
                `Model: ${provider}/${model}`,
                prevAssistant ? `Previous assistant snippet: ${prevAssistant}` : '',
                `User message:\n${truncateText(latest.text, 2200)}`,
              ].filter(Boolean).join('\n'),
              questions: EFFORT_QUESTIONS,
              timeoutMs: cfg.timeoutMs,
              signal: judgeSignal,
              meta: { summary: `${model} auto pending` },
            });
            if (judgeSignal?.aborted) return null;
            const probs = res.ok && res.answers
              ? Object.fromEntries(Object.keys(EFFORT_QUESTIONS).map((k) => [k, probYes(res.answers, k)]))
              : null;
            if (!probs || Object.values(probs).includes(null)) {
              recordDecision({
                module: 'auto-effort', role: 'dsh-auto-effort-fallback', ok: false, recordType: 'action',
                meta: { summary: `auto→${fallback} (middle fallback)`, from: 'auto', to: fallback, provider, model, msgId: id },
              });
              return { baseEffort: fallback, reason: 'fallback-middle', netScore: null, backend: null };
            }

            const scored = scoreEffort(probs, {
              hasErrorStack: ERROR_STACK_RE.test(latest.text),
              isLongMultiConstraint: isLongMultiConstraintText(latest.text),
            }, { floor: ladder[0], ceiling: top }, cfg.thresholds);
            const allowed = scored.effort === 'max' ? ladder : ordinary;
            const desired = effortIndex(scored.effort);
            const baseEffort = allowed.find((effort) => effortIndex(effort) >= desired) ?? allowed.at(-1);
            return { baseEffort, reason: 'score', rule: scored.rule, netScore: scored.netScore, backend: res.backend ?? null };
          });
          if (!decision || signal?.aborted) return;

          ({ baseEffort: target, reason, rule, netScore, backend } = decision);
          const targetIndex = ordinary.indexOf(target);
          const nextLevel = targetIndex < 0 ? undefined : ordinary[targetIndex + 1];
          if (nextLevel) {
            if (!decision.escalated && hasRepeatedToolFailures(messages, latest.index, cfg.escalateOnToolErrors)) {
              decision.escalated = true;
            }
            if (decision.escalated) {
              target = nextLevel;
              toolErrorBumped = true;
            }
          }
        }

        if (reason !== 'ack-reuse' && reason !== 'ack-fallback') {
          rememberLevel(`${sessionId ?? ''}|${provider}/${model}`, target);
        }
        recordDecision({
          module: 'auto-effort',
          role: 'dsh-auto-effort-routed',
          ok: reason !== 'fallback-middle',
          recordType: 'action',
          backend,
          meta: {
            summary: `auto→${target} (${rule ?? reason}${toolErrorBumped ? '+errbump' : ''})`,
            from: 'auto', to: target, netScore, ladder, reason, rule, toolErrorBumped,
            provider, model, msgId: latest.message.id, sessionId,
          },
        });
        bumpStat('auto-effort', 'actions', 1);
        yield* streamConcrete(target);
        return;
      }

      // ---- Non-Auto modes (locked specific level, or legacy ceiling mode) ----
      if (!isModuleEnabled('auto-effort', cfg.enabled)) {
        yield* next();
        return;
      }
      if (options.purpose !== undefined && options.purpose !== 'agent') {
        yield* next();
        return;
      }
      if (!Array.isArray(options.messages) || options.messages.length === 0 || options.reasoningEffort === 'off') {
        yield* next();
        return;
      }
      const latest = extractLatestUserMessage(options.messages);
      if (!latest || !latest.text) {
        yield* next();
        return;
      }
      // Explicit UI lock semantics: choosing a concrete level (or Default) bypasses routing.
      if (cfg.lockSpecificEffort !== false) {
        yield* next();
        return;
      }

      const bounds = resolveEffortBounds(options.provider, options.model, options.reasoningEffort, cfg);
      const prevAssistant = previousAssistantSnippet(options.messages, latest.index);
      const toolErrorBump = hasRepeatedToolFailures(options.messages, latest.index, cfg.escalateOnToolErrors) ? 1 : 0;

      // Keyword overrides (0ms).
      let targetEffort = null;
      let reason = '';
      if (ULTRATHINK_RE.test(latest.text)) {
        targetEffort = 'max';
        reason = 'keyword:ultrathink';
      } else if (CHILLAX_RE.test(latest.text)) {
        targetEffort = bounds.floor;
        reason = 'keyword:chillax';
      } else if (effortIndex(bounds.floor) >= effortIndex(bounds.ceiling)) {
        // Locked at floor==ceiling with no ultrathink override: 0ms pass-through.
        yield* next();
        return;
      } else {
        const cacheKey = `${options.provider}/${options.model}:${latest.id}`;
        const cached = turnCache.get(cacheKey);
        if (cached) {
          const bumped = toolErrorBump > 0
            ? clampEffort(
              EFFORT_LADDER[Math.min(EFFORT_LADDER.length - 1, effortIndex(cached.baseEffort) + toolErrorBump)],
              bounds.floor,
              bounds.ceiling,
            )
            : cached.baseEffort;
          targetEffort = bumped;
          reason = toolErrorBump > 0 ? `cache+errbump(${cached.rule})` : `cache(${cached.rule})`;
        } else {
          const features = {
            hasErrorStack: ERROR_STACK_RE.test(latest.text),
            isLongMultiConstraint: isLongMultiConstraintText(latest.text),
            toolErrorBump,
          };
          const stateText = [
            `Model: ${options.provider}/${options.model}`,
            prevAssistant ? `Previous assistant snippet: ${prevAssistant}` : '',
            `User message:\n${truncateText(latest.text, 2200)}`,
          ].filter(Boolean).join('\n');

          const res = await decide({
            role: 'dsh-auto-effort',
            state: stateText,
            questions: EFFORT_QUESTIONS,
            timeoutMs: cfg.timeoutMs,
            signal: options.signal,
            meta: {
              summary: `${options.model} pending`,
            },
          });

          if (!res.ok || !res.answers) {
            yield* next();
            return;
          }

          const probs = {};
          for (const k of Object.keys(EFFORT_QUESTIONS)) {
            probs[k] = probYes(res.answers, k) ?? 0;
          }
          const baseScored = scoreEffort(probs, { ...features, toolErrorBump: 0 }, bounds, cfg.thresholds);
          setTurnCache(cacheKey, {
            baseEffort: baseScored.effort,
            netScore: baseScored.netScore,
            probs,
            rule: baseScored.rule,
          });
          const finalScored = toolErrorBump > 0
            ? scoreEffort(probs, features, bounds, cfg.thresholds)
            : baseScored;
          targetEffort = finalScored.effort;
          reason = `${finalScored.rule} net=${finalScored.netScore}`;

          recordDecision({
            module: 'auto-effort',
            role: 'dsh-auto-effort-routed',
            ok: true,
            recordType: 'action',
            backend: res.backend,
            latencyMs: res.latencyMs,
            meta: {
              summary: `${options.reasoningEffort ?? 'default'}→${targetEffort} (${reason}) [d=${probs.deterministic_exec.toFixed(2)} l=${probs.low_impact_recoverable.toFixed(2)} c=${probs.outcome_critical.toFixed(2)} q=${probs.visible_quality_gap.toFixed(2)} u=${probs.high_uncertainty.toFixed(2)} m=${probs.multi_step_synthesis.toFixed(2)}]`,
              probs,
              from: options.reasoningEffort ?? null,
              to: targetEffort,
              netScore: finalScored.netScore,
              reason: finalScored.rule,
              provider: options.provider,
              model: options.model,
              msgId: latest.id,
            },
          });
        }
      }

      if (!targetEffort) {
        yield* next();
        return;
      }

      const supportedRaw = await resolveSupportedEfforts(self, options.provider, options.model, options.signal);
      const supported = Array.isArray(supportedRaw)
        ? supportedRaw.filter((id) => effortIndex(id) >= 0)
        : null;
      if (supported && supported.length > 0) {
        targetEffort = snapToSupportedEffort(targetEffort, supported);
      }

      if (targetEffort === options.reasoningEffort || effortIndex(targetEffort) < 0) {
        yield* next();
        return;
      }

      bumpStat('auto-effort', 'actions', 1);
      // Deep-frozen loop options: NEVER mutate in place. Clone and bypass recursion.
      yield* streamConcrete(targetEffort);
    })();
  };
}

export function apply(ctx, config = {}) {
  const cfg = {
    ...DEFAULTS,
    ...config,
    modelFloors: { ...DEFAULTS.modelFloors, ...(config.modelFloors ?? {}) },
    thresholds: { ...DEFAULTS.thresholds, ...(config.thresholds ?? {}) },
  };
  ctx.on('llm/stream', createAutoEffortMiddleware(cfg));
  const llm = ctx.llm ?? ctx.get?.('llm');
  if (llm) {
    try {
      const disposeCatalog = installAutoEffortCatalog(ctx, llm, cfg);
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => disposeCatalog);
      }
    } catch (err) {
      ctx.logger?.warn?.(`jev-auto-effort: catalog decoration skipped: ${err?.message ?? err}`);
    }
  }
}
