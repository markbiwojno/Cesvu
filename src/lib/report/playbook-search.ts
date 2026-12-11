/**
 * src/lib/report/playbook-search.ts - the matcher behind the "Playbook Search" report.
 *
 * Searches a document for two lists of phrases (see playbook-phrases.ts) and says, for each
 * phrase, whether it was found, where, and how sure the match is. Pure: no DOM, no model, so the
 * same text and lists always give the same result.
 *
 * A phrase is "present" only on an exact or close hit. A weaker "possible" hit (one word missing,
 * Maximum setting only) is reported as such and NEVER clears an expected phrase.
 */

import {
	DEFAULT_FUZZINESS,
	MAX_HITS_PER_PHRASE,
	MIN_READABLE_CHARS,
	type Fuzziness,
	type Hit,
	type PageInput,
	type PhraseResult,
	type PhraseSpec,
	type PlaybookSearchResult
} from './playbook-phrases.js';
import { RULES, WordMatcher, indexDocument, type DocIndex, type Rules } from './playbook-index.js';
import { dedupeSpans, findAlternative, type Span } from './playbook-find.js';
import { collapse, contextAround, locationOf } from './text-context.js';

export * from './playbook-phrases.js';

function makeHit(doc: DocIndex, span: Span, spec: PhraseSpec): Hit {
	const first = doc.tokens[span.first];
	const last = doc.tokens[span.last];
	const page = doc.pages[first.page];
	const samePage = last.page === first.page;
	const matched = samePage
		? collapse(page.text.slice(first.start, last.end))
		: collapse(page.text.slice(first.start, first.end)) + ' ... ' + collapse(doc.pages[last.page].text.slice(last.start, last.end));
	return {
		strength: span.strength,
		location: locationOf(page, first.start),
		page: page.page,
		matched,
		context: samePage ? contextAround(page.text, first.start, last.end) : contextAround(page.text, first.start, first.end),
		alternative: spec.alternatives.length > 1 ? spec.alternatives[span.alt].join(' ') : ''
	};
}

function runPhrase(doc: DocIndex, spec: PhraseSpec, rules: Rules, strict: boolean, matcher: WordMatcher): PhraseResult {
	const spans = dedupeSpans(spec.alternatives.flatMap((words, alt) => findAlternative(doc, words, alt, rules, strict, matcher)));
	const strong = spans.filter((s) => s.strength !== 'possible');
	const shown = strong.length > 0 ? strong : spans;
	return {
		label: spec.label,
		status: strong.length > 0 ? 'present' : spans.length > 0 ? 'possible' : 'absent',
		hits: shown.slice(0, MAX_HITS_PER_PHRASE).map((s) => makeHit(doc, s, spec)),
		totalHits: shown.length,
		hitPages: shown.map((s) => doc.pages[doc.tokens[s.first].page].page).filter((p): p is number => p !== null)
	};
}

export function searchPlaybook(
	pages: PageInput[],
	notPresent: PhraseSpec[],
	present: PhraseSpec[],
	fuzziness: Fuzziness = DEFAULT_FUZZINESS
): PlaybookSearchResult {
	const doc = indexDocument(pages);
	const rules = RULES[fuzziness];
	const matcher = new WordMatcher(doc, rules);
	const strict = fuzziness === 'strict';
	const run = (specs: PhraseSpec[]) => specs.map((spec) => runPhrase(doc, spec, rules, strict, matcher));
	return {
		notPresent: run(notPresent),
		present: run(present),
		pageCount: pages.length,
		pagesWithText: pages.filter((p) => p.text.trim().length >= MIN_READABLE_CHARS).length,
		fuzziness
	};
}
