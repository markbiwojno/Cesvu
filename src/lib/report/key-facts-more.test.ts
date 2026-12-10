/** Key Facts: where each fact is reported (page, sentence, paragraph), plus the limits and options. */

import { describe, it, expect } from 'vitest';
import { extractKeyFacts, MAX_FACTS_PER_KIND, MIN_READABLE_CHARS, type PageInput } from './key-facts.js';

const one = (text: string): PageInput[] => [{ page: 1, text }];

describe('where and how each fact is reported', () => {
	it('gives the page and the sentence around the fact', () => {
		const pages: PageInput[] = [
			{ page: 1, text: 'Nothing here.' },
			{ page: 2, text: 'First sentence. The fee is $1,250.50 per month, payable in advance. Last one.' }
		];
		const r = extractKeyFacts(pages, ['money']).kinds[0];
		expect(r.facts).toHaveLength(1);
		expect(r.facts[0].location).toBe('Page 2');
		expect(r.facts[0].page).toBe(2);
		expect(r.facts[0].context).toBe('The fee is $1,250.50 per month, payable in advance.');
	});

	it('does not cut a sentence at the point in $1,250.50 or 2.5%', () => {
		const r = extractKeyFacts(one('The fee is $1,250.50 plus 2.5% tax.'), ['money', 'percent']);
		expect(r.kinds[0].facts[0].context).toBe('The fee is $1,250.50 plus 2.5% tax.');
		expect(r.kinds[1].facts[0].context).toBe('The fee is $1,250.50 plus 2.5% tax.');
	});

	it('numbers paragraphs for a document without pages', () => {
		const text = 'Intro paragraph.\nSecond one.\nThe notice period is 30 days here.';
		const [f] = extractKeyFacts([{ page: null, text }], ['duration']).kinds[0].facts;
		expect(f.location).toBe('Paragraph 3');
		expect(f.page).toBeNull();
	});

	it('does not make a fact from text on two pages', () => {
		// "March 14, " ends page 1 and "2023" starts page 2: no date is made from the two halves.
		const pages: PageInput[] = [{ page: 1, text: 'Signed on March 14, ' }, { page: 2, text: '2023 by the parties.' }];
		expect(extractKeyFacts(pages, ['date']).kinds[0].total).toBe(0);
	});

	it('reads non-breaking spaces as spaces', () => {
		const dates = extractKeyFacts(one('Dated March\u00a014,\u00a02023.'), ['date']).kinds[0].facts;
		expect(dates.map((f) => f.text)).toEqual(['March 14, 2023']);
		const pct = extractKeyFacts(one('Rate of 5\u00a0%.'), ['percent']).kinds[0].facts;
		expect(pct.map((f) => f.text)).toEqual(['5 %']);
	});
});

describe('limits and options', () => {
	it('lists only the kinds asked for, in a fixed order', () => {
		const r = extractKeyFacts(one('Pay $5 within 30 days at 5%.'), ['duration', 'money']);
		expect(r.kinds.map((k) => k.kind)).toEqual(['money', 'duration']);
	});

	it('caps the facts listed per kind but reports the total', () => {
		const text = Array.from({ length: MAX_FACTS_PER_KIND + 25 }, () => 'Pay $5 now.').join(' ');
		const k = extractKeyFacts(one(text), ['money']).kinds[0];
		expect(k.facts).toHaveLength(MAX_FACTS_PER_KIND);
		expect(k.total).toBe(MAX_FACTS_PER_KIND + 25);
	});

	it('counts pages with readable text', () => {
		const r = extractKeyFacts([{ page: 1, text: 'x'.repeat(MIN_READABLE_CHARS) }, { page: 2, text: '  ' }, { page: 3, text: 'ok' }]);
		expect(r.pageCount).toBe(3);
		expect(r.pagesWithText).toBe(1);
	});

	it('returns nothing for an empty document, and gives the same result every time', () => {
		expect(extractKeyFacts([]).kinds.every((k) => k.total === 0)).toBe(true);
		const text = 'Dated 03/04/2026. Pay $1,250.50 within thirty (30) days at 5%.';
		expect(extractKeyFacts(one(text))).toEqual(extractKeyFacts(one(text)));
	});
});
