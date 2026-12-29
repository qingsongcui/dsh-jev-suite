// Host half placeholder for the client-only graph row.
// The actual Host dashboard service (/jev-suite + /api/stats) is mounted by the
// package-root row `jev-dashboard` (name: 'dsh-jev-suite'). Keeping a separate
// package boundary here ensures client-modules sees exactly ONE active Loader
// source declaring `dsh.client` for package `dsh-jev-suite-dashboard`.
export const name = 'jev-dashboard-ui';

export function apply() {}
