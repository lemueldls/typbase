export interface FuzzyField {
  text: string;
  /** Relative importance for ranking. Defaults to 1. */
  weight?: number;
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

const EXACT_SCORE = 1000;
const CHAR_BASE = 8;
const START_BONUS = 18;
const BOUNDARY_BONUS = 14;
const END_BONUS = 8;
const CHAIN_BONUS = 10;
const MAX_OFFSET_PENALTY = 20;
const MAX_GAP_PENALTY = 24;

function fold(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function isBoundary(text: string, index: number): boolean {
  return index === 0 || !WORD_CHAR.test(text[index - 1] ?? "");
}

function isWordEnd(text: string, index: number): boolean {
  return index >= text.length || !WORD_CHAR.test(text[index] ?? "");
}

function substringScore(token: string, text: string, index: number): number {
  let score = token.length * (CHAR_BASE + CHAIN_BONUS);
  if (index === 0) score += START_BONUS;
  else if (isBoundary(text, index)) score += BOUNDARY_BONUS;
  if (isWordEnd(text, index + token.length)) score += END_BONUS;
  score -= Math.min(index, MAX_OFFSET_PENALTY);

  return score;
}

function subsequenceScore(token: string, text: string): number {
  let score = token.length * CHAR_BASE;
  let cursor = 0;
  let previous = -1;
  let gaps = 0;

  for (let index = 0; index < token.length; index++) {
    const found = text.indexOf(token[index]!, cursor);
    if (found === -1) return 0;

    if (previous === -1) {
      if (found === 0) score += START_BONUS;
      else score -= Math.min(found, MAX_OFFSET_PENALTY);
    } else if (found === previous + 1) {
      score += CHAIN_BONUS;
    } else {
      gaps += found - previous - 1;
    }

    if (found > 0 && isBoundary(text, found)) score += BOUNDARY_BONUS;
    if (index === token.length - 1 && isWordEnd(text, found + 1)) score += END_BONUS;

    previous = found;
    cursor = found + 1;
  }

  score -= Math.min(gaps, MAX_GAP_PENALTY);

  return Math.max(1, score);
}

function tokenScore(token: string, text: string): number {
  if (!token || !text) return 0;
  if (text === token) return EXACT_SCORE;

  let best = 0;
  for (let at = text.indexOf(token); at !== -1; at = text.indexOf(token, at + 1)) {
    best = Math.max(best, substringScore(token, text, at));
  }
  if (best > 0) return best;

  return subsequenceScore(token, text);
}

/**
 * Case- and accent-insensitive fuzzy score for `query` over weighted fields.
 * Every whitespace-separated token must match one field in order. Returns 0
 * when any token fails, higher is better.
 */
export function fuzzyScore(query: string, fields: ReadonlyArray<string | FuzzyField>): number {
  const tokens = fold(query).trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 0;

  const prepared = fields
    .map((field) =>
      typeof field === "string"
        ? { text: field, weight: 1 }
        : { text: field.text, weight: field.weight ?? 1 },
    )
    .filter((field) => field.text.length > 0)
    .map((field) => ({ text: fold(field.text), weight: field.weight }));

  let total = 0;
  for (const token of tokens) {
    let best = 0;
    for (const field of prepared) {
      best = Math.max(best, tokenScore(token, field.text) * field.weight);
    }
    if (best <= 0) return 0;
    total += best;
  }

  return total;
}

/**
 * Items matching `query`, best first. Ties keep their input order.
 */
export function fuzzySearch<T>(
  items: readonly T[],
  query: string,
  fields: (item: T) => ReadonlyArray<string | FuzzyField>,
): T[] {
  if (!query.trim()) return [...items];

  return items
    .map((item, index) => ({ item, index, score: fuzzyScore(query, fields(item)) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map((entry) => entry.item);
}
