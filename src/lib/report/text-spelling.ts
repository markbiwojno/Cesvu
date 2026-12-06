/**
* src/lib/report/text-spelling.ts — cautious spelling merges for Text Column
* Analysis, using Damerau-Levenshtein distance.
*
* Rules (all must hold for a rare word to merge into a common one):
*   - the rare word has at least MIN_LENGTH letters (short words are exact-only:
*     "sell" and "seal" are one edit apart and both real);
*   - it appears at most MAX_RARE times; the target at least MIN_TARGET times
*     and at least RATIO times as often;
*   - both start with the same letter;
*   - the edit distance is within the limit for the rare word's length;
*   - exactly one best target exists (ties are left alone).
* The result is a guess from this column's own word frequencies, so reports
* list every merge for the reader to check.
*/

export const MIN_LENGTH = 6;
export const MAX_RARE = 2;
export const MIN_TARGET = 3;
export const RATIO = 3;

/** Edits allowed for a word of this length (0 = exact match only). */
export function allowedEdits(length: number): number {
	if (length < MIN_LENGTH) return 0;
	return length <= 8 ? 1 : 2;
}

/**
* Damerau-Levenshtein (optimal string alignment): insert, delete, substitute,
* or swap two neighbouring letters, each costing 1. Stops early and returns
* `limit + 1` once the distance is certain to exceed `limit`.
*/
export function damerauLevenshtein(a: string, b: string, limit = Infinity): number {
	if (a === b) return 0;
	if (Math.abs(a.length - b.length) > limit) return limit + 1;
	const n = a.length;
	const m = b.length;
	if (n === 0) return m;
	if (m === 0) return n;
	let prev2: number[] = new Array(m + 1).fill(0);
	let prev: number[] = Array.from({ length: m + 1 }, (_, j) => j);
	for (let i = 1; i <= n; i++) {
		const cur: number[] = new Array(m + 1);
		cur[0] = i;
		let rowMin = cur[0];
		for (let j = 1; j <= m; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				v = Math.min(v, prev2[j - 2] + 1);
			}
			cur[j] = v;
			if (v < rowMin) rowMin = v;
		}
		if (rowMin > limit) return limit + 1;
		prev2 = prev;
		prev = cur;
	}
	return prev[m];
}

/** One applied merge: the rare spelling, what it became, and the evidence. */
export interface SpellingMerge {
	from: string;
	to: string;
	/** How many times `from` appeared. */
	fromCount: number;
	/** How many times `to` appeared (before merging). */
	toCount: number;
	distance: number;
}

/**
* Decide merges from word counts (words already lowercased). Returns one
* entry per merged rare word, ordered by how often the target appears, then
* alphabetically — stable for reports and tests.
*/
export function findSpellingMerges(counts: Map<string, number>): SpellingMerge[] {
	// Common words grouped by first letter: a rare word is only ever compared with
	// words that start with the same letter, which keeps a big vocabulary fast.
	const common = new Map<string, Array<[string, number]>>();
	for (const [w, c] of counts) {
		if (c < MIN_TARGET) continue;
		const list = common.get(w[0]);
		if (list) list.push([w, c]);
		else common.set(w[0], [[w, c]]);
	}
	const merges: SpellingMerge[] = [];
	for (const [word, count] of counts) {
		if (count > MAX_RARE || word.length < MIN_LENGTH) continue;
		const limit = allowedEdits(word.length);
		let best: { to: string; toCount: number; d: number } | null = null;
		let tie = false;
		for (const [target, tc] of common.get(word[0]) ?? []) {
			if (target === word || target[0] !== word[0] || tc < count * RATIO) continue;
			const d = damerauLevenshtein(word, target, limit);
			if (d > limit) continue;
			if (!best || d < best.d || (d === best.d && tc > best.toCount)) {
				best = { to: target, toCount: tc, d };
				tie = false;
			} else if (d === best.d && tc === best.toCount) {
				tie = true;
			}
		}
		if (best && !tie) {
			merges.push({ from: word, to: best.to, fromCount: count, toCount: best.toCount, distance: best.d });
		}
	}
	return merges.sort((x, y) => y.toCount - x.toCount || x.to.localeCompare(y.to) || x.from.localeCompare(y.from));
}

/** Apply merges to a token list. */
export function applySpellingMerges(tokens: string[], merges: SpellingMerge[]): string[] {
	if (merges.length === 0) return tokens;
	const map = new Map(merges.map((m) => [m.from, m.to]));
	return tokens.map((t) => map.get(t) ?? t);
}