// Zero-dependency heuristic token estimator for context-savings telemetry.
// CJK / Hangul / fullwidth code points average ~1 token each; other non-space
// characters average ~4 characters per token. Purely an estimate, never billing.

function isDenseCjkCodePoint(cp) {
  return (
    (cp >= 0x2e80 && cp <= 0x303f) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x20000 && cp <= 0x3134f)
  );
}

export function estimateTextTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let dense = 0;
  let other = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === 0x20 || (cp >= 0x09 && cp <= 0x0d) || cp === 0x3000) continue;
    if (isDenseCjkCodePoint(cp)) dense += 1;
    else other += 1;
  }
  return Math.round(dense + other / 4);
}

// Rough relative reasoning-weight index per thinking level (NOT official billing).
export const EFFORT_WEIGHTS = {
  minimal: 0.5,
  low: 1,
  medium: 2,
  high: 4,
  xhigh: 8,
  max: 16,
};

export function effortWeight(level) {
  return Object.prototype.hasOwnProperty.call(EFFORT_WEIGHTS, level)
    ? EFFORT_WEIGHTS[level]
    : EFFORT_WEIGHTS.medium;
}

// Trimmed tool output is prompt-side context, so savings are priced per million
// *input* tokens of the model that was routed at that moment. Callers pass the
// model's own rate (see core/pricing.js); no fallback rate is invented here.
export function tokensToCny(tokens, cnyPerMillionInputTokens) {
  const price = Number(cnyPerMillionInputTokens);
  if (!Number.isFinite(price) || price < 0) return null;
  const t = Number.isFinite(tokens) ? tokens : 0;
  return Math.round((t / 1_000_000) * price * 1_000_000) / 1_000_000;
}
