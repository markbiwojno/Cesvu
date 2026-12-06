import { describe, it, expect } from 'vitest';
import { analyzeTextColumn } from './text-analysis.js';

/** Invented rows (not real data): bakery and catering descriptions with a
*  few deliberate quirks. */
const ROWS: Array<string | null> = [
	'Bread, pastries, cakes',
	'Custom wedding cakes and cupcakes',
	'Bread and pastries baked fresh daily',
	'Catering for weddings, corporate lunches, parties',
	'Bread   Pastries  Cookies',
	'Wedding cakes, cupcakes - cookies',
	'Catering and event planning',
	'Fresh bread, sourdough, bagels',
	'Pastries & croissants',
	'',
	null,
	'CAKES',
	'Birthday cakes, cupcakes, cookies',
	'Corporate catering, lunch boxes, party platters',
	'Sourdough bread and bagels',
	'Cookies, brownies, bars',
	'Gluten free bread and pastries',
	'Wedding cakes',
	'Cupcakes and cookies for parties',
	'Bakery serivce for events',
	'Bread, rolls, bagels',
	'Pastries, cakes, cookies, bread, bagels',
	'N/A',
	'Bread (sourdough',
	'Catering and bread delivery',
	'Our bakery has been family owned and operated for three generations and we bake everything from scratch every morning using local flour, butter and eggs from nearby farms, which we deliver in the early hours.',
	'Pastries and bread',
	'Cakes and cupcakes',
	'Fresh cookies',
	'Bread and rolls'
];

describe('analyzeTextColumn - overview', () => {
	const a = analyzeTextColumn(ROWS);

	it('counts filled and blank cells', () => {
		expect(a.blank).toBe(2);
		expect(a.filled).toBe(ROWS.length - 2);
		expect(a.truncated).toBe(false);
	});

	it('reports word-count statistics', () => {
		expect(a.words.min).toBe(1);
		expect(a.words.max).toBe(35);
		expect(a.words.median).toBeGreaterThanOrEqual(2);
		expect(a.words.p90).toBeLessThanOrEqual(a.words.max);
	});

	it('has a histogram that adds up to the filled rows', () => {
		expect(a.histogram.reduce((n, b) => n + b.count, 0)).toBe(a.filled);
		expect(a.histogram[a.histogram.length - 1].label).toBe('26+');
	});

	it('stops at the row cap and says so', () => {
		const capped = analyzeTextColumn(ROWS, { maxRows: 5 });
		expect(capped.filled).toBe(5);
		expect(capped.truncated).toBe(true);
	});

	it('analyses every row when no cap is given', () => {
		const big = analyzeTextColumn(Array.from({ length: 25000 }, (_, i) => 'Item ' + (i % 40) + ' repair'));
		expect(big.filled).toBe(25000);
		expect(big.truncated).toBe(false);
	}, 30000);

	it('handles an empty column', () => {
		const e = analyzeTextColumn([]);
		expect(e.filled).toBe(0);
		expect(e.terms).toEqual([]);
		expect(e.unusual).toEqual([]);
		expect(e.words).toEqual({ min: 0, median: 0, p90: 0, max: 0 });
	});
});

describe('analyzeTextColumn - terms, phrases, offerings', () => {
	const a = analyzeTextColumn(ROWS);
	const term = (t: string) => a.terms.find((x) => x.term === t);

	it('ranks terms by the number of rows containing them', () => {
		expect(a.terms[0].term).toBe('bread');
		for (let i = 1; i < a.terms.length; i++) {
			expect(a.terms[i - 1].rows).toBeGreaterThanOrEqual(a.terms[i].rows);
		}
	});

	it('counts each row once per term, and merges word forms', () => {
		const cakes = a.terms.filter((x) => x.term === 'cake' || x.term === 'cakes');
		expect(cakes).toHaveLength(1);
		expect(cakes[0].rows).toBeGreaterThanOrEqual(8);
	});

	it('leaves out stop words and one- or two-letter words', () => {
		expect(term('and')).toBeUndefined();
		expect(term('for')).toBeUndefined();
	});

	it('marks terms in many rows as common across the column', () => {
		expect(term('bread')?.common).toBe(true);
		expect(term('brownies')?.common).toBe(false);
	});

	it('supports words to ignore, including other word forms', () => {
		const b = analyzeTextColumn(ROWS, { ignoreWords: ['Bread'] });
		expect(b.terms.find((x) => x.term === 'bread')).toBeUndefined();
	});

	it('finds repeated phrases', () => {
		const phrases = a.phrases.map((p) => p.term);
		expect(phrases).toContain('wedding cakes');
		expect(a.phrases.every((p) => p.rows >= 2)).toBe(true);
	});

	it('ranks offerings after splitting each cell', () => {
		const top = a.offerings.slice(0, 3).map((o) => o.offering.toLowerCase());
		expect(top).toContain('bread');
		expect(a.offerings.find((o) => o.offering === 'Bagels')?.rows).toBeGreaterThanOrEqual(3);
		expect(a.offerings[0].offering[0]).toBe(a.offerings[0].offering[0].toUpperCase());
	});
});

describe('analyzeTextColumn - spelling merges', () => {
	it('merges a rare typo and names its rows', () => {
		const text = [
			'Plumbing repair',
			'Plumbing service',
			'Plumbing installation',
			'Drain cleaning',
			'Pluming repair',
			'Emergency plumbing'
		];
		const a = analyzeTextColumn(text, { rowNumbers: [10, 11, 12, 13, 14, 15] });
		expect(a.merges).toHaveLength(1);
		expect(a.merges[0]).toMatchObject({ from: 'pluming', to: 'plumbing', rows: [14] });
		expect(a.terms.find((t) => t.term === 'plumbing')?.rows).toBe(5);
	});

	it('can be switched off', () => {
		const text = ['Plumbing a', 'Plumbing b', 'Plumbing c', 'Pluming d'];
		const a = analyzeTextColumn(text, { spellingMerge: false });
		expect(a.merges).toEqual([]);
		expect(a.terms.find((t) => t.term === 'pluming')).toBeDefined();
	});
});

describe('analyzeTextColumn - unusual entries', () => {
	const a = analyzeTextColumn(ROWS);
	const at = (row: number) => a.unusual.find((u) => u.row === row);
	const codes = (row: number) => at(row)?.reasons.map((r) => r.code) ?? [];

	it('flags the very long description', () => {
		expect(codes(26)).toContain('long');
	});

	it('flags placeholder text', () => {
		expect(codes(23)).toContain('placeholder');
	});

	it('flags a lone capitalised word and an unclosed bracket', () => {
		expect(codes(12)).toContain('caps');
		expect(codes(24)).toContain('brackets');
	});

	it('flags an unusually short entry when the column is mostly longer', () => {
		const longer = ['Residential roof repair and replacement', 'Commercial flat roof installation and repair', 'Gutter and downspout cleaning and repair', 'Roof', 'Skylight installation and repair services'];
		const b = analyzeTextColumn(longer);
		expect(b.unusual.find((u) => u.row === 4)?.reasons.map((r) => r.code)).toContain('short');
	});

	it('flags broken characters and edge spaces', () => {
		const b = analyzeTextColumn(['Joe\uFFFDs repairs', '  padded text  ', 'Fine entry here']);
		expect(b.unusual.find((u) => u.row === 1)?.reasons.map((r) => r.code)).toContain('broken');
		expect(b.unusual.find((u) => u.row === 2)?.reasons.map((r) => r.code)).toContain('spaces');
		expect(b.unusual.find((u) => u.row === 3)).toBeUndefined();
	});

	it('does not flag all-capitals when most of the column is capitals', () => {
		const b = analyzeTextColumn(['ROOFING WORK', 'PAINTING WORK', 'FLOORING WORK', 'Tile work']);
		expect(b.unusual.find((u) => u.row === 1)).toBeUndefined();
	});

	it('flags wording unlike the rest only in larger columns', () => {
		const many: string[] = Array.from({ length: 24 }, (_, i) => (i % 2 ? 'Painting and drywall repair' : 'Painting and carpentry work'));
		many.push('Alarm monitoring and surveillance cameras');
		const b = analyzeTextColumn(many);
		expect(b.unusual.find((u) => u.row === 25)?.reasons.map((r) => r.code)).toContain('unlike');
		const small = analyzeTextColumn(many.slice(0, 5).concat('Alarm monitoring and surveillance cameras'));
		expect(small.unusual).toEqual([]);
	});

	it('uses the given row numbers and is sorted by row', () => {
		const b = analyzeTextColumn(['N/A', 'fine entry here', 'TBD'], { rowNumbers: [40, 41, 7] });
		expect(b.unusual.map((u) => u.row)).toEqual([7, 40]);
	});
});