/**
 * Playbook Search: the matcher. Covers the typo examples the feature was designed around,
 * exact matches, and the guards against false matches. Word forms, missing words, synonyms
 * and limits are in playbook-search-more.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { searchPlaybook, parsePhraseList, wordsOf, MAX_PHRASES } from './playbook-search.js';
import { CONTRACT, doc, find } from './playbook-test-helpers.js';

describe('parsePhraseList', () => {
	it('reads one phrase per line, ignoring blanks and # comments', () => {
		const list = parsePhraseList('# my checklist\n\nGoverning law\n  force majeure  \n#another\n');
		expect(list.map((p) => p.label)).toEqual(['Governing law', 'force majeure']);
		expect(list[0].alternatives).toEqual([['governing', 'law']]);
	});

	it('reads | as synonyms on one line', () => {
		const [p] = parsePhraseList('force majeure | act of god | events beyond control');
		expect(p.alternatives).toEqual([['force', 'majeure'], ['act', 'of', 'god'], ['events', 'beyond', 'control']]);
		expect(p.label).toBe('force majeure | act of god | events beyond control');
	});

	it('drops lines with no letters or digits, and repeated lines', () => {
		expect(parsePhraseList('---\n***\nIndemnity\nindemnity\nINDEMNITY').map((p) => p.label)).toEqual(['Indemnity']);
	});

	it('handles Windows line endings', () => {
		expect(parsePhraseList('one\r\ntwo\r\n').map((p) => p.label)).toEqual(['one', 'two']);
	});

	it('caps the number of phrases', () => {
		const many = Array.from({ length: MAX_PHRASES + 50 }, (_, i) => 'phrase' + i).join('\n');
		expect(parsePhraseList(many)).toHaveLength(MAX_PHRASES);
	});

	it('splits words on hyphens and punctuation', () => {
		expect(wordsOf("Force-Majeure, don't")).toEqual(['force', 'majeure', 'dont']);
	});
});

describe('the three typo examples from the design', () => {
	it('finds "Governming law" at Balanced, as a close match', () => {
		const r = find(CONTRACT, 'Governming law');
		expect(r.status).toBe('present');
		expect(r.hits[0].strength).toBe('close');
		expect(r.hits[0].matched.toLowerCase()).toContain('governing law');
		expect(r.hits[0].location).toBe('Page 1');
	});

	it('finds "Indeminifiaction" at Balanced', () => {
		expect(find(doc('The parties agree to indemnification of losses.'), 'Indeminifiaction').status).toBe('present');
	});

	it('finds "Force Majure" at Balanced', () => {
		const r = find(CONTRACT, 'Force Majure');
		expect(r.status).toBe('present');
		expect(r.hits[0].location).toBe('Page 2');
	});

	it('does not find any of them at Strict', () => {
		expect(find(CONTRACT, 'Governming law', 'strict').status).toBe('absent');
		expect(find(CONTRACT, 'Force Majure', 'strict').status).toBe('absent');
	});
});

describe('exact matches', () => {
	it('is case-insensitive and reports exact', () => {
		const r = find(CONTRACT, 'FORCE MAJEURE');
		expect(r.hits[0].strength).toBe('exact');
		expect(r.hits[0].matched).toBe('Force Majeure');
	});

	it('works at every setting', () => {
		for (const level of ['strict', 'balanced', 'maximum'] as const) {
			expect(find(CONTRACT, 'force majeure', level).status, level).toBe('present');
		}
	});

	it('reports a phrase that is not in the document as absent', () => {
		const r = find(CONTRACT, 'limitation of liability');
		expect(r.status).toBe('absent');
		expect(r.hits).toEqual([]);
		expect(r.totalHits).toBe(0);
	});
});

describe('guards against false matches', () => {
	it('never fuzzes short words: "term" is not "tern" or "terms"', () => {
		const pages = doc('The tern is a seabird. These are the terms of sale.');
		expect(find(pages, 'term').status).toBe('absent');
		expect(find(pages, 'term', 'maximum').status).toBe('absent');
	});

	it('never fuzzes a word with a digit', () => {
		expect(find(doc('Section 12.4 applies.'), 'section 12.5').status).toBe('absent');
	});

	it('does not match "line" for "lien"', () => {
		expect(find(doc('Stay in line with the plan.'), 'lien', 'maximum').status).toBe('absent');
	});

	it('does not let words from distant parts of the document combine', () => {
		const far = 'governing ' + 'filler '.repeat(60) + 'law';
		expect(find(doc(far), 'governing law').status).toBe('absent');
		expect(find(doc(far), 'governing law', 'maximum').status).toBe('absent');
	});

	it('does not match a different word that is merely similar (Balanced)', () => {
		expect(find(doc('The lessee shall pay rent.'), 'lessor').status).toBe('absent');
	});

	it('gives the same result every time', () => {
		const lists = [parsePhraseList('Governming law\nforce majeure'), parsePhraseList('automatically renews')] as const;
		const a = searchPlaybook(CONTRACT, lists[0], lists[1], 'maximum');
		const b = searchPlaybook(CONTRACT, lists[0], lists[1], 'maximum');
		expect(b).toEqual(a);
	});
});
