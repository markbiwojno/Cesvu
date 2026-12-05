import { describe, it, expect } from 'vitest';
import {
	allowedEdits,
	damerauLevenshtein,
	findSpellingMerges,
	applySpellingMerges
} from './text-spelling.js';
import { tokenize } from './text-clean.js';

/** Invented rows (not real data): auto-shop and pet-care descriptions with
*  deliberate typos. */
const FIXTURE = [
	'Brake repair, tire rotation, oil changes',
	'Engine diagnostics and transmission repair',
	'Tire sales and tire installation',
	'We sell used cars and trucks',
	'We seal and wax painted surfaces',
	'Transmision repair and brake service',
	'Dog grooming, dog walking, pet sitting',
	'Pet grooming and boarding',
	'Grooming and boarding for dogs',
	'Mobile grooming serivce',
	'Brake and tire service',
	'Oil changes, tire rotation, engine tune-up',
	'Instalation of tire pressure sensors',
	'Diagnostics, transmission and engine work',
	'Pet boarding and dog daycare',
	'Transmission flush and fluid change',
	'Transmission rebuilds',
	'Wheel installation and balancing',
	'Wiper installation',
	'Fleet service and repair'
];

function countWords(rows: string[]): Map<string, number> {
	const m = new Map<string, number>();
	for (const r of rows) for (const w of tokenize(r)) m.set(w, (m.get(w) ?? 0) + 1);
	return m;
}

describe('damerauLevenshtein', () => {
	it('is zero for equal strings and counts plain edits', () => {
		expect(damerauLevenshtein('brake', 'brake')).toBe(0);
		expect(damerauLevenshtein('brake', 'brakes')).toBe(1);
		expect(damerauLevenshtein('brake', 'braka')).toBe(1);
		expect(damerauLevenshtein('', 'abc')).toBe(3);
	});

	it('counts a swap of neighbouring letters as ONE edit', () => {
		expect(damerauLevenshtein('diagnostics', 'diagnostcis')).toBe(1);
	});

	it('stops early past the limit', () => {
		expect(damerauLevenshtein('abcdefgh', 'zzzzzzzz', 2)).toBe(3);
		expect(damerauLevenshtein('short', 'muchlongerword', 2)).toBe(3);
	});
});

describe('allowedEdits', () => {
	it('scales with word length', () => {
		expect(allowedEdits(4)).toBe(0);
		expect(allowedEdits(5)).toBe(0);
		expect(allowedEdits(6)).toBe(1);
		expect(allowedEdits(8)).toBe(1);
		expect(allowedEdits(9)).toBe(2);
	});
});

describe('findSpellingMerges', () => {
	const merges = findSpellingMerges(countWords(FIXTURE));
	const byFrom = new Map(merges.map((m) => [m.from, m]));

	it('merges rare typos into the common word', () => {
		expect(byFrom.get('transmision')?.to).toBe('transmission');
		expect(byFrom.get('serivce')?.to).toBe('service');
		expect(byFrom.get('instalation')?.to).toBe('installation');
	});

	it('reports the evidence for each merge', () => {
		const m = byFrom.get('transmision')!;
		expect(m.fromCount).toBe(1);
		expect(m.toCount).toBeGreaterThanOrEqual(3);
		expect(m.distance).toBeLessThanOrEqual(2);
	});

	it('never merges short real words that are one edit apart (sell / seal)', () => {
		expect(byFrom.has('sell')).toBe(false);
		expect(byFrom.has('seal')).toBe(false);
	});

	it('never merges two common words together', () => {
		expect(byFrom.has('grooming')).toBe(false);
		expect(byFrom.has('boarding')).toBe(false);
	});

	it('needs a clearly more common target', () => {
		const counts = new Map([
			['serivce', 2],
			['service', 3]
		]);
		expect(findSpellingMerges(counts)).toEqual([]);
		counts.set('service', 6);
		expect(findSpellingMerges(counts)).toHaveLength(1);
	});

	it('requires the same first letter', () => {
		const counts = new Map([
			['cervice', 1],
			['service', 9]
		]);
		expect(findSpellingMerges(counts)).toEqual([]);
	});

	it('leaves a tie between two equally likely targets alone', () => {
		const counts = new Map([
			['plumbar', 1],
			['plumber', 6],
			['plumbor', 6]
		]);
		expect(findSpellingMerges(counts).find((m) => m.from === 'plumbar')).toBeUndefined();
	});

	it('allows two edits only for long words', () => {
		const counts = new Map([
			['refrigeratar', 1],
			['refrigerator', 5],
			['refrigerat', 1]
		]);
		const found = findSpellingMerges(counts);
		expect(found.find((m) => m.from === 'refrigeratar')?.to).toBe('refrigerator');
	});

	it('is deterministic and ordered by target frequency', () => {
		expect(findSpellingMerges(countWords(FIXTURE))).toEqual(merges);
		for (let i = 1; i < merges.length; i++) {
			expect(merges[i - 1].toCount).toBeGreaterThanOrEqual(merges[i].toCount);
		}
	});
});

describe('applySpellingMerges', () => {
	it('rewrites tokens and leaves others alone', () => {
		const merges = findSpellingMerges(countWords(FIXTURE));
		expect(applySpellingMerges(['transmision', 'repair'], merges)).toEqual(['transmission', 'repair']);
	});

	it('returns the same array when there is nothing to merge', () => {
		const t = ['a', 'b'];
		expect(applySpellingMerges(t, [])).toBe(t);
	});
});