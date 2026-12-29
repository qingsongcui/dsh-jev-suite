import {
  MODULE_NAMES,
  checkHealth,
  configureCore,
  getCoreConfig,
  getDashboardSnapshot,
  getRecentDecisions,
  getStatsSnapshot,
  setModuleEnabled,
} from './runtime.js';
import { formatStatsSummaryText } from '../dashboard/stats.js';

export const name = 'jev-core';
export const inject = [];

function formatStatus(health) {
  const snap = getStatsSnapshot();
  const cfg = getCoreConfig();
  const lines = [];
  if (health.ok) {
    const d = health.data ?? {};
    const cd = d.gemini_cooldown_remaining_s ?? 0;
    lines.push(
      `Relay: OK (${cfg.relayUrl}) | primary=${d.model ?? '?'} | fallback=${d.fallback_model ?? '?'} | gemini_cooldown=${cd}s`,
    );
  } else {
    lines.push(`Relay: ERROR (${cfg.relayUrl}) — ${health.error}`);
  }
  lines.push(`Audit log: ${cfg.auditLogPath} | cache=${snap.cacheSize}`);
  lines.push('');
  lines.push('Modules:');
  for (const mod of MODULE_NAMES) {
    const on = snap.enabled[mod] ? 'ON ' : 'OFF';
    const st = snap.stats[mod] ?? { calls: 0, actions: 0, errors: 0, fallbacks: 0 };
    lines.push(`- ${mod.padEnd(15)} [${on}] calls=${st.calls} actions=${st.actions} fallback=${st.fallbacks} err=${st.errors}`);
  }
  const recent = getRecentDecisions(5);
  if (recent.length > 0) {
    lines.push('');
    lines.push('Recent (latest 5):');
    for (const r of recent) {
      lines.push(formatDecisionLine(r));
    }
  }
  return lines.join('\n');
}

function formatDecisionLine(r) {
  const status = r.ok ? (r.backend ?? 'ok') : `ERR:${r.error ?? '?'}`;
  const extra = r.meta?.summary ? ` | ${r.meta.summary}` : '';
  const time = typeof r.ts === 'string' ? r.ts.slice(11, 19) : '';
  return `- ${time} [${r.module}] ${status} (${r.latencyMs ?? 0}ms)${extra}`;
}

export async function handleJevCommand(rawInput = '') {
  const parts = String(rawInput).trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] ?? 'status').toLowerCase();

  if (sub === 'status') {
    const health = await checkHealth();
    return { kind: 'success', text: formatStatus(health) };
  }

  if (sub === 'recent') {
    const limit = parts[1] ? Number.parseInt(parts[1], 10) : 10;
    const rows = getRecentDecisions(Number.isFinite(limit) ? limit : 10);
    if (rows.length === 0) {
      return { kind: 'success', text: 'No Jev decisions recorded yet in this process.' };
    }
    return {
      kind: 'success',
      text: `Recent Jev decisions (${rows.length}):\n${rows.map(formatDecisionLine).join('\n')}`,
    };
  }

  if (sub === 'toggle') {
    const mod = parts[1];
    const mode = (parts[2] ?? '').toLowerCase();
    if (!mod || !MODULE_NAMES.includes(mod)) {
      return {
        kind: 'error',
        text: `Usage: /jev toggle <${MODULE_NAMES.join('|')}> [on|off]`,
      };
    }
    const current = getStatsSnapshot().enabled[mod];
    const next = mode === 'on' ? true : mode === 'off' ? false : !current;
    setModuleEnabled(mod, next, { persist: true });
    return { kind: 'success', text: `Jev module "${mod}" is now ${next ? 'ON' : 'OFF'}.` };
  }

  if (sub === 'effort') {
    const mode = (parts[1] ?? '').toLowerCase();
    if (mode !== 'auto' && mode !== 'off') {
      return { kind: 'error', text: 'Usage: /jev effort <auto|off>' };
    }
    const on = mode === 'auto';
    setModuleEnabled('auto-effort', on, { persist: true });
    return { kind: 'success', text: `jev-auto-effort is now ${on ? 'AUTO (ON)' : 'OFF'}.` };
  }

  if (sub === 'stats' || sub === 'dashboard') {
    const snap = await getDashboardSnapshot({
      window: parts[1] || '24h',
      baseline: parts[2] || 'high',
    });
    if (!snap) {
      return {
        kind: 'error',
        text: 'JEV dashboard is not running in this process (jev-dashboard plugin disabled or headless without webServer).',
      };
    }
    if (sub === 'stats') {
      return { kind: 'success', text: formatStatsSummaryText(snap) };
    }
    const text = [
      `JEV 增益看板：${snap.dashboardUrl ?? '/jev-suite'}`,
      '桌面版 / Web 版 GUI 内也可打开：会话顶部「JEV 看板」标签（或设置 → 左侧「JEV 看板」）。',
      '',
      formatStatsSummaryText(snap),
    ].join('\n');
    return { kind: 'success', text };
  }

  return {
    kind: 'error',
    text: [
      'Usage:',
      '  /jev [status]',
      '  /jev recent [n]',
      '  /jev stats [1h|24h|7d|30d|all] [baseline]',
      '  /jev dashboard',
      `  /jev toggle <${MODULE_NAMES.join('|')}> [on|off]`,
      '  /jev effort <auto|off>',
    ].join('\n'),
  };
}

export function apply(ctx, config = {}) {
  configureCore({
    relayUrl: config.relayUrl,
    auditLogPath: config.auditLogPath,
    settingsPath: config.settingsPath,
    defaultTimeoutMs: config.defaultTimeoutMs,
    source: config.source ?? 'dsh',
  });

  if (config.modules && typeof config.modules === 'object') {
    for (const [k, v] of Object.entries(config.modules)) {
      if (MODULE_NAMES.includes(k) && typeof v === 'boolean') {
        setModuleEnabled(k, v);
      }
    }
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['commands'], (scope) => {
      scope.effect(() =>
        scope.commands.register({
          definitionId: 'dsh-jev-suite:jev',
          name: 'jev',
          description: 'Inspect and toggle Jev Decisions plugins',
          handler: (invocation) => handleJevCommand(invocation?.rawInput ?? ''),
        }),
      );
    });
  }
}
