export * from './core/runtime.js';
export * from './core/message.js';
export { handleJevCommand } from './core/index.js';
export { scoreEffort, resolveEffortBounds, resolveFloor } from './auto-effort/index.js';
export { evaluateParallelGate, shouldCheckParallel } from './parallel-guide/index.js';
export {
  installDashboard,
  createDashboardSnapshotGetter,
  createDashboardHandler,
} from './dashboard/service.js';
export { aggregateDashboard, AuditLogReader, formatStatsSummaryText } from './dashboard/stats.js';
export { renderDashboardHtml } from './dashboard/page.js';

import { installDashboard } from './dashboard/service.js';

export const name = 'jev-dashboard';

export function apply(ctx, config = {}) {
  installDashboard(ctx, config);
}
