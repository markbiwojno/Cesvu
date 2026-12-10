/**
 * src/lib/report/playbook-find.ts - find one phrase in an indexed document.
 *
 * A phrase is matched word by word: each word may be a typo or another form of the phrase word
 * (per the setting), and the words may sit in any order inside a short window. At the Maximum
 * setting a phrase of 3+ words may miss one word; that hit is "possible" and never counts as found.
 */

import type { MatchStrength } from './playbook-phrases.js';
import type { DocIndex, Rules, WordHit, WordMatcher, WordMatchKind } from './playbook-index.js';

export interface Span {
	first: number;
	last: number;
	strength: MatchStrength;
	/** Which alternative (synonym) of the phrase produced it. */
	alt: number;
}

export const RANK: Record<MatchStrength, number> = { exact: 0, close: 1, possible: 2 };

/**
 * Function words. When matching loosely they carry no evidence ("limitation OF liability" would
 * otherwise match "limit ... of"), so the loose search uses only the other words. The exact search
 * still uses every word. "not" is deliberately not here: negation matters.
 */
const STOP = new Set(['a', 'an', 'the', 'of', 'and', 'or', 'to', 'in', 'for', 'by', 'on', 'at', 'as', 'any', 'with', 'from', 'this', 'that']);

export function contentWords(words: string[]): string[] {
	const content = words.filter((w) => !STOP.has(w));
	return content.length > 0 ? content : words;
}

/** A loose match must not run across the end of a sentence: "...without limitation. Liability for..." is two thoughts. */
function crossesSentence(doc: DocIndex, first: number, last: number): boolean {
	const a = doc.tokens[first];
	const b = doc.tokens[last];
	if (a.page !== b.page) return false;
	return /[.;!?](\s|$)/.test(doc.pages[a.page].text.slice(a.end, b.start));
}

/** Spelling run together or apart: "forcemajeure" for "force majeure", and the other way round. */
function joinedSpans(doc: DocIndex, words: string[], alt: number): Span[] {
	const spans: Span[] = [];
	if (words.length >= 2) {
		for (const i of doc.vocab.get(words.join('')) ?? []) spans.push({ first: i, last: i, strength: 'close', alt });
		return spans;
	}
	const target = words[0];
	if (target.length < 6) return spans;
	for (let i = 0; i + 1 < doc.tokens.length; i++) {
		const a = doc.tokens[i].w;
		if (a.length < 2 || a.length >= target.length || !target.startsWith(a)) continue;
		if (a + doc.tokens[i + 1].w === target) spans.push({ first: i, last: i + 1, strength: 'close', alt });
	}
	return spans;
}

/** Strict: the words exactly as typed, next to each other, in order. */
function strictSpans(doc: DocIndex, words: string[], alt: number): Span[] {
	const spans: Span[] = [];
	for (const i of doc.vocab.get(words[0]) ?? []) {
		let ok = true;
		for (let j = 1; j < words.length; j++) {
			if (doc.tokens[i + j]?.w !== words[j]) {
				ok = false;
				break;
			}
		}
		if (ok) spans.push({ first: i, last: i + words.length - 1, strength: 'exact', alt });
	}
	return spans;
}

interface Chosen {
	word: number;
	idx: number;
	s: WordMatchKind;
}

/** Build a span around one matched word by taking the nearest match for every other phrase word. */
function growFrom(doc: DocIndex, lists: WordHit[][], k: number, maxSpan: number, word: number, hit: WordHit, allowMissing: boolean, alt: number): Span | null {
	const chosen: Chosen[] = [{ word, idx: hit.idx, s: hit.strength }];
	let missing = 0;
	for (let j = 0; j < k; j++) {
		if (j === word) continue;
		let best = -1;
		let bestS: WordMatchKind = 'exact';
		let bestD = Infinity;
		for (const m of lists[j]) {
			const d = Math.abs(m.idx - hit.idx);
			if (d >= maxSpan) {
				if (m.idx > hit.idx) break;
				continue;
			}
			if (chosen.some((c) => c.idx === m.idx)) continue;
			if (d < bestD) {
				best = m.idx;
				bestS = m.strength;
				bestD = d;
			}
		}
		if (best < 0) {
			if (allowMissing && missing === 0) {
				missing = 1;
				continue;
			}
			return null;
		}
		chosen.push({ word: j, idx: best, s: bestS });
	}
	const idxs = chosen.map((c) => c.idx);
	const first = Math.min(...idxs);
	const last = Math.max(...idxs);
	if (last - first + 1 > maxSpan) return null;
	if (crossesSentence(doc, first, last)) return null;
	// Words in order and side by side are found by strictSpans (exact); anything found here is close or possible.
	return { first, last, strength: missing > 0 ? 'possible' : 'close', alt };
}

/** Every place one alternative of a phrase matches. */
export function findAlternative(doc: DocIndex, words: string[], alt: number, rules: Rules, strict: boolean, matcher: WordMatcher): Span[] {
	const spans = strictSpans(doc, words, alt);
	if (strict) return spans;
	spans.push(...joinedSpans(doc, words, alt));
	// Loose search: function words are ignored, and a missing word needs 3+ content words to stand on.
	const content = contentWords(words);
	const k = content.length;
	const lists = content.map((w) => matcher.matches(w));
	const maxSpan = k + rules.extraSpan;
	for (const hit of lists[0]) {
		const s = growFrom(doc, lists, k, maxSpan, 0, hit, false, alt);
		if (s) spans.push(s);
	}
	if (rules.allowMissing && k >= 3) {
		for (let w = 0; w < k; w++) {
			for (const hit of lists[w]) {
				const s = growFrom(doc, lists, k, maxSpan, w, hit, true, alt);
				if (s) spans.push(s);
			}
		}
	}
	return spans;
}

/** Overlapping spans are one hit: keep the stronger. */
export function dedupeSpans(spans: Span[]): Span[] {
	const sorted = [...spans].sort(
		(a, b) => a.first - b.first || RANK[a.strength] - RANK[b.strength] || a.last - a.first - (b.last - b.first)
	);
	const out: Span[] = [];
	for (const s of sorted) {
		const prev = out[out.length - 1];
		if (prev && s.first <= prev.last) {
			if (RANK[s.strength] < RANK[prev.strength]) out[out.length - 1] = s;
			continue;
		}
		out.push(s);
	}
	return out;
}
