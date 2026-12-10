/**
 * Playbook Search: word forms, order and spacing, the "possible" (one word missing) rule,
 * synonyms, "Alert if Present", and the limits.
 */

import { describe, it, expect } from 'vitest';
import { searchPlaybook, parsePhraseList, MAX_HITS_PER_PHRASE, MIN_READABLE_CHARS } from './playbook-search.js';
import { CONTRACT, doc, find, flag } from './playbook-test-helpers.js';

describe('word forms, order and spacing', () => {
	it('matches word forms at Balanced but not at Strict', () => {
		const pages = doc('Either party may terminate this agreement. The agreement was terminated.');
		expect(find(pages, 'terminates').status).toBe('present');
		expect(find(pages, 'terminates', 'strict').status).toBe('absent');
	});

	it('matches words in another order close together', () => {
		const r = find(doc('The law governing this agreement is Delaware law.'), 'governing law');
		expect(r.status).toBe('present');
		expect(r.hits[0].strength).toBe('close');
	});

	it('matches hyphenated and run-together spelling as close', () => {
		expect(find(doc('A force-majeure event.'), 'force majeure').status).toBe('present');
		const run = find(doc('A forcemajeure event.'), 'force majeure');
		expect(run.status).toBe('present');
		expect(run.hits[0].strength).toBe('close');
	});

	it('matches a single-word phrase that the document writes as two words', () => {
		expect(find(doc('The non disclosure terms apply.'), 'nondisclosure').status).toBe('present');
	});
});

describe('a missing word is only ever "possible"', () => {
	const PAGES = doc('Neither party may assign this agreement without written consent.');
	const PHRASE = 'assign agreement without prior written consent';

	it('is not found at Balanced', () => {
		expect(find(PAGES, PHRASE).status).toBe('absent');
	});

	it('is possible at Maximum, with the hit marked as possible', () => {
		const r = find(PAGES, PHRASE, 'maximum');
		expect(r.status).toBe('possible');
		expect(r.hits[0].strength).toBe('possible');
	});

	it('never clears an "Alert if Not Present" phrase: the status is not present', () => {
		const r = searchPlaybook(PAGES, parsePhraseList(PHRASE), [], 'maximum');
		expect(r.notPresent[0].status).not.toBe('present');
	});

	it('is not offered for a phrase of only two words', () => {
		expect(find(doc('The agreement was signed.'), 'agreement signed zebra', 'maximum').status).toBe('possible');
		expect(find(doc('The agreement was signed.'), 'agreement zebra', 'maximum').status).toBe('absent');
	});

	it('lists only the stronger hits when both kinds exist', () => {
		const pages = doc('assign agreement without prior written consent. Elsewhere assign agreement without written consent.');
		const r = find(pages, PHRASE, 'maximum');
		expect(r.status).toBe('present');
		expect(r.hits.every((h) => h.strength !== 'possible')).toBe(true);
	});
});

describe('synonyms', () => {
	it('matches any alternative and says which one', () => {
		const r = find(doc('Neither party is liable for an Act of God.'), 'force majeure | act of god | events beyond control');
		expect(r.status).toBe('present');
		expect(r.hits[0].alternative).toBe('act of god');
	});

	it('leaves the alternative blank when the line has only one', () => {
		expect(find(CONTRACT, 'force majeure').hits[0].alternative).toBe('');
	});
});

describe('"Alert if Present"', () => {
	it('lists each occurrence with its page and sentence', () => {
		const r = flag(CONTRACT, 'automatically renews');
		expect(r.status).toBe('present');
		expect(r.hits[0].location).toBe('Page 2');
		expect(r.hits[0].context).toContain('automatically renews each year');
	});

	it('reports a flag with no hits as absent', () => {
		expect(flag(CONTRACT, 'unlimited liability').status).toBe('absent');
	});

	it('allows one phrase in both lists, each judged on its own', () => {
		const r = searchPlaybook(CONTRACT, parsePhraseList('force majeure'), parsePhraseList('force majeure'));
		expect(r.notPresent[0].status).toBe('present');
		expect(r.present[0].status).toBe('present');
	});
});

describe('hits and limits', () => {
	it('caps the hits listed per phrase but reports the total', () => {
		const pages = doc(Array.from({ length: MAX_HITS_PER_PHRASE + 10 }, () => 'The sole discretion of the party.').join(' '));
		const r = flag(pages, 'sole discretion');
		expect(r.hits).toHaveLength(MAX_HITS_PER_PHRASE);
		expect(r.totalHits).toBe(MAX_HITS_PER_PHRASE + 10);
	});

	it('merges overlapping matches into one hit', () => {
		expect(find(doc('force majeure'), 'force majeure').totalHits).toBe(1);
	});

	it('shows a paragraph number for a document without pages', () => {
		const text = 'First paragraph about rent.\nSecond paragraph.\nThird paragraph mentions governing law here.';
		const r = find([{ page: null, text }], 'governing law');
		expect(r.hits[0].location).toBe('Paragraph 3');
		expect(r.hits[0].page).toBeNull();
	});

	it('finds a phrase that runs across a page break as one hit', () => {
		const r = find(doc('Payment is due within thirty days under the indemnification', 'clause of this agreement.'), 'indemnification clause');
		expect(r.status).toBe('present');
		expect(r.hits[0].matched).toContain('...');
	});

	it('counts pages with readable text', () => {
		const r = searchPlaybook([{ page: 1, text: 'x'.repeat(MIN_READABLE_CHARS) }, { page: 2, text: '   ' }, { page: 3, text: 'ok' }], [], []);
		expect(r.pageCount).toBe(3);
		expect(r.pagesWithText).toBe(1);
	});

	it('returns nothing for an empty document or empty lists', () => {
		expect(searchPlaybook([], parsePhraseList('anything'), []).notPresent[0].status).toBe('absent');
		const r = searchPlaybook(CONTRACT, [], []);
		expect(r.notPresent).toEqual([]);
		expect(r.present).toEqual([]);
	});
});
