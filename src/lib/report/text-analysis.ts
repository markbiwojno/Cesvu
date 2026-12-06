/**
* src/lib/report/text-analysis.ts - analyse ONE free-text description column
* (Text Column Analysis): overview, ranked offerings, key terms and phrases,
* spelling merges, and unusual entries.
*
* Everything is rule-based and deterministic - no model, no network. Every
* flag carries a plain-language reason and the row number so a reader can
* check it. Terms that appear in many rows are marked "common across the
* column" using the column's OWN frequencies (not an English baseline), so
* filler like "services" is separated from what is distinctive.
*/

import {
	splitOfferings,
	tokenize,
	stemWord,
	hasBrokenCharacters,
	hasUnbalancedBrackets
} from './text-clean.js';
import { findSpellingMerges, applySpellingMerges, type SpellingMerge } from './text-spelling.js';
import {
	findNearDuplicates,
	buildServiceGroups,
	summarizeBreadth,
	type DuplicateCluster,
	type ServiceGroup,
	type BreadthSummary
} from './text-groups.js';

/** A term in at least this share of rows is "common across the column". */
export const COMMON_SHARE = 0.25;
/** "Common" needs at least this many filled rows (tiny columns share everything). */
export const MIN_ROWS_FOR_COMMON = 8;
/** The "wording unlike the rest" check needs at least this many filled rows. */
export const MIN_ROWS_FOR_UNLIKE = 20;

export const STOP_WORDS: ReadonlySet<string> = new Set(
	(
		'a about above after again all also am an and any are as at be because been before being below ' +
		'between both but by can could did do does doing down during each etc few for from further had ' +
		'has have having he her here hers him his how i if in into is it its just may me more most my ' +
		'no nor not of off on once only or other our ours out over own per same she should so some such ' +
		'than that the their theirs them then there these they this those through to too under until up ' +
		'us very was we were what when where which while who whom why will with would you your yours ' +
		'limited including include includes'
	).split(' ')
);

export interface TextAnalysisOptions {
	/** Merge likely misspellings into the common word (default true). */
	spellingMerge?: boolean;
	/** Extra words to leave out of terms and phrases (e.g. "inc", "ltd"). */
	ignoreWords?: string[];
	/** Optional cap on filled rows analysed. Default: no cap, every row is analysed. */
	maxRows?: number;
	/** Row number to report for each input value (default: index + 1). */
	rowNumbers?: number[];
}

export interface TermStat {
	term: string;
	/** Rows containing the term (each row counted once). */
	rows: number;
	/** rows / filled rows. */
	share: number;
	/** In at least COMMON_SHARE of rows - filler rather than distinctive. */
	common: boolean;
}

export interface OfferingStat {
	offering: string;
	rows: number;
	share: number;
}

export type UnusualCode =
	| 'long'
	| 'short'
	| 'caps'
	| 'broken'
	| 'spaces'
	| 'brackets'
	| 'placeholder'
	| 'unlike';

export interface UnusualEntry {
	row: number;
	text: string;
	reasons: Array<{ code: UnusualCode; label: string }>;
}

export interface SpellingMergeRows extends SpellingMerge {
	/** Row numbers where the rare spelling appeared. */
	rows: number[];
}

export interface LengthBucket {
	label: string;
	count: number;
}

export interface TextColumnAnalysis {
	/** Rows with text that were analysed. */
	filled: number;
	/** Empty cells among the rows scanned. */
	blank: number;
	/** True when more filled rows existed than maxRows. */
	truncated: boolean;
	words: { min: number; median: number; p90: number; max: number };
	histogram: LengthBucket[];
	offerings: OfferingStat[];
	terms: TermStat[];
	phrases: TermStat[];
	merges: SpellingMergeRows[];
	unusual: UnusualEntry[];
	/** Clusters of rows with the same or almost the same wording. */
	duplicates: DuplicateCluster[];
	/** Overlapping groups of terms that tend to appear in the same rows. */
	groups: ServiceGroup[];
	/** How many different offerings rows list (focused vs broad). */
	breadth: BreadthSummary;
}

const PLACEHOLDER = /^(?:n\/?a|na|none|nil|null|tbd|tba|test|testing|unknown|xx+|-+|\.+|\?+|see website|see web ?site)$/i;

const BUCKETS: Array<{ label: string; min: number; max: number }> = [
	{ label: '1 word', min: 1, max: 1 },
	{ label: '2-3', min: 2, max: 3 },
	{ label: '4-6', min: 4, max: 6 },
	{ label: '7-12', min: 7, max: 12 },
	{ label: '13-25', min: 13, max: 25 },
	{ label: '26+', min: 26, max: Infinity }
];

function median(sorted: number[]): number {
	const n = sorted.length;
	if (n === 0) return 0;
	const mid = n >> 1;
	return n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(sorted: number[], p: number): number {
	return sorted.length ? sorted[Math.floor(p * (sorted.length - 1))] : 0;
}

function mostCommon(forms: Map<string, number>): string {
	let best = '';
	let bestN = -1;
	for (const [f, n] of forms) {
		if (n > bestN || (n === bestN && f.localeCompare(best) < 0)) {
			best = f;
			bestN = n;
		}
	}
	return best;
}

function bump(map: Map<string, Map<string, number>>, key: string, form: string): void {
	let forms = map.get(key);
	if (!forms) map.set(key, (forms = new Map()));
	forms.set(form, (forms.get(form) ?? 0) + 1);
}

interface Entry {
	row: number;
	raw: string;
	words: number;
	offerings: string[];
	tokens: string[][];
}

export function analyzeTextColumn(
	values: ReadonlyArray<string | null | undefined>,
	options: TextAnalysisOptions = {}
): TextColumnAnalysis {
	const maxRows = options.maxRows ?? Infinity;
	const ignore = new Set((options.ignoreWords ?? []).map((w) => w.toLowerCase().trim()).filter(Boolean));
	const ignoreStems = new Set([...ignore].map(stemWord));
	const isNoise = (w: string) =>
		w.length < 3 || STOP_WORDS.has(w) || ignore.has(w) || ignoreStems.has(stemWord(w));

	// 1. scan
	const entries: Entry[] = [];
	let blank = 0;
	let truncated = false;
	for (let i = 0; i < values.length; i++) {
		const raw = values[i] == null ? '' : String(values[i]);
		if (raw.trim() === '') {
			blank++;
			continue;
		}
		if (entries.length >= maxRows) {
			truncated = true;
			break;
		}
		const offerings = splitOfferings(raw);
		entries.push({
			row: options.rowNumbers?.[i] ?? i + 1,
			raw,
			words: raw.trim().split(/\s+/).length,
			offerings,
			tokens: offerings.map(tokenize)
		});
	}
	const filled = entries.length;

	// 2. spelling merges (counts over every token, then applied)
	const raw: Map<string, number> = new Map();
	for (const e of entries) for (const t of e.tokens) for (const w of t) raw.set(w, (raw.get(w) ?? 0) + 1);
	const found = options.spellingMerge === false ? [] : findSpellingMerges(raw);
	// One pass over the tokens finds the rows of every merged spelling (a scan per
	// merge would be slow on a large column).
	const mergeRows = new Map<string, number[]>(found.map((m) => [m.from, []]));
	if (found.length) {
		for (const e of entries) {
			const seen = new Set<string>();
			for (const t of e.tokens) {
				for (const w of t) {
					const list = mergeRows.get(w);
					if (list && !seen.has(w)) {
						seen.add(w);
						list.push(e.row);
					}
				}
			}
		}
	}
	const merges: SpellingMergeRows[] = found.map((m) => ({ ...m, rows: mergeRows.get(m.from)! }));
	if (found.length) for (const e of entries) e.tokens = e.tokens.map((t) => applySpellingMerges(t, found));

	// 3. terms (rows containing each stem), phrases, offerings
	const termRows = new Map<string, number>();
	const termForms = new Map<string, Map<string, number>>();
	const phraseRows = new Map<string, number>();
	const phraseForms = new Map<string, Map<string, number>>();
	const offerRows = new Map<string, number>();
	const offerForms = new Map<string, Map<string, number>>();
	const rowStems: Array<Set<string>> = [];
	const rowOffers: number[] = [];

	for (const e of entries) {
		const stems = new Set<string>();
		const phrases = new Set<string>();
		const offers = new Set<string>();
		e.tokens.forEach((tokens, oi) => {
			const offerKey: string[] = [];
			for (const w of tokens) {
				if (isNoise(w)) continue;
				const s = stemWord(w);
				stems.add(s);
				offerKey.push(s);
				bump(termForms, s, w);
			}
			if (offerKey.length) {
				const key = offerKey.join(' ');
				offers.add(key);
				bump(offerForms, key, e.offerings[oi].toLowerCase().replace(/\s+/g, ' ').trim());
			}
			for (const n of [2, 3]) {
				for (let i = 0; i + n <= tokens.length; i++) {
					const win = tokens.slice(i, i + n);
					if (win.some(isNoise)) continue;
					const key = win.map(stemWord).join(' ');
					phrases.add(key);
					bump(phraseForms, key, win.join(' '));
				}
			}
		});
		rowStems.push(stems);
		rowOffers.push(offers.size);
		for (const s of stems) termRows.set(s, (termRows.get(s) ?? 0) + 1);
		for (const p of phrases) phraseRows.set(p, (phraseRows.get(p) ?? 0) + 1);
		for (const o of offers) offerRows.set(o, (offerRows.get(o) ?? 0) + 1);
	}

	const share = (n: number) => (filled ? n / filled : 0);
	const byRows = <T extends { rows: number }>(a: T, b: T, name: (x: T) => string) =>
		b.rows - a.rows || name(a).localeCompare(name(b));

	const terms: TermStat[] = [...termRows].map(([stem, rows]) => ({
		term: mostCommon(termForms.get(stem)!),
		rows,
		share: share(rows),
		common: filled >= MIN_ROWS_FOR_COMMON && share(rows) >= COMMON_SHARE
	}));
	terms.sort((a, b) => byRows(a, b, (x) => x.term));

	let phraseList = [...phraseRows]
		.filter(([, rows]) => rows >= 2)
		.map(([key, rows]) => ({ key, term: mostCommon(phraseForms.get(key)!), rows }));
	// A two-word phrase that only ever appears inside a three-word one is redundant.
	const trigrams = phraseList.filter((p) => p.key.split(' ').length === 3);
	phraseList = phraseList.filter(
		(p) =>
			p.key.split(' ').length === 3 ||
			!trigrams.some((t) => t.rows === p.rows && ` ${t.key} `.includes(` ${p.key} `))
	);
	const phrases: TermStat[] = phraseList
		.map((p) => ({
			term: p.term,
			rows: p.rows,
			share: share(p.rows),
			common: filled >= MIN_ROWS_FOR_COMMON && share(p.rows) >= COMMON_SHARE
		}))
		.sort((a, b) => byRows(a, b, (x) => x.term));

	const offerings: OfferingStat[] = [...offerRows]
		.map(([key, rows]) => {
			const shown = mostCommon(offerForms.get(key)!);
			return { offering: shown.charAt(0).toUpperCase() + shown.slice(1), rows, share: share(rows) };
		})
		.sort((a, b) => b.rows - a.rows || a.offering.localeCompare(b.offering));

	// 4. overview
	const lengths = entries.map((e) => e.words).sort((a, b) => a - b);
	const words = {
		min: lengths[0] ?? 0,
		median: median(lengths),
		p90: percentile(lengths, 0.9),
		max: lengths[lengths.length - 1] ?? 0
	};
	const histogram: LengthBucket[] = BUCKETS.map((b) => ({
		label: b.label,
		count: lengths.filter((n) => n >= b.min && n <= b.max).length
	}));

	// 5. unusual entries
	const q1 = percentile(lengths, 0.25);
	const q3 = percentile(lengths, 0.75);
	const longFence = Math.max(q3 + 1.5 * (q3 - q1), 20);
	const isCaps = (s: string) => /\p{L}/u.test(s) && (s.match(/\p{L}/gu) ?? []).length >= 4 && s === s.toUpperCase();
	const capsShare = filled ? entries.filter((e) => isCaps(e.raw)).length / filled : 0;

	const unusual: UnusualEntry[] = [];
	entries.forEach((e, idx) => {
		const reasons: UnusualEntry['reasons'] = [];
		if (e.words > longFence) {
			reasons.push({ code: 'long', label: `much longer than most (${e.words} words)` });
		}
		if (words.median >= 5 && e.words === 1) {
			reasons.push({ code: 'short', label: 'a single word in a column of longer descriptions' });
		}
		if (capsShare < 0.5 && isCaps(e.raw)) {
			reasons.push({ code: 'caps', label: 'written in all capitals' });
		}
		if (hasBrokenCharacters(e.raw)) {
			reasons.push({ code: 'broken', label: 'contains a broken or unreadable character' });
		}
		if (e.raw !== e.raw.trim()) {
			reasons.push({ code: 'spaces', label: 'has spaces at the start or end' });
		}
		if (hasUnbalancedBrackets(e.raw)) {
			reasons.push({ code: 'brackets', label: 'has an unclosed bracket' });
		}
		if (PLACEHOLDER.test(e.raw.trim())) {
			reasons.push({ code: 'placeholder', label: 'looks like placeholder text' });
		}
		const stems = [...rowStems[idx]];
		if (
			filled >= MIN_ROWS_FOR_UNLIKE &&
			stems.length >= 2 &&
			stems.every((s) => (termRows.get(s) ?? 0) < 3)
		) {
			reasons.push({ code: 'unlike', label: 'wording shares little with the rest of the column' });
		}
		if (reasons.length) unusual.push({ row: e.row, text: e.raw, reasons });
	});
	unusual.sort((a, b) => a.row - b.row);

	// 6. row-level structure
	const groupRows = entries.map((e, i) => ({ row: e.row, text: e.raw, stems: rowStems[i] }));
	const groupTerms = [...termRows].map(([stem, rows]) => ({
		stem,
		term: mostCommon(termForms.get(stem)!),
		common: filled >= MIN_ROWS_FOR_COMMON && share(rows) >= COMMON_SHARE
	}));
	const duplicates = findNearDuplicates(groupRows);
	const groups = buildServiceGroups(groupRows, groupTerms);
	const breadth = summarizeBreadth(entries.map((e, i) => ({ row: e.row, text: e.raw, offerings: rowOffers[i] })));

	return {
		filled,
		blank,
		truncated,
		words,
		histogram,
		offerings,
		terms,
		phrases,
		merges,
		unusual,
		duplicates,
		groups,
		breadth
	};
}