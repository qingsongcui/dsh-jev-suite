import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  bumpStat,
  decide,
  isModuleEnabled,
  probYes,
  recordDecision,
} from '../core/runtime.js';
import { truncateText } from '../core/message.js';

export const name = 'jev-semantic-find';
export const inject = ['tools'];

const DEFAULTS = {
  enabled: true,
  maxFiles: 400,
  batchSize: 40,
  maxConcurrentBatches: 2,
  stage1MinScore: 0.25,
  stage1TopK: 15,
  minResultScore: 0.35,
  fallbackMinScore: 0.15,
  timeoutMs: 12_000,
  maxFileBytes: 512 * 1024,
};

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
  'coverage',
  '.turbo',
  '.cache',
  '.ui-backup',
  '.playwright-mcp',
  '.claude',
  '.omp',
  '.dsh',
  '.idea',
  '.vscode',
  '.backups',
  'backup',
  'backups',
  'tmp',
  '.tmp',
  '.output',
  '.svelte-kit',
  '.parcel-cache',
  '.astro',
]);

const ALLOWED_HIDDEN_DIRS = new Set(['.github', '.gitlab']);
const BACKUP_FILE_RE = /\.(?:bak|backup|orig)(?:\.|$)/i;

const SKIP_FILES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock',
  '.DS_Store',
]);

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.pdf',
  '.zip', '.tar', '.gz', '.7z', '.rar', '.woff', '.woff2', '.ttf', '.otf',
  '.mp3', '.mp4', '.mov', '.avi', '.wav', '.flac', '.webm',
  '.dylib', '.so', '.dll', '.exe', '.bin', '.wasm', '.pyc', '.o', '.a',
  '.sqlite', '.db', '.parquet', '.arrow',
]);

const PRIORITY_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java',
  '.kt', '.swift', '.c', '.cc', '.cpp', '.h', '.hpp', '.rb', '.php', '.sql',
  '.md', '.yml', '.yaml', '.json', '.toml', '.sh', '.css', '.html',
]);

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    query: { type: 'string' },
    root: { type: 'string' },
    source: { type: 'string' },
    scannedFiles: { type: 'number' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          score: { type: 'number' },
          lines: { type: 'string' },
          snippet: { type: 'string' },
        },
        required: ['path', 'score', 'lines', 'snippet'],
      },
    },
  },
  required: ['query', 'root', 'source', 'scannedFiles', 'items'],
};

async function collectFiles(rootDir, maxFiles, signal) {
  const results = [];
  const stack = [rootDir];

  while (stack.length > 0 && results.length < maxFiles * 2) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted');
    const dir = stack.pop();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && !ALLOWED_HIDDEN_DIRS.has(ent.name)) continue;
        stack.push(join(dir, ent.name));
      } else if (ent.isFile()) {
        if (SKIP_FILES.has(ent.name)) continue;
        if (BACKUP_FILE_RE.test(ent.name)) continue;
        const ext = extname(ent.name).toLowerCase();
        if (BINARY_EXTS.has(ext)) continue;
        if (ent.name.endsWith('.min.js') || ent.name.endsWith('.min.css') || ent.name.endsWith('.map')) continue;
        const full = join(dir, ent.name);
        results.push({
          full,
          rel: relative(rootDir, full),
          priority: PRIORITY_EXTS.has(ext) ? 0 : 1,
        });
      }
    }
  }

  results.sort((a, b) => a.priority - b.priority || a.rel.localeCompare(b.rel));
  return results.slice(0, maxFiles);
}

async function readFileSafe(fullPath, maxBytes) {
  try {
    const st = await stat(fullPath);
    if (!st.isFile() || st.size > maxBytes) return null;
    const text = await readFile(fullPath, 'utf8');
    if (text.includes('\0')) return null;
    return text;
  } catch {
    return null;
  }
}

function buildSketch(text) {
  const lines = text.split('\n');
  const interesting = [];
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    interesting.push(t);
    if (interesting.length >= 12) break;
  }
  const sigs = [];
  for (const raw of lines.slice(0, 200)) {
    if (/^\s*(?:export\s+|async\s+)?(?:function|class|interface|type|const|def|func|struct|impl)\b/.test(raw)) {
      sigs.push(raw.trim());
      if (sigs.length >= 6) break;
    }
  }
  const combined = [...new Set([...interesting.slice(0, 4), ...sigs])].join(' | ');
  return truncateText(combined || interesting.join(' '), 180);
}

const STOPWORDS = new Set([
  '的', '了', '是', '在', '里', '中', '和', '与', '或', '及', '把', '被', '给',
  '有', '无', '没', '哪', '什么', '怎么', '如何', '哪里', '哪些', '这个', '那个',
  '一个', '一下', '内容', '文件', '代码', '生成', '展示', '实现', '仓库',
  'the', 'and', 'for', 'with', 'how', 'what', 'where',
]);

const CN_EN_EXPANSIONS = [
  ['路由', ['route', 'router']],
  ['定价', ['pricing', 'price', 'plan']],
  ['价格', ['pricing', 'price', 'plan']],
  ['套餐', ['pricing', 'price', 'plan']],
  ['档位', ['pricing', 'price', 'plan']],
  ['部署', ['deploy', 'docker']],
  ['脚本', ['script', 'sh']],
  ['合规', ['compliance', 'legal', 'privacy']],
  ['监测', ['monitor', 'track', 'metric']],
  ['监控', ['monitor', 'track', 'metric']],
  ['配置', ['config', 'build', 'vite', 'webpack']],
  ['构建', ['config', 'build', 'vite', 'webpack']],
  ['接口', ['api', 'http', 'fetch', 'request']],
  ['请求', ['api', 'http', 'fetch', 'request']],
  ['封装', ['api', 'http', 'fetch', 'request']],
  ['品牌', ['brand']],
  ['首页', ['home', 'index']],
  ['组件', ['component']],
  ['页面', ['view', 'page']],
  ['视图', ['view', 'page']],
  ['鉴权', ['auth', 'login', 'jwt', 'token']],
  ['认证', ['auth', 'login', 'jwt', 'token']],
  ['登录', ['auth', 'login', 'jwt', 'token']],
  ['测试', ['test', 'spec']],
  ['数据库', ['db', 'database', 'sql']],
  ['缓存', ['cache', 'redis']],
  ['日志', ['log', 'logger']],
  ['权限', ['permission', 'guard']],
  ['错误', ['error', 'exception']],
  ['异常', ['error', 'exception']],
];

function tokenizeQuery(query) {
  const raw = String(query ?? '').toLowerCase();
  const tokens = new Set();

  for (const tok of raw.match(/[a-z0-9_./-]{2,}/g) ?? []) {
    if (!STOPWORDS.has(tok)) tokens.add(tok);
  }

  for (const seg of raw.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    if (!STOPWORDS.has(seg) && seg.length <= 6) tokens.add(seg);
    for (let i = 0; i < seg.length - 1; i++) {
      const bg = seg.slice(i, i + 2);
      if (!STOPWORDS.has(bg)) tokens.add(bg);
    }
  }

  for (const [cn, ens] of CN_EN_EXPANSIONS) {
    if (raw.includes(cn)) {
      for (const en of ens) tokens.add(en);
    }
  }

  return [...tokens];
}

function pickRelevantWindow(text, tokens, maxChars = 2400) {
  const lines = text.split('\n');
  if (text.length <= maxChars || lines.length <= 120) {
    return {
      lines: `1-${Math.min(lines.length, 120)}`,
      snippet: truncateText(lines.slice(0, 120).join('\n'), maxChars),
    };
  }
  let bestLine = 0;
  let bestHits = -1;
  for (let i = 0; i < lines.length; i++) {
    const low = lines[i].toLowerCase();
    let hits = 0;
    for (const tok of tokens) {
      if (low.includes(tok)) hits++;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestLine = i;
    }
  }
  const start = bestHits > 0 ? Math.max(0, bestLine - 15) : 0;
  const end = Math.min(lines.length, start + 100);
  return {
    lines: `${start + 1}-${end}`,
    snippet: truncateText(lines.slice(start, end).join('\n'), maxChars),
  };
}

function localFallbackRank(query, candidates, maxResults, fallbackMinScore = DEFAULTS.fallbackMinScore) {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0 || candidates.length === 0) return [];

  const nDocs = candidates.length;
  const df = new Map();
  const prepared = candidates.map((c) => {
    const pathLow = c.rel.toLowerCase();
    const base = basename(pathLow);
    const stem = base.slice(0, base.length - extname(base).length);
    const contentLow = (c.text ?? c.sketch ?? '').toLowerCase();
    for (const tok of tokens) {
      if (pathLow.includes(tok) || contentLow.includes(tok)) {
        df.set(tok, (df.get(tok) ?? 0) + 1);
      }
    }
    return { c, pathLow, stem, contentLow };
  });

  const idfMap = new Map();
  let totalIdf = 0;
  for (const tok of tokens) {
    const w = Math.log(1 + nDocs / (1 + (df.get(tok) ?? 0)));
    idfMap.set(tok, w);
    totalIdf += w;
  }

  const scored = [];
  for (const { c, pathLow, stem, contentLow } of prepared) {
    const lenNorm = 1 / Math.sqrt(1 + contentLow.length / 2000);
    let rawScore = 0;
    for (const tok of tokens) {
      const idf = idfMap.get(tok) ?? 0;
      if (stem === tok || stem.replace(/[-_]/g, '') === tok.replace(/[-_]/g, '')) {
        rawScore += 10 * idf;
      } else if (pathLow.includes(tok)) {
        rawScore += 5 * idf;
      }
      if (contentLow.includes(tok)) {
        const occurrences = Math.min(5, contentLow.split(tok).length - 1);
        rawScore += occurrences * idf * lenNorm;
      }
    }
    if (rawScore > 0) {
      const normScore = Math.min(0.99, Number((rawScore / Math.max(4, totalIdf * 2)).toFixed(3)));
      if (normScore < fallbackMinScore) continue;
      const win = pickRelevantWindow(c.text ?? c.sketch ?? '', tokens, 500);
      scored.push({
        path: c.rel,
        score: normScore,
        lines: win.lines,
        snippet: truncateText(win.snippet, 400),
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return scored.slice(0, maxResults);
}

async function runBatches(items, batchSize, concurrency, fn) {
  const batches = [];
  for (let i = 0; i < items.length; i += batchSize) {
    batches.push(items.slice(i, i + batchSize));
  }
  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < batches.length) {
      const idx = cursor++;
      results[idx] = await fn(batches[idx], idx);
    }
  }
  const workers = [];
  const count = Math.min(concurrency, batches.length);
  for (let i = 0; i < count; i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

export async function runSemanticFind({
  query,
  rootDir,
  maxResults = 8,
  includeSnippets = true,
  cfg = DEFAULTS,
  signal,
}) {
  const resolvedCfg = { ...DEFAULTS, ...cfg };
  const files = await collectFiles(rootDir, resolvedCfg.maxFiles, signal);
  const loaded = [];
  for (const f of files) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted');
    const text = await readFileSafe(f.full, resolvedCfg.maxFileBytes);
    if (text === null) continue;
    loaded.push({
      rel: f.rel,
      full: f.full,
      text,
      sketch: buildSketch(text),
    });
  }

  if (loaded.length === 0) {
    return {
      query,
      root: rootDir,
      source: 'empty',
      scannedFiles: 0,
      items: [],
    };
  }

  const tokens = tokenizeQuery(query);
  let jevOk = false;
  let stage1Scored = [];
  let lastBackend = null;

  if (isModuleEnabled('semantic-find', resolvedCfg.enabled)) {
    const batchResults = await runBatches(
      loaded,
      resolvedCfg.batchSize,
      resolvedCfg.maxConcurrentBatches,
      async (batch, bIdx) => {
        const stateLines = [
          `Search query: ${query}`,
          'For each numbered file sketch, judge whether this file is likely relevant to the query.',
          '',
          ...batch.map((f, i) => `[F${i}] ${f.rel} :: ${f.sketch}`),
        ];
        const questions = {};
        for (let i = 0; i < batch.length; i++) {
          questions[`f${i}`] = {
            type: 'noul',
            instructions: `Is file F${i} (${batch[i].rel}) relevant to answering or implementing "${truncateText(query, 200)}"?`,
          };
        }
        const res = await decide({
          role: 'dsh-semantic-find-s1',
          state: stateLines.join('\n'),
          questions,
          timeoutMs: resolvedCfg.timeoutMs,
          signal,
          meta: { summary: `s1 batch ${bIdx + 1} (${batch.length} files)` },
        });
        return { batch, res };
      },
    );

    for (const { batch, res } of batchResults) {
      if (!res.ok || !res.answers) continue;
      jevOk = true;
      lastBackend = res.backend ?? lastBackend;
      for (let i = 0; i < batch.length; i++) {
        const score = probYes(res.answers, `f${i}`);
        if (score !== null && score >= resolvedCfg.stage1MinScore) {
          stage1Scored.push({ ...batch[i], score });
        }
      }
    }
  }

  if (!jevOk) {
    bumpStat('semantic-find', 'fallbacks', 1);
    const items = localFallbackRank(query, loaded, maxResults, resolvedCfg.fallbackMinScore);
    return {
      query,
      root: rootDir,
      source: 'local-fallback',
      scannedFiles: loaded.length,
      items: includeSnippets ? items : items.map((x) => ({ ...x, snippet: '' })),
    };
  }

  stage1Scored.sort((a, b) => b.score - a.score);
  const topCandidates = stage1Scored.slice(0, resolvedCfg.stage1TopK);

  if (topCandidates.length === 0) {
    bumpStat('semantic-find', 'actions', 1);
    return {
      query,
      root: rootDir,
      source: lastBackend ?? 'jev',
      scannedFiles: loaded.length,
      items: [],
    };
  }

  // Stage 2: snippet confirmation over top candidates.
  const windows = topCandidates.map((c) => ({
    candidate: c,
    win: pickRelevantWindow(c.text, tokens, 1800),
  }));
  const s2State = [
    `Search query: ${query}`,
    'Verify each candidate file snippet and judge whether it truly matches the query.',
    '',
    ...windows.map((w, i) => `[C${i}] ${w.candidate.rel} (L${w.win.lines})\n${w.win.snippet}`),
  ].join('\n');
  const s2Questions = {};
  for (let i = 0; i < windows.length; i++) {
    s2Questions[`c${i}`] = {
      type: 'noul',
      instructions: `Does snippet C${i} (${windows[i].candidate.rel}) actually contain the code, config, or explanation matching "${truncateText(query, 200)}"?`,
    };
  }

  const s2Res = await decide({
    role: 'dsh-semantic-find-s2',
    state: s2State,
    questions: s2Questions,
    timeoutMs: resolvedCfg.timeoutMs,
    signal,
    meta: { summary: `s2 confirm (${windows.length} files)` },
  });

  const finalItems = windows.map((w, i) => {
    const s2 = s2Res.ok ? probYes(s2Res.answers, `c${i}`) : null;
    const score = s2 !== null ? 0.3 * w.candidate.score + 0.7 * s2 : w.candidate.score;
    return {
      path: w.candidate.rel,
      score: Number(score.toFixed(3)),
      lines: w.win.lines,
      snippet: includeSnippets ? truncateText(w.win.snippet, 500) : '',
    };
  });
  finalItems.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const minScore = typeof resolvedCfg.minResultScore === 'number' ? resolvedCfg.minResultScore : DEFAULTS.minResultScore;
  const picked = finalItems.filter((item) => item.score >= minScore).slice(0, maxResults);

  bumpStat('semantic-find', 'actions', 1);
  recordDecision({
    module: 'semantic-find',
    role: 'dsh-semantic-find-done',
    ok: true,
    recordType: 'action',
    backend: s2Res.backend ?? lastBackend,
    latencyMs: s2Res.latencyMs,
    meta: {
      summary: `"${truncateText(query, 40)}" -> ${picked.length}/${loaded.length} files`,
      scannedFiles: loaded.length,
      candidateFiles: topCandidates.length,
      resultCount: picked.length,
    },
  });

  return {
    query,
    root: rootDir,
    source: s2Res.backend ?? lastBackend ?? 'jev',
    scannedFiles: loaded.length,
    items: picked,
  };
}

function renderResult(_args, value) {
  if (!value.items || value.items.length === 0) {
    return [
      {
        type: 'text',
        text: `semantic_find (${value.source}, scanned ${value.scannedFiles} files): no strong matches for "${value.query}".`,
      },
    ];
  }
  const lines = [
    `semantic_find (${value.source}, scanned ${value.scannedFiles} files in ${value.root}) for "${value.query}":`,
  ];
  for (const item of value.items) {
    lines.push(`\n- ${item.path}:${item.lines}  (score ${item.score.toFixed(3)})`);
    if (item.snippet) {
      const preview = item.snippet
        .split('\n')
        .slice(0, 8)
        .map((l) => `  ${l}`)
        .join('\n');
      lines.push(preview);
    }
  }
  return [{ type: 'text', text: lines.join('\n') }];
}

function resolveSearchRoot(ctx, exec, requestedPath) {
  let cwd = process.cwd();
  try {
    cwd =
      ctx.get?.('workingDirectory')?.get?.(exec?.agent?.session) ??
      exec?.agent?.session?.header?.cwd ??
      process.cwd();
  } catch {
    cwd = process.cwd();
  }
  if (!requestedPath) return cwd;
  return isAbsolute(requestedPath) ? requestedPath : resolve(cwd, requestedPath);
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config };

  ctx.effect(() =>
    ctx.tools.register({
      name: 'semantic_find',
      description:
        'Find the most relevant files in the workspace by natural-language intent using free two-stage Decisions API ranking (with automatic local keyword fallback). Prefer this when exact filenames or keywords are uncertain.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Natural-language description of what code, config, bug, or feature to find.',
          },
          path: {
            type: 'string',
            description: 'Optional subdirectory path to scope the search (relative to workspace cwd or absolute).',
          },
          max_results: {
            type: 'number',
            description: 'Maximum number of ranked files to return (1–20, default 8).',
          },
          include_snippets: {
            type: 'boolean',
            description: 'Whether to include short matching snippets (default true).',
          },
        },
        required: ['query'],
      },
      output: {
        schema: OUTPUT_SCHEMA,
        render: renderResult,
      },
      timeoutMs: 30_000,
      isConcurrencySafe: () => true,
      presentCall: (args) => ({
        card: 'generic',
        title: `semantic_find: ${truncateText(args?.query ?? '', 48)}`,
        kind: 'search',
        rawInput: args,
      }),
      presentResult: (_args, result) => {
        if (result?.isError) return undefined;
        return {
          card: 'generic',
          title: 'semantic_find',
          kind: 'search',
        };
      },
      async execute(args, exec) {
        const query = typeof args?.query === 'string' ? args.query.trim() : '';
        if (!query) throw new Error('semantic_find requires a non-empty string "query".');
        const maxResults = Math.max(
          1,
          Math.min(20, typeof args?.max_results === 'number' && Number.isFinite(args.max_results) ? Math.floor(args.max_results) : 8),
        );
        const includeSnippets = args?.include_snippets !== false;
        const rootDir = resolveSearchRoot(ctx, exec, typeof args?.path === 'string' ? args.path.trim() : '');
        const st = await stat(rootDir).catch(() => null);
        if (!st || !st.isDirectory()) {
          throw new Error(`semantic_find path does not exist or is not a directory: ${rootDir}`);
        }
        return runSemanticFind({
          query,
          rootDir,
          maxResults,
          includeSnippets,
          cfg,
          signal: exec.signal,
        });
      },
    }),
  );
}
