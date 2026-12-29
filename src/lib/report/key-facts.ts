/**
 * src/lib/report/key-facts.ts - find dates, money amounts, percentages and durations in a document.
 *
 * Pure (no DOM, no model): the same pages always give the same facts. Every fact is shown as it is
 * written; nothing is converted or labelled ("effective date", "payment"). Each carries its page and
 * the sentence around it so a reviewer can see what it is. Pages are searched one at a time, so a
 * fact is never made from text on two pages.
 */

import { MIN_READABLE_CHARS, collapse, contextAround, locationOf, type PageInput } from './text-context.js';
import { FACT_KINDS, FACT_PATTERNS, isAmbiguousDate, type FactKind } from './key-facts-patterns.js';

export { FACT_KINDS, FACT_LABELS, type FactKind } from './key-facts-patterns.js';
export type { PageInput } from './text-context.js';

/** Facts listed per kind in the report; the report also says how many there were in all. */
export const MAX_FACTS_PER_KIND = 500;
export { MIN_READABLE_CHARS } from './text-context.js';

export interface Fact {
	kind: FactKind;
	/** The text exactly as written in the document. */
	text: string;
	/** "Page 4", or "Paragraph 12" for a document without pages. */
	location: string;
	page: number | null;
	/** The sentence around it. */
	context: string;
	/** True for a numeric date such as 03/04/2026 that can be read two ways. */
	ambiguous: boolean;
	/** Character range in the text the fact came from: start inclusive, end exclusive. */
	start: number;
	end: number;
}

export interface KindResult {
	kind: FactKind;
	/** Up to MAX_FACTS_PER_KIND, in document order. */
	facts: Fact[];
	/** How many there were before the cap. */
	total: number;
}

export interface KeyFactsResult {
	kinds: KindResult[];
	pageCount: number;
	pagesWithText: number;
	/** Facts per page across the chosen kinds, counted before the listing cap. Pages with none are left out; empty for a document without pages. */
	pageCounts: Array<{ page: number; count: number; /** The same count split by kind (only kinds with at least one fact). */ byKind: Partial<Record<FactKind, number>> }>;
}

const trimEnd = (s: string) => s.replace(/[\s.,;:]+$/, '');

/** A bare "5" or "2" before "percent"/"days" is fine, but a year-like number or a page reference is not a fact. */
function worthKeeping(kind: FactKind, text: string): boolean {
	if (kind === 'money') return /\d/.test(text);
	return true;
}

function scanPage(kind: FactKind, page: PageInput): Fact[] {
	const out: Fact[] = [];
	const text = page.text.replace(/[\u00a0\u2007\u202f]/g, ' ');
	for (const m of text.matchAll(FACT_PATTERNS[kind])) {
		const found = trimEnd(collapse(m[0]));
		if (found === '' || !worthKeeping(kind, found)) continue;
		const start = m.index ?? 0;
		// The fact's own characters: no leading space and no trailing punctuation.
		const raw = m[0].trim().replace(/[\s.,;:]+$/, '');
		const from = start + m[0].indexOf(raw);
		out.push({
			kind,
			text: found,
			location: locationOf(page, start),
			page: page.page,
			context: contextAround(text, start, start + m[0].length),
			ambiguous: kind === 'date' && isAmbiguousDate(found),
			start: from,
			end: from + raw.length
		});
	}
	return out;
}

/** Find the chosen kinds of fact in every page. Kinds come back in the fixed order of FACT_KINDS. */
export function extractKeyFacts(pages: PageInput[], kinds: FactKind[] = FACT_KINDS): KeyFactsResult {
	const wanted = FACT_KINDS.filter((k) => kinds.includes(k));
	const perPage = new Map<number, Partial<Record<FactKind, number>>>();
	const results: KindResult[] = wanted.map((kind) => {
		const all = pages.flatMap((p) => scanPage(kind, p));
		for (const f of all) {
			if (f.page === null) continue;
			const split = perPage.get(f.page) ?? {};
			split[kind] = (split[kind] ?? 0) + 1;
			perPage.set(f.page, split);
		}
		return { kind, facts: all.slice(0, MAX_FACTS_PER_KIND), total: all.length };
	});
	return {
		kinds: results,
		pageCount: pages.length,
		pagesWithText: pages.filter((p) => p.text.trim().length >= MIN_READABLE_CHARS).length,
		pageCounts: [...perPage.entries()]
			.sort((a, b) => a[0] - b[0])
			.map(([page, byKind]) => ({ page, count: Object.values(byKind).reduce((s, n) => s + (n ?? 0), 0), byKind }))
	};
}
