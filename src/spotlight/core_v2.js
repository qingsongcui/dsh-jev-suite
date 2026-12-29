// core_v2.ts
var RELAY_URL = process.env.SPOTLIGHT_V2_URL || "http://127.0.0.1:3777/api/v1/decisions";
var MAX_Q_PER_REQ = 24;
var RELAY_ROLE = process.env.SPOTLIGHT_V2_JUDGE_ROLE || "free-spotlight";
var DEFAULT_CONCURRENCY = 2;
var JUDGE_TIMEOUT_MS = 11000;
var MAX_CACHE_ENTRIES = 600;
var SPOTLIGHT_GEMINI_TPM = Number(process.env.SPOTLIGHT_V2_GEMINI_TPM || 26000);
var ERROR_RE = /error|exception|traceback|failed|failure|fatal|panic|assert|exit code [1-9]|exit status [1-9]|errno|timed out|refused/i;
var SKELETON_RE = /^\s*(export\s+)?(default\s+)?(async\s+)?(function|class|interface|type|enum|def|struct|impl|pub\s+fn)\b|^\s*(public|private|protected|static)\s+[a-zA-Z_]|^#{1,4}\s/;
var DECORATIVE_RE = /^[=+\-*#─━═·_~]{6,}$/;
var PROFILES = {
  bash: { keepRatio: 0.6, minChars: 3500, minLines: 30, chunkLines: 6, maxChunks: 36, headLines: 4, tailLines: 10, errorBoost: 0.26, skeletonBoost: 0.02, positionPrior: 0.2, localWeight: 0.2, maxKeptChars: 8000 },
  eval: { keepRatio: 0.6, minChars: 3500, minLines: 30, chunkLines: 6, maxChunks: 36, headLines: 4, tailLines: 10, errorBoost: 0.26, skeletonBoost: 0.06, positionPrior: 0.2, localWeight: 0.2, maxKeptChars: 8000 },
  grep: { keepRatio: 0.7, minChars: 2800, minLines: 22, chunkLines: 6, maxChunks: 36, headLines: 4, tailLines: 8, errorBoost: 0.18, skeletonBoost: 0.03, positionPrior: 0.1, localWeight: 0.1, maxKeptChars: 8000 },
  find: { keepRatio: 0.7, minChars: 2800, minLines: 22, chunkLines: 6, maxChunks: 36, headLines: 4, tailLines: 8, errorBoost: 0.18, skeletonBoost: 0.03, positionPrior: 0.1, localWeight: 0.1, maxKeptChars: 8000 },
  glob: { keepRatio: 0.7, minChars: 2800, minLines: 22, chunkLines: 6, maxChunks: 36, headLines: 4, tailLines: 8, errorBoost: 0.18, skeletonBoost: 0.03, positionPrior: 0.1, localWeight: 0.1, maxKeptChars: 8000 },
  web_search: { keepRatio: 0.7, minChars: 4200, minLines: 24, chunkLines: 6, maxChunks: 36, headLines: 4, tailLines: 6, errorBoost: 0.12, skeletonBoost: 0.14, positionPrior: 0.15, localWeight: 0.2, maxKeptChars: 8000 },
  fetch: { keepRatio: 0.7, minChars: 4500, minLines: 24, chunkLines: 6, maxChunks: 36, headLines: 4, tailLines: 6, errorBoost: 0.12, skeletonBoost: 0.14, positionPrior: 0.15, localWeight: 0.2, maxKeptChars: 8000 },
  read: { keepRatio: 0.55, minChars: 4200, minLines: 35, chunkLines: 6, maxChunks: 36, headLines: 5, tailLines: 8, errorBoost: 0.14, skeletonBoost: 0.12, positionPrior: 0.1, localWeight: 0.1, maxKeptChars: 16000 }
};
var TR_ERROR_RE = /\b(?:FAIL(?:ED|URE|S)?|ERRORS?|Error|Errno|Exception|Traceback|assert(?:ion)?|Expected|Received|expected|received|panicked|Timeout|timed out)\b|[×✗✕●]|^E\s|^>\s|^\s+at\s|\.(?:py|ts|tsx|js):\d+/;
var TR_SUMMARY_RE = /\b\d+\s+(?:passed|failed|skipped|errors?|xfailed|warnings?|tests?)\b|Test Files|^\s*Tests\s+\d|Duration|^=+.*=+$|exit code/i;
var TR_DIFF_RE = /^(?:diff --git|@@|\+\+\+|---)|:\d+:\d+:/;
var TR_FAIL_HEADER_RE = /^=+ (FAILURES|ERRORS) =+$|─+ Failed Tests|^FAIL\s|^\s*FAIL\s/;
var TR_SUMMARY_HEADER_RE = /^=+ (short test summary|warnings summary|\d+ (passed|failed))|^\s*Test Files\s|^\s*Tests\s+\d/;
var OUTLINE_EXT_RE = /\.(?:pyi?|js|jsx|ts|tsx|mts|cts|mjs|cjs|go|rs|java|kt|rb|php|c|h|cc|cpp|hpp|cs|swift|sh|bash)$/i;
var OUTLINE_SIG_RE = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum)\b|^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function\b)|^\s*(?:async\s+)?def\s|^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:fn|func|struct|impl|trait|enum|type)\s|^\s*func\s+\(|^\s*(?:public|private|protected|internal)\s+(?:static\s+)?(?:class|interface|enum)\b/;
var OUTLINE_METHOD_RE = /^\s{0,8}(?:(?:public|private|protected|static|virtual|override)\s+)*(?:async\s+)?(?:[A-Za-z_$][\w$<>:\[\],\s*&]*\s+)?(?!if\s|for\s|while\s|switch\s|catch\s|return\s|else\b|case\s|do\b|new\s|throw\s|await\s|yield\s)[A-Za-z_$][\w$]*\s*\([^)]*\)\s*(?::\s*[\w<>\[\]|?,\s.]+)?\{\s*$/;
var OUTLINE_COMMENT_RE = /^\s*(?:\/\/|#|\/\*|\*|"""|''')/;
var OUTLINE_IMPORT_RE = /^\s*(?:import\b|from\s+\S+\s+import\b|#include\b|require\s*\()/;
function shapeTestRun(text, lineNums, t0) {
  const lines = text.split(`
`);
  if (lines.length < 40)
    return null;
  let hasErr = false, hasSummary = false, diffLike = 0;
  for (const l of lines) {
    if (TR_DIFF_RE.test(l))
      diffLike++;
    if (TR_ERROR_RE.test(l))
      hasErr = true;
    if (TR_SUMMARY_RE.test(l))
      hasSummary = true;
  }
  if (!hasErr || !hasSummary || diffLike > lines.length * 0.4)
    return null;
  const keep = new Set;
  for (let i = 0;i < Math.min(2, lines.length); i++)
    keep.add(i);
  for (let i = Math.max(0, lines.length - 4);i < lines.length; i++)
    keep.add(i);
  let inFailureBlock = false;
  for (let i = 0;i < lines.length; i++) {
    const l = lines[i];
    if (TR_FAIL_HEADER_RE.test(l))
      inFailureBlock = true;
    if (TR_SUMMARY_HEADER_RE.test(l))
      inFailureBlock = false;
    if (inFailureBlock) {
      keep.add(i);
      continue;
    }
    if (TR_SUMMARY_RE.test(l)) {
      keep.add(i);
      if (i + 1 < lines.length)
        keep.add(i + 1);
      continue;
    }
    if (TR_ERROR_RE.test(l)) {
      for (let k = Math.max(0, i - 6);k <= Math.min(lines.length - 1, i + 6); k++)
        keep.add(k);
    }
  }
  const out = [];
  const keptIdx = [];
  let omitS = -1, omitE = -1;
  const flush = () => {
    if (omitS >= 0) {
      const count = omitE - omitS + 1;
      const la = lineNums[omitS] ?? omitS + 1;
      const lb = lineNums[omitE] ?? omitE + 1;
      const preview = lines[omitS].trim().slice(0, 60);
      out.push(`… [${count} lines omitted: ${la}-${lb}${preview ? ` | ${preview}` : ""}]`);
      omitS = -1;
      omitE = -1;
    }
  };
  for (let i = 0;i < lines.length; i++) {
    if (keep.has(i)) {
      flush();
      out.push(lines[i]);
      keptIdx.push(i);
    } else {
      if (omitS < 0)
        omitS = i;
      omitE = i;
    }
  }
  flush();
  const newText = out.join(`
`);
  const origTok = estimateTokens(text), newTok = estimateTokens(newText);
  if (1 - newTok / Math.max(1, origTok) < 0.22)
    return null;
  return {
    text: newText,
    changed: true,
    origChars: text.length,
    newChars: newText.length,
    estSavedTokens: origTok - newTok,
    origEstTokens: origTok,
    newEstTokens: newTok,
    keptLines: newText.split(`
`).length,
    origLines: lines.length,
    keptLineIndices: keptIdx,
    ms: Date.now() - t0,
    backend: "local-rules-0ms",
    modelLabel: "local-rules-0ms",
    reason: "test-run-shape"
  };
}
function shapeReadOutline(text, pathStr, lineNums, t0) {
  const cleanPath = String(pathStr || "").replace(/:\d.*$/, "");
  if (!OUTLINE_EXT_RE.test(cleanPath))
    return null;
  const lines = text.split(`
`);
  if (lines.length < 200)
    return null;
  const keep = new Set;
  for (let i = 0;i < Math.min(12, lines.length); i++)
    keep.add(i);
  for (let i = Math.max(0, lines.length - 4);i < lines.length; i++)
    keep.add(i);
  for (let i = 0;i < Math.min(60, lines.length); i++)
    if (OUTLINE_IMPORT_RE.test(lines[i]))
      keep.add(i);
  for (let i = 0;i < lines.length; i++) {
    const l = lines[i];
    const isSig = OUTLINE_SIG_RE.test(l) || OUTLINE_METHOD_RE.test(l);
    if (!isSig && !/^[A-Z][A-Z0-9_]{2,}\s*=/.test(l))
      continue;
    keep.add(i);
    for (let k = Math.max(0, i - 2);k < i; k++) {
      if (OUTLINE_COMMENT_RE.test(lines[k]) || /^\s*@\w+/.test(lines[k]))
        keep.add(k);
    }
    const next = lines[i + 1];
    if (isSig && next && /^\s*(?:"""|'''|\/\*\*|\*)/.test(next) && next.trim().length <= 200)
      keep.add(i + 1);
  }
  const out = [];
  const keptIdx = [];
  let omitS = -1, omitE = -1;
  let firstOmit = true;
  const flush = () => {
    if (omitS >= 0) {
      const count = omitE - omitS + 1;
      const la = lineNums[omitS] ?? omitS + 1;
      const lb = lineNums[omitE] ?? omitE + 1;
      const hint = firstOmit ? ` — read ${cleanPath}:${la}-${lb} for bodies` : "";
      firstOmit = false;
      out.push(`… [lines ${la}-${lb} omitted (${count} lines)${hint}]`);
      omitS = -1;
      omitE = -1;
    }
  };
  for (let i = 0;i < lines.length; i++) {
    if (keep.has(i)) {
      flush();
      out.push(lines[i]);
      keptIdx.push(i);
    } else {
      if (omitS < 0)
        omitS = i;
      omitE = i;
    }
  }
  flush();
  const newText = out.join(`
`);
  const origTok = estimateTokens(text), newTok = estimateTokens(newText);
  if (1 - newTok / Math.max(1, origTok) < 0.22)
    return null;
  return {
    text: newText,
    changed: true,
    origChars: text.length,
    newChars: newText.length,
    estSavedTokens: origTok - newTok,
    origEstTokens: origTok,
    newEstTokens: newTok,
    keptLines: newText.split(`
`).length,
    origLines: lines.length,
    keptLineIndices: keptIdx,
    ms: Date.now() - t0,
    backend: "local-rules-0ms",
    modelLabel: "local-rules-0ms",
    reason: "outline-shape"
  };
}
var CMD_SEARCH_RE = /(?:^|[;&|]\s*)(?:\w+=\S*\s+)*(?:rg|e?grep|fgrep|ag|fd|find)\b/;
var CMD_CAT_RE = /^(?:cat|head|tail|sed\s+-n|nl|less|more|bat)\b/;
var CODE_TARGET_RE = /\.(?:pyi?|js|jsx|ts|tsx|mts|cts|mjs|cjs|rs|go|java|kt|c|cc|cpp|h|hpp|cs|rb|php|swift|sh|bash|zsh)$/i;
var DATA_TARGET_RE = /\.(?:json|jsonl|ndjson|csv|tsv|txt|log|out|xml)$/i;
var DOC_TARGET_RE = /\.(?:md|mdx|rst)$/i;
function lineOffsetFromCommand(command) {
  const cmd = String(command || "").trim();
  if (!cmd || cmd.includes(`
`))
    return 1;
  const m = /^(?:(?:cat|nl\s+-ba)\s+\S+\s*\|\s*)*sed\s+-n\s+['"]?(\d+)(?:,(\d+))?p['"]?(?:\s+[^|<>;]+)?$/.exec(cmd);
  if (m)
    return Number(m[1]);
  return 1;
}
function shapeReadDocs(text, pathStr, lineNums, t0, intent = "") {
  const cleanPath = String(pathStr || "").replace(/:\d.*$/, "");
  if (!DOC_TARGET_RE.test(cleanPath))
    return null;
  const lines = text.split(`
`);
  if (lines.length < 80)
    return null;
  const headings = [];
  let inFence = false;
  for (let i = 0;i < lines.length; i++) {
    if (/^\s*```/.test(lines[i]))
      inFence = !inFence;
    if (!inFence && /^#{1,6}\s/.test(lines[i]))
      headings.push(i);
  }
  if (headings.length < 2)
    return null;
  const sections = headings.map((h, m) => ({ head: h, from: h + 1, to: (headings[m + 1] ?? lines.length) - 1 })).filter((s) => s.to - s.from + 1 >= 4);
  if (sections.length < 2)
    return null;
  const terms = intentTerms(intent);
  const keep = new Set;
  for (let i = 0;i < Math.min(12, lines.length); i++)
    keep.add(i);
  for (const h of headings)
    keep.add(h);
  const matched = [];
  for (const s of sections) {
    const bodyText = lines.slice(s.head, s.to + 1).join(`
`);
    const overlap = terms.length ? localOverlapScore(bodyText, terms) : 0;
    if (overlap > 0.35 || ERROR_RE.test(bodyText))
      matched.push({ s, score: overlap });
    for (let k = s.from, shown = 0;k <= s.to && shown < 2; k++) {
      if (lines[k].trim().length > 0) {
        keep.add(k);
        shown++;
      }
    }
  }
  if (matched.length < 2) {
    const byLen = sections.map((s) => ({ s, len: s.to - s.from + 1 })).sort((a, b) => b.len - a.len).slice(0, 2);
    for (const item of byLen)
      if (!matched.some((m) => m.s.head === item.s.head))
        matched.push({ s: item.s, score: 0 });
  }
  for (const mt of matched) {
    for (let k = mt.s.from;k <= mt.s.to; k++)
      keep.add(k);
  }
  for (let i = Math.max(0, lines.length - 3);i < lines.length; i++)
    keep.add(i);
  const out = [];
  const keptIdx = [];
  let omitS = -1, omitE = -1;
  const flush = () => {
    if (omitS >= 0) {
      const la = lineNums[omitS] ?? omitS + 1;
      const lb = lineNums[omitE] ?? omitE + 1;
      out.push(`… [lines ${la}-${lb} omitted (${omitE - omitS + 1} lines of doc body)]`);
      omitS = -1;
      omitE = -1;
    }
  };
  for (let i = 0;i < lines.length; i++) {
    if (keep.has(i)) {
      flush();
      out.push(lines[i]);
      keptIdx.push(i);
    } else {
      if (omitS < 0)
        omitS = i;
      omitE = i;
    }
  }
  flush();
  const newText = out.join(`
`);
  const origTok = estimateTokens(text), newTok = estimateTokens(newText);
  if (1 - newTok / Math.max(1, origTok) < 0.22)
    return null;
  return {
    text: newText,
    changed: true,
    origChars: text.length,
    newChars: newText.length,
    estSavedTokens: origTok - newTok,
    origEstTokens: origTok,
    newEstTokens: newTok,
    keptLines: newText.split(`
`).length,
    origLines: lines.length,
    keptLineIndices: keptIdx,
    ms: Date.now() - t0,
    backend: "local-rules-0ms",
    modelLabel: "local-rules-0ms",
    reason: "docs-shape"
  };
}
var CMD_TEST_RE = /(?:^|[;&|\s])(?:pytest|py\.test|vitest|jest|mocha|tox|nox|eslint|ruff|mypy|tsc|biome|playwright\s+test|go\s+test|cargo\s+(?:test|clippy)|make\s+(?:test|lint|check)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|typecheck))\b/;
var CMD_HEREDOC_RE = /<<-?\s*['"]?\w+|(?:^|[;&|\s])(?:python3?|node|perl|ruby)\s+(?:-|-[ce]\b)/;
var CMD_AGENT_RE = /^(?:\w+=\S*\s+)*(?:(?:omp|claude)\b[^|]*\s(?:-p|--print)\b|codex\s+exec\b|bun\s+(?:run\s+)?\S*cli\.ts\b[^|]*\s(?:-p|--print)\b)/;
function detectCommandKind(command) {
  const cmd = String(command || "").trim();
  if (!cmd)
    return "other";
  if (CMD_HEREDOC_RE.test(cmd))
    return "heredoc";
  if (CMD_AGENT_RE.test(cmd))
    return "agent";
  if (/^(?:git\s+(?:diff|show)\b|diff\s+)/.test(cmd) || /\bgit\s+diff\b/.test(cmd))
    return "diff";
  if (CMD_TEST_RE.test(cmd))
    return "test";
  if (CMD_SEARCH_RE.test(cmd))
    return "search";
  if (cmd.split(/&&|;|\n/).some((seg) => CMD_CAT_RE.test(seg.trim())))
    return "cat";
  return "other";
}
function catReadTarget(command) {
  const segs = String(command || "").split(/&&|;|\n/).map((s) => s.trim());
  for (const seg of segs) {
    if (!CMD_CAT_RE.test(seg))
      continue;
    for (const part of seg.split(/\s+/)) {
      const q = part.replace(/^['"]|['"]$/g, "");
      if (!q || q.startsWith("-") || /^\d/.test(q))
        continue;
      if (CODE_TARGET_RE.test(q) || DATA_TARGET_RE.test(q) || DOC_TARGET_RE.test(q))
        return q;
    }
  }
  return "";
}
function pruneJsonValue(v) {
  if (Array.isArray(v)) {
    if (v.length > 12) {
      return [
        ...v.slice(0, 5).map(pruneJsonValue),
        `… ${v.length - 8} items omitted`,
        ...v.slice(-3).map(pruneJsonValue)
      ];
    }
    return v.map(pruneJsonValue);
  }
  if (v && typeof v === "object") {
    const entries = Object.entries(v);
    const out = {};
    if (entries.length > 30) {
      for (const [k, val] of entries.slice(0, 18))
        out[k] = pruneJsonValue(val);
      out["…"] = `${entries.length - 23} keys omitted`;
      for (const [k, val] of entries.slice(-5))
        out[k] = pruneJsonValue(val);
    } else {
      for (const [k, val] of entries)
        out[k] = pruneJsonValue(val);
    }
    return out;
  }
  if (typeof v === "string" && v.length > 400)
    return `${v.slice(0, 300)}… [${v.length - 300} chars truncated]`;
  return v;
}
function shapeJsonDump(text, pathStr, lineNums, t0) {
  const clean = String(pathStr || "").replace(/:\d.*$/, "");
  if (!/\.(?:json|jsonl|ndjson)$/i.test(clean))
    return null;
  if (text.length < 6000)
    return null;
  const origTok = estimateTokens(text);
  const isJsonl = /\.(?:jsonl|ndjson)$/i.test(clean);
  let outText = "";
  let keptIdx = [];
  if (!isJsonl) {
    if (text.length <= 30000)
      return null;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    outText = `[display only: compacted JSON — verbatim text kept in the original output/spill]
` + JSON.stringify(pruneJsonValue(parsed), null, 2);
  } else {
    const lines = text.split(`
`);
    if (lines.length < 60)
      return null;
    const keep = new Set;
    for (let i = 0;i < 8; i++)
      keep.add(i);
    for (let i = Math.max(0, lines.length - 8);i < lines.length; i++)
      keep.add(i);
    for (let i = 0;i < lines.length; i++)
      if (ERROR_RE.test(lines[i]))
        keep.add(i);
    const out = ["[display only: compacted JSONL — verbatim text kept in the original output/spill]"];
    let omitS = -1, omitE = -1;
    const flush = () => {
      if (omitS >= 0) {
        out.push(`… [${omitE - omitS + 1} JSONL lines omitted: ${lineNums[omitS] ?? omitS + 1}-${lineNums[omitE] ?? omitE + 1}]`);
        omitS = -1;
        omitE = -1;
      }
    };
    for (let i = 0;i < lines.length; i++) {
      if (keep.has(i)) {
        flush();
        out.push(lines[i]);
        keptIdx.push(i);
      } else {
        if (omitS < 0)
          omitS = i;
        omitE = i;
      }
    }
    flush();
    outText = out.join(`
`);
  }
  const newTok = estimateTokens(outText);
  if (1 - newTok / Math.max(1, origTok) < 0.22)
    return null;
  return {
    text: outText,
    changed: true,
    origChars: text.length,
    newChars: outText.length,
    estSavedTokens: origTok - newTok,
    origEstTokens: origTok,
    newEstTokens: newTok,
    keptLines: outText.split(`
`).length,
    origLines: text.split(`
`).length,
    keptLineIndices: keptIdx,
    ms: Date.now() - t0,
    backend: "local-rules-0ms",
    modelLabel: "local-rules-0ms",
    reason: "json-dump-shape"
  };
}
function shapeGitDiff(text, lineNums, t0) {
  const lines = text.split(`
`);
  if (lines.length < 30 || !/^diff --git /m.test(text))
    return null;
  const keep = new Set;
  for (let i = 0;i < lines.length; i++) {
    const l = lines[i];
    const isCtrl = /^(?:diff --git |index |--- |\+\+\+ |@@ |new file|deleted file|similarity index|rename |Binary files )/.test(l);
    const isChange = (l.startsWith("+") || l.startsWith("-")) && !isCtrl;
    if (isCtrl || isChange || ERROR_RE.test(l)) {
      keep.add(i);
      if (isChange) {
        for (let k = Math.max(0, i - 2);k <= Math.min(lines.length - 1, i + 2); k++) {
          if (lines[k].startsWith(" ") || lines[k] === "")
            keep.add(k);
        }
      }
    }
  }
  const out = [];
  const keptIdx = [];
  let omitS = -1, omitE = -1;
  const flush = () => {
    if (omitS >= 0) {
      const la = lineNums[omitS] ?? omitS + 1;
      const lb = lineNums[omitE] ?? omitE + 1;
      out.push(`… [${omitE - omitS + 1} context lines omitted: ${la}-${lb}]`);
      omitS = -1;
      omitE = -1;
    }
  };
  for (let i = 0;i < lines.length; i++) {
    if (keep.has(i)) {
      flush();
      out.push(lines[i]);
      keptIdx.push(i);
    } else {
      if (omitS < 0)
        omitS = i;
      omitE = i;
    }
  }
  flush();
  const outText = out.join(`
`);
  const origTok = estimateTokens(text), newTok = estimateTokens(outText);
  if (1 - newTok / Math.max(1, origTok) < 0.22)
    return null;
  return {
    text: outText,
    changed: true,
    origChars: text.length,
    newChars: outText.length,
    estSavedTokens: origTok - newTok,
    origEstTokens: origTok,
    newEstTokens: newTok,
    keptLines: outText.split(`
`).length,
    origLines: lines.length,
    keptLineIndices: keptIdx,
    ms: Date.now() - t0,
    backend: "local-rules-0ms",
    modelLabel: "local-rules-0ms",
    reason: "diff-shape"
  };
}
function profileFor(toolName) {
  const k = String(toolName || "").toLowerCase();
  if (PROFILES[k])
    return PROFILES[k];
  if (/search|fetch|web/.test(k))
    return PROFILES.web_search;
  return PROFILES.bash;
}
function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}
function hashString(s) {
  let h1 = 2166136261, h2 = 2654435769;
  for (let i = 0;i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c + i, 2246822507);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
function preprocess(text, isCodeOrRead = false) {
  const orig = text.split(`
`);
  const out = [];
  const n = orig.length;
  let collapsedChars = 0;
  let i = 0;
  const shapeForm = (l) => isCodeOrRead ? l.trim() : l.replace(/\d+/g, "#").trim();
  const indices = (a, b) => {
    const r = [];
    for (let k = a;k < b; k++)
      r.push(k);
    return r;
  };
  while (i < n) {
    const line = orig[i];
    if (line.length > 420) {
      const shaped = isCodeOrRead ? line.slice(0, 290) + " … [line cut]" : `${line.slice(0, 240)} … [+${line.length - 276} chars] ${line.slice(-36)}`;
      collapsedChars += line.length - shaped.length;
      out.push({ text: shaped, origIndex: i, origLinesCovered: [i] });
      i++;
      continue;
    }
    if (line.trim() === "") {
      let j = i + 1;
      while (j < n && orig[j].trim() === "")
        j++;
      if (j - i >= 4) {
        collapsedChars += j - i - 1;
        out.push({ text: "", origIndex: i, origLinesCovered: [i] });
        i = j;
        continue;
      }
      for (let k = i;k < j; k++)
        out.push({ text: orig[k], origIndex: k, origLinesCovered: [k] });
      i = j;
      continue;
    }
    if (DECORATIVE_RE.test(line.trim())) {
      let j = i + 1;
      while (j < n && DECORATIVE_RE.test(orig[j].trim()))
        j++;
      if (j - i >= 12) {
        out.push({ text: line, origIndex: i, origLinesCovered: [i] });
        out.push({
          text: `… [${j - i - 2} similar separator lines folded]`,
          origIndex: -1,
          origLinesCovered: indices(i + 1, j - 1)
        });
        out.push({ text: orig[j - 1], origIndex: j - 1, origLinesCovered: [j - 1] });
        collapsedChars += orig.slice(i + 1, j - 1).reduce((a, b) => a + b.length, 0);
        i = j;
        continue;
      }
      for (let k = i;k < j; k++)
        out.push({ text: orig[k], origIndex: k, origLinesCovered: [k] });
      i = j;
      continue;
    }
    const form = shapeForm(line);
    if (form.length >= 6) {
      let j = i + 1;
      while (j < n && shapeForm(orig[j]) === form)
        j++;
      if (j - i >= 6) {
        out.push({ text: orig[i], origIndex: i, origLinesCovered: [i] });
        out.push({
          text: `… [${j - i - 2} similar repeated lines folded · orig lines ${i + 3}-${j - 2}]`,
          origIndex: -1,
          origLinesCovered: indices(i + 1, j - 1)
        });
        out.push({ text: orig[j - 1], origIndex: j - 1, origLinesCovered: [j - 1] });
        collapsedChars += orig.slice(i + 1, j - 1).reduce((a, b) => a + b.length, 0);
        i = j;
        continue;
      }
    }
    out.push({ text: line, origIndex: i, origLinesCovered: [i] });
    i++;
  }
  return { lines: out, collapsedChars };
}
function chunkLines(lines, base = 6, maxChunks = 36, maxStateChars = 46000) {
  if (!lines.length)
    return [];
  let size = Math.max(4, Math.min(8, base));
  while (Math.ceil(lines.length / size) > maxChunks)
    size++;
  for (let guard = 0;guard < 30; guard++) {
    const cs = [];
    for (let s = 0;s < lines.length; s += size) {
      const slice = lines.slice(s, Math.min(s + size, lines.length));
      cs.push({
        id: `b${cs.length + 1}`,
        start: s,
        end: s + slice.length - 1,
        text: slice.map((l) => l.text).join(`
`),
        chars: slice.reduce((a, l) => a + l.text.length + 1, 0)
      });
    }
    const total = cs.reduce((a, c) => a + c.text.length, 0);
    if (total <= maxStateChars || size >= 200)
      return cs;
    size = Math.ceil(size * 1.25) + 1;
  }
  return [];
}
function intentTerms(intent, toolInputSummary = "") {
  const src = `${intent || ""} ${toolInputSummary || ""}`.toLowerCase();
  const terms = new Set;
  const stop = new Set(["this", "that", "with", "from", "have", "will", "what", "when", "then", "into", "file", "path", "tool", "read", "true", "false", "null"]);
  for (const m of src.matchAll(/[a-z_][a-z0-9_]{3,}/g)) {
    if (!stop.has(m[0]))
      terms.add(m[0]);
  }
  for (const m of src.matchAll(/\d{4,}/g))
    terms.add(m[0]);
  for (const m of src.matchAll(/[\u4e00-\u9fff]{2,}/g))
    terms.add(m[0]);
  return [...terms].slice(0, 40);
}
function localOverlapScore(text, terms) {
  if (!terms.length)
    return 0.3;
  const lower = text.toLowerCase();
  let hit = 0;
  for (const t of terms)
    if (lower.includes(t))
      hit++;
  return Math.min(1, hit / Math.min(6, Math.max(2, Math.ceil(terms.length * 0.25))));
}
var defaultCache = new Map;
var defaultTpm = { events: [] };
function tpmAllow(tpm, estTokens, now) {
  tpm.events = tpm.events.filter((e) => now - e.ts < 60000);
  const used = tpm.events.reduce((a, e) => a + e.tokens, 0);
  if (used + estTokens > SPOTLIGHT_GEMINI_TPM)
    return false;
  tpm.events.push({ ts: now, tokens: estTokens });
  return true;
}
function heuristicScore(text, terms, profile, isRead) {
  let s = 0.2;
  if (ERROR_RE.test(text))
    s += 0.32;
  if (SKELETON_RE.test(text))
    s += isRead ? profile.skeletonBoost * 1.5 : 0.05;
  s += 0.35 * localOverlapScore(text, terms);
  return Math.min(0.98, s);
}
function unchanged(text, ms, backend, reason) {
  const n = text.split(`
`).length;
  const t = estimateTokens(text);
  return {
    text,
    changed: false,
    origChars: text.length,
    newChars: text.length,
    estSavedTokens: 0,
    origEstTokens: t,
    newEstTokens: t,
    keptLines: n,
    origLines: n,
    keptLineIndices: Array.from({ length: n }, (_, i) => i),
    ms,
    backend,
    modelLabel: backend,
    reason
  };
}
async function shapeToolOutput(text, opts) {
  const t0 = Date.now();
  const toolName = String(opts.toolName || "").toLowerCase();
  const isRead = toolName === "read";
  const tiRec = opts.toolInput && typeof opts.toolInput === "object" ? opts.toolInput : {};
  const command = typeof tiRec.command === "string" ? tiRec.command : "";
  let profile = { ...profileFor(toolName), ...opts.profileOverride || {} };
  if ((toolName === "bash" || toolName === "eval") && detectCommandKind(command) === "search") {
    profile = { ...profileFor("grep"), ...opts.profileOverride || {} };
  }
  const rawLines = text.split(`
`);
  const origLines = rawLines.length;
  const origChars = text.length;
  const origEstTokens = estimateTokens(text);
  const baseLine = isRead ? 1 : lineOffsetFromCommand(command);
  const origLineNums = opts.lineNumbers && opts.lineNumbers.length === origLines ? opts.lineNumbers : Array.from({ length: origLines }, (_, i) => i + baseLine);
  if (opts.skip)
    return unchanged(text, Date.now() - t0, "local-skip", "skip-option");
  if (!isRead && (toolName === "bash" || toolName === "eval")) {
    const trRes = shapeTestRun(text, origLineNums, t0);
    if (trRes)
      return trRes;
    if (/^diff --git /m.test(text)) {
      const df = shapeGitDiff(text, origLineNums, t0);
      if (df)
        return df;
    }
    const catTarget = catReadTarget(command);
    if (catTarget) {
      if (CODE_TARGET_RE.test(catTarget)) {
        const ol = shapeReadOutline(text, catTarget, origLineNums, t0);
        if (ol)
          return ol;
      } else if (DOC_TARGET_RE.test(catTarget)) {
        const dr = shapeReadDocs(text, catTarget, origLineNums, t0, opts.intent || "");
        if (dr)
          return dr;
      } else if (DATA_TARGET_RE.test(catTarget)) {
        const jd = shapeJsonDump(text, catTarget, origLineNums, t0);
        if (jd)
          return jd;
      }
    }
  }
  if (isRead) {
    const p = String(opts.path || "");
    if (opts.isRangedRead || /:(\d+(?:-\d+)?|raw)\b/.test(p) || /:\d/.test(p)) {
      return unchanged(text, Date.now() - t0, "local-skip", "ranged-or-raw-read");
    }
  }
  if (isRead) {
    const jdR = shapeJsonDump(text, opts.path || "", origLineNums, t0);
    if (jdR)
      return jdR;
    const drR = shapeReadDocs(text, opts.path || "", origLineNums, t0, opts.intent || "");
    if (drR)
      return drR;
    const ol = shapeReadOutline(text, opts.path || "", origLineNums, t0);
    if (ol)
      return ol;
  }
  const minChars = opts.minChars ?? profile.minChars;
  if (origChars < minChars || origLines < profile.minLines) {
    return unchanged(text, Date.now() - t0, "local-skip", "below-threshold");
  }
  const pre = preprocess(text, isRead);
  const cleanLines = pre.lines;
  const lineNums = origLineNums;
  const buildLocalText = (keepSet) => {
    const o = [];
    const keptIdx = new Set;
    let omitS = -1, omitE = -1;
    const flush = () => {
      if (omitS >= 0) {
        const la = lineNums[omitS] ?? omitS + 1, lb = lineNums[omitE] ?? omitE + 1;
        o.push(la === lb ? `… [line ${la} omitted]` : `… [lines ${la}-${lb} omitted]`);
        omitS = -1;
        omitE = -1;
      }
    };
    for (let k = 0;k < cleanLines.length; k++) {
      if (keepSet.has(k)) {
        flush();
        o.push(cleanLines[k].text);
        for (const idx of cleanLines[k].origLinesCovered)
          keptIdx.add(idx);
      } else {
        for (const idx of cleanLines[k].origLinesCovered) {
          if (omitS < 0)
            omitS = idx;
          omitE = idx;
        }
      }
    }
    flush();
    return { body: o.join(`
`), keptIdx: [...keptIdx].sort((a, b) => a - b) };
  };
  const fullKeepSet = new Set(cleanLines.map((_, idx) => idx));
  const preBuilt = buildLocalText(fullKeepSet);
  const localSavedRatio = 1 - estimateTokens(preBuilt.body) / Math.max(1, origEstTokens);
  const targetKeep = opts.keepRatio ?? profile.keepRatio;
  const maxStateChars = 46000;
  const chunks = chunkLines(cleanLines, profile.chunkLines, profile.maxChunks, maxStateChars);
  const earlyTargetChars = Math.max(200, Math.min(Math.floor(origChars * targetKeep), profile.maxKeptChars ?? Infinity));
  if (localSavedRatio >= 0.22 && (preBuilt.body.length <= earlyTargetChars || chunks.length < 3)) {
    const nTok = estimateTokens(preBuilt.body);
    return {
      text: preBuilt.body,
      changed: true,
      origChars,
      newChars: preBuilt.body.length,
      estSavedTokens: origEstTokens - nTok,
      origEstTokens,
      newEstTokens: nTok,
      keptLines: preBuilt.body.split(`
`).length,
      origLines,
      keptLineIndices: preBuilt.keptIdx,
      ms: Date.now() - t0,
      backend: "local-rules-0ms",
      modelLabel: "local-rules-0ms",
      reason: "local-prefold-budget"
    };
  }
  if (chunks.length < 3)
    return unchanged(text, Date.now() - t0, "local-skip", "too-few-chunks");
  const chunkLineRange = (ch) => {
    const cov = cleanLines.slice(ch.start, ch.end + 1).flatMap((l) => l.origLinesCovered);
    if (!cov.length)
      return [1, origLines];
    const a = Math.min(...cov), b = Math.max(...cov);
    return [lineNums[a] ?? a + 1, lineNums[b] ?? b + 1];
  };
  const terms = intentTerms(opts.intent || "", (() => {
    try {
      return JSON.stringify(opts.toolInput ?? {}).slice(0, 250);
    } catch {
      return "";
    }
  })());
  const toolInputSummary = (() => {
    try {
      return JSON.stringify(opts.toolInput ?? {}).slice(0, 250);
    } catch {
      return "";
    }
  })();
  const cache = opts.cache || defaultCache;
  const cacheKey = hashString(`${toolName}
${opts.intent || ""}
${opts.keepRatio ?? ""}
${text}`);
  let scores = null;
  let backend = "local-heuristic";
  const cached = opts.judge ? undefined : cache.get(cacheKey);
  if (opts.presetScores && opts.presetScores.length === chunks.length) {
    scores = opts.presetScores;
    backend = "preset-offline";
  } else if (cached && cached.scores.length === chunks.length) {
    scores = cached.scores;
    backend = cached.backend;
    cache.delete(cacheKey);
    cache.set(cacheKey, cached);
  } else {
    const fetchFn = opts.fetchImpl || fetch;
    const maxQ = MAX_Q_PER_REQ;
    const allBatches = [];
    for (let s = 0;s < chunks.length; s += maxQ)
      allBatches.push(chunks.slice(s, s + maxQ));
    const runBatch = async (bc) => {
      const header = [
        `User goal: ${(opts.intent || "(not provided)").slice(0, 700)}`,
        `Tool: ${toolName} ${toolInputSummary}`,
        `Total lines: ${origLines}. Below are consecutive blocks of the tool output, each shown in full. Score each block independently.`
      ].join(`
`);
      const state = header + `

` + bc.map((c) => {
        const [la, lb] = chunkLineRange(c);
        return `=== BLOCK ${c.id} (lines ${la}-${lb}) ===
${c.text}`;
      }).join(`

`);
      const questions = {};
      for (const c of bc) {
        questions[c.id] = {
          type: "noul",
          instructions: `Is BLOCK ${c.id} needed to answer the user's goal?`,
          criteria: {
            true: "It contains specific facts, numbers, code definitions, file contents, errors, or results directly needed to complete or verify the user's goal.",
            false: "It is boilerplate, repetition, routine progress logs, generic prose, or filler that can be omitted without losing needed information."
          }
        };
      }
      if (opts.judge) {
        const jr = await opts.judge({
          state,
          questions,
          meta: { toolName, intent: opts.intent || "" }
        });
        if (!jr || jr.ok === false || !jr.answers)
          throw new Error("external judge failed");
        const map2 = new Map;
        for (const c of bc) {
          const v = jr.answers[c.id]?.noul;
          if (typeof v === "number" && Number.isFinite(v))
            map2.set(c.id, v);
        }
        if (map2.size === 0)
          throw new Error("empty judge answers");
        return { map: map2, backend: jr.backend || "gemini-decision-2" };
      }
      const estIn = Math.ceil(state.length / 3.6);
      const now = Date.now();
      const tpm = opts.tpmState || defaultTpm;
      let toOpenRouter = opts.forceBackend === "openrouter";
      if (opts.forceBackend !== "openrouter" && opts.forceBackend !== "gemini") {
        if (!tpmAllow(tpm, estIn, now))
          toOpenRouter = true;
      } else if (opts.forceBackend === "gemini") {
        tpmAllow(tpm, estIn, now);
      }
      const headers = {
        "Content-Type": "application/json",
        "X-Judge-Role": RELAY_ROLE
      };
      if (toOpenRouter)
        headers["X-Judge-Backend"] = "openrouter";
      const res = await fetchFn(RELAY_URL, {
        method: "POST",
        headers,
        body: JSON.stringify({ state, questions }),
        signal: AbortSignal.timeout(JUDGE_TIMEOUT_MS)
      });
      if (!res.ok)
        throw new Error(`relay HTTP ${res.status}`);
      const data = await res.json();
      const map = new Map;
      for (const c of bc) {
        const v = data.answers?.[c.id]?.noul;
        if (typeof v === "number" && Number.isFinite(v))
          map.set(c.id, v);
      }
      if (map.size === 0)
        throw new Error("empty judge answers");
      return { map, backend: data.backend || (toOpenRouter ? "openrouter" : "gemini-decision-2") };
    };
    try {
      const results = new Array(allBatches.length).fill(null);
      let cursor = 0;
      const conc = Math.min(4, Math.max(1, opts.concurrency ?? DEFAULT_CONCURRENCY));
      await Promise.all(Array.from({ length: Math.min(conc, allBatches.length) }, async () => {
        while (cursor < allBatches.length) {
          const idx = cursor++;
          try {
            results[idx] = await runBatch(allBatches[idx]);
          } catch {
            results[idx] = null;
          }
        }
      }));
      if (results.every((r) => r === null)) {
        return unchanged(text, Date.now() - t0, "fail-open", "all-batches-failed");
      }
      scores = [];
      const bset = new Set;
      for (let bi = 0;bi < allBatches.length; bi++) {
        const r = results[bi];
        if (r?.backend)
          bset.add(r.backend);
        for (const c of allBatches[bi]) {
          const v = r?.map.get(c.id);
          if (typeof v === "number")
            scores.push(Math.max(0, Math.min(1, v)));
          else
            scores.push(heuristicScore(c.text, terms, profile, isRead));
        }
      }
      backend = bset.size ? [...bset].join("+") : "local-heuristic";
      if (results.every((r) => r !== null)) {
        cache.delete(cacheKey);
        cache.set(cacheKey, { scores, backend });
        while (cache.size > MAX_CACHE_ENTRIES) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined)
            break;
          cache.delete(oldest);
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return unchanged(text, Date.now() - t0, "fail-open", `judge-error: ${msg}`);
    }
  }
  opts.collectScores?.push(scores);
  const hardKeep = new Set;
  for (let k = 0;k < Math.min(profile.headLines, cleanLines.length); k++)
    hardKeep.add(k);
  for (let k = Math.max(0, cleanLines.length - profile.tailLines);k < cleanLines.length; k++)
    hardKeep.add(k);
  hardKeep.add(cleanLines.length - 1);
  const targetChars = Math.max(200, Math.min(Math.floor(origChars * (opts.keepRatio ?? profile.keepRatio)), opts.maxKeptChars ?? profile.maxKeptChars ?? Infinity));
  const hardChars = [...hardKeep].reduce((a, idx) => a + cleanLines[idx].text.length + 1, 0);
  const lw = opts.localWeight ?? profile.localWeight;
  const jw = 1 - lw;
  const ranked = chunks.map((ch, ci) => {
    const err = ERROR_RE.test(ch.text);
    const skel = SKELETON_RE.test(ch.text);
    const local = localOverlapScore(ch.text, terms);
    const pos = profile.positionPrior * (1 - ci / Math.max(1, chunks.length));
    const priority = Math.min(1.4, jw * scores[ci] + lw * local + pos + (err ? profile.errorBoost : 0) + (skel ? profile.skeletonBoost : 0));
    return { ci, ch, priority, err, chars: ch.chars };
  });
  ranked.sort((a, b) => b.priority - a.priority || a.ci - b.ci);
  const keep = new Set(hardKeep);
  let used = hardChars;
  for (const it of ranked) {
    if (used >= targetChars)
      break;
    if (keep.has(it.ch.start) && keep.has(it.ch.end))
      continue;
    if (!it.err && used >= targetChars * 0.88 && used + it.chars > targetChars * 1.12)
      continue;
    for (let k = it.ch.start;k <= it.ch.end; k++)
      keep.add(k);
    used += it.chars;
  }
  if (used < targetChars) {
    const linePriority = [];
    for (let k = 0;k < cleanLines.length; k++) {
      if (keep.has(k))
        continue;
      const ci = chunks.findIndex((c) => k >= c.start && k <= c.end);
      linePriority.push({ k, p: (ci >= 0 ? scores[ci] : 0.5) + 0.28 * localOverlapScore(cleanLines[k].text, terms) });
    }
    linePriority.sort((a, b) => b.p - a.p || a.k - b.k);
    for (const { k } of linePriority) {
      if (used >= targetChars)
        break;
      keep.add(k);
      used += cleanLines[k].text.length + 1;
    }
  }
  for (let k = 1;k < cleanLines.length - 1; k++) {
    if (keep.has(k - 1) && !keep.has(k) && keep.has(k + 1))
      keep.add(k);
  }
  const keptOrig = new Set;
  for (const k of keep) {
    for (const idx of cleanLines[k].origLinesCovered)
      keptOrig.add(idx);
  }
  const out = [];
  let omitStart = -1, omitEnd = -1;
  const flushOmit = () => {
    if (omitStart >= 0) {
      const la = lineNums[omitStart] ?? omitStart + 1;
      const lb = lineNums[omitEnd] ?? omitEnd + 1;
      if (la === lb)
        out.push(`… [line ${la} omitted]`);
      else
        out.push(`… [lines ${la}-${lb} omitted]`);
      omitStart = -1;
      omitEnd = -1;
    }
  };
  for (let k = 0;k < cleanLines.length; k++) {
    if (keep.has(k)) {
      flushOmit();
      const cl = cleanLines[k];
      out.push(cl.text);
    } else {
      for (const idx of cleanLines[k].origLinesCovered) {
        if (omitStart < 0)
          omitStart = idx;
        omitEnd = idx;
      }
    }
  }
  flushOmit();
  const newText = out.join(`
`);
  const newEstTokens = estimateTokens(newText);
  const estSavedTokens = origEstTokens - newEstTokens;
  if (estSavedTokens / Math.max(1, origEstTokens) < 0.22) {
    return unchanged(text, Date.now() - t0, backend, "below-22pct-saving");
  }
  return {
    text: newText,
    changed: true,
    origChars,
    newChars: newText.length,
    estSavedTokens,
    origEstTokens,
    newEstTokens,
    keptLines: newText.split(`
`).length,
    origLines,
    keptLineIndices: [...keptOrig].sort((a, b) => a - b),
    ms: Date.now() - t0,
    backend,
    modelLabel: backend
  };
}
export {
  shapeToolOutput,
  shapeTestRun,
  shapeReadOutline,
  shapeReadDocs,
  shapeJsonDump,
  shapeGitDiff,
  profileFor,
  preprocess,
  localOverlapScore,
  lineOffsetFromCommand,
  intentTerms,
  hashString,
  estimateTokens,
  detectCommandKind,
  defaultCache,
  chunkLines,
  catReadTarget,
  SPOTLIGHT_GEMINI_TPM,
  SKELETON_RE,
  RELAY_URL,
  RELAY_ROLE,
  PROFILES,
  MAX_Q_PER_REQ,
  MAX_CACHE_ENTRIES,
  JUDGE_TIMEOUT_MS,
  ERROR_RE,
  DEFAULT_CONCURRENCY,
  DECORATIVE_RE
};
