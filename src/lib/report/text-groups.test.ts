import { describe, it, expect } from 'vitest';
import {
	findNearDuplicates,
	buildServiceGroups,
	summarizeBreadth,
	type GroupRow,
	type GroupTerm
} from './text-groups.js';
import { analyzeTextColumn } from './text-analysis.js';

const row = (n: number, text: string, ...stems: string[]): GroupRow => ({
	row: n,
	text,
	stems: new Set(stems)
});

describe('findNearDuplicates', () => {
	it('links rows with the same text apart from case and spacing', () => {
		const out = findNearDuplicates([
			row(1, 'Dog  walking', 'dog', 'walk'),
			row(2, 'dog walking', 'dog', 'walk'),
			row(3, 'Cat sitting', 'cat', 'sit')
		]);
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ rows: [1, 2], size: 2, exact: true, similarity: 1 });
	});

	it('links rows whose wording overlaps enough, and reports the lowest similarity', () => {
		const out = findNearDuplicates([
			row(1, 'Window and door installation', 'window', 'door', 'install'),
			row(2, 'Door and window installation', 'window', 'door', 'install'),
			row(3, 'Replacement window door installation', 'replacement', 'window', 'door', 'install'),
			row(4, 'Roof repair', 'roof', 'repair')
		]);
		expect(out).toHaveLength(1);
		expect(out[0].rows).toEqual([1, 2, 3]);
		expect(out[0].exact).toBe(false);
		expect(out[0].similarity).toBeCloseTo(0.75, 5);
	});

	it('does not link rows that only share one common term', () => {
		const out = findNearDuplicates([
			row(1, 'Home painting', 'home', 'paint'),
			row(2, 'Home heating', 'home', 'heat'),
			row(3, 'Home security', 'home', 'secur')
		]);
		expect(out).toEqual([]);
	});

	it('does not compare one-term rows by wording, but still matches identical text', () => {
		expect(findNearDuplicates([row(1, 'Roofing', 'roof'), row(2, 'Roofs', 'roof')])).toEqual([]);
		expect(findNearDuplicates([row(1, 'Roofing', 'roof'), row(2, 'roofing ', 'roof')])).toHaveLength(1);
	});

	it('chains links into one cluster and sorts big clusters first', () => {
		const out = findNearDuplicates([
			row(1, 'a', 'x1', 'x2', 'x3', 'x4'),
			row(2, 'b', 'x1', 'x2', 'x3', 'x4', 'x5'),
			row(3, 'c', 'x2', 'x3', 'x4', 'x5'),
			row(4, 'same', 'p', 'q'),
			row(5, 'same', 'p', 'q')
		]);
		expect(out.map((c) => c.size)).toEqual([3, 2]);
		expect(out[0].rows).toEqual([1, 2, 3]);
	});

	it('shows at most six examples but lists every row', () => {
		const many = Array.from({ length: 9 }, (_, i) => row(i + 1, 'same text', 'same', 'text'));
		const out = findNearDuplicates(many);
		expect(out[0].rows).toHaveLength(9);
		expect(out[0].items).toHaveLength(6);
	});

	it('matches a brute-force comparison on a larger set', () => {
		const vocab = Array.from({ length: 40 }, (_, i) => `w${i}`);
		let seed = 7;
		const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
		const rows = Array.from({ length: 120 }, (_, i) => {
			const k = 3 + Math.floor(rnd() * 4);
			const picked = new Set<string>();
			while (picked.size < k) picked.add(vocab[Math.floor(rnd() * vocab.length)]);
			return row(i + 1, `row ${i}`, ...picked);
		});
		const fast = findNearDuplicates(rows);
		// brute force
		const parent = rows.map((_, i) => i);
		const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
		for (let i = 0; i < rows.length; i++) {
			for (let j = i + 1; j < rows.length; j++) {
				const a = rows[i].stems;
				const b = rows[j].stems;
				const inter = [...a].filter((x) => b.has(x)).length;
				if (inter / (a.size + b.size - inter) >= 0.75) parent[find(j)] = find(i);
			}
		}
		const sizes = new Map<number, number>();
		rows.forEach((_, i) => sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1));
		const expected = [...sizes.values()].filter((s) => s > 1).sort((a, b) => b - a);
		expect(fast.map((c) => c.size)).toEqual(expected);
	});
});

describe('buildServiceGroups', () => {
	const mk = (stem: string, common = false): GroupTerm => ({ stem, term: stem, common });
	const rows: GroupRow[] = [
		row(1, 'water damage restoration', 'water', 'damage', 'restor'),
		row(2, 'Water damage and mold restoration', 'water', 'damage', 'mold', 'restor'),
		row(3, 'water damage cleanup', 'water', 'damage', 'cleanup'),
		row(4, 'mold restoration', 'mold', 'restor'),
		row(5, 'tire rotation', 'tire', 'rotat'),
		row(6, 'tire rotation and balancing', 'tire', 'rotat', 'balanc'),
		row(7, 'tire rotation service', 'tire', 'rotat', 'servic'),
		row(8, 'services', 'servic')
	];
	const terms = ['water', 'damage', 'restor', 'mold', 'tire', 'rotat', 'cleanup', 'balanc'].map((s) => mk(s)).concat(mk('servic', true));

	it('groups terms that appear in the same rows and keeps unrelated terms apart', () => {
		const g = buildServiceGroups(rows, terms);
		const find = (t: string) => g.find((x) => x.terms.includes(t));
		expect(find('water')).toBe(find('damage'));
		expect(find('tire')).toBe(find('rotat'));
		expect(find('water')).not.toBe(find('tire'));
	});

	it('counts rows that contain any of the group terms and gives examples', () => {
		const g = buildServiceGroups(rows, terms);
		const water = g.find((x) => x.terms.includes('water'))!;
		expect(water.rows).toBe(4);
		expect(water.share).toBeCloseTo(0.5, 5);
		expect(water.examples).toHaveLength(3);
		expect(water.examples[0].row).toBe(1);
	});

	it('never groups a common (filler) term, and drops single-term groups', () => {
		const g = buildServiceGroups(rows, terms);
		expect(g.some((x) => x.terms.includes('servic'))).toBe(false);
		expect(g.every((x) => x.terms.length >= 2)).toBe(true);
	});

	it('ignores terms in fewer than three rows', () => {
		const g = buildServiceGroups(rows, terms);
		expect(g.some((x) => x.terms.includes('cleanup'))).toBe(false);
	});

	it('respects the group cap and gives the same answer twice', () => {
		expect(buildServiceGroups(rows, terms, { maxGroups: 1 })).toHaveLength(1);
		expect(buildServiceGroups(rows, terms)).toEqual(buildServiceGroups(rows, terms));
	});

	it('returns nothing for an empty column', () => {
		expect(buildServiceGroups([], [])).toEqual([]);
	});
});

describe('summarizeBreadth', () => {
	const mk = (n: number, offerings: number) => ({ row: n, text: `r${n}`, offerings });

	it('splits rows into focused, middle and broad', () => {
		const s = summarizeBreadth([mk(1, 1), mk(2, 2), mk(3, 3), mk(4, 5), mk(5, 6), mk(6, 9)]);
		expect(s).toMatchObject({ focused: 2, middle: 2, broad: 2, max: 9 });
		expect(s.median).toBe(4);
	});

	it('lists the widest rows first and only broad ones', () => {
		const s = summarizeBreadth([mk(1, 7), mk(2, 12), mk(3, 3), mk(4, 12)]);
		expect(s.widest.map((r) => r.row)).toEqual([2, 4, 1]);
	});

	it('skips rows with no offerings', () => {
		const s = summarizeBreadth([mk(1, 0), mk(2, 3)]);
		expect(s.focused + s.middle + s.broad).toBe(1);
	});

	it('handles no rows', () => {
		expect(summarizeBreadth([])).toEqual({ focused: 0, middle: 0, broad: 0, median: 0, max: 0, widest: [] });
	});
});

describe('analyzeTextColumn - row-level structure', () => {
	const rows = [
		'Bread, pastries, cakes',
		'Custom wedding cakes and cupcakes',
		'Bread and pastries baked fresh daily',
		'Catering for weddings, corporate lunches, parties',
		'Pastries, bread, cakes',
		'Wedding cakes, cupcakes, custom cakes',
		'Catering and event planning',
		'Fresh bread, sourdough, bagels',
		'Bread, pastries, cakes',
		'Bread, sourdough, bagels, rolls, cookies, brownies, bars, muffins',
		'Sourdough bread and bagels',
		'Wedding cakes and cupcakes'
	];
	const a = analyzeTextColumn(rows);

	it('finds the repeated descriptions', () => {
		const dup = a.duplicates.find((d) => d.rows.includes(1) && d.rows.includes(9));
		expect(dup).toBeDefined();
		expect(dup!.exact).toBe(false);
		expect(dup!.rows).toContain(5);
	});

	it('counts row breadth from the offerings in each row', () => {
		expect(a.breadth.broad).toBe(1);
		expect(a.breadth.widest[0].row).toBe(10);
		expect(a.breadth.focused + a.breadth.middle + a.breadth.broad).toBe(a.filled);
	});

	it('builds groups from terms that appear together, in a larger column', () => {
		const water = ['Water damage restoration', 'Water damage cleanup and mold removal', 'Mold remediation and water damage repair', 'Flood restoration, water extraction', 'Water damage restoration and drying', 'Storm damage restoration'];
		const tire = ['Tire rotation and balancing', 'Tire rotation, wheel alignment', 'Tire sales and rotation', 'Tire balancing, tire repair', 'Tire rotation service', 'Wheel balancing and tire installation'];
		const filler = 'alpaca beekeeping candles drones espresso falconry glassblowing hammocks insulation jewellery kayaks lanterns marbles nurseries origami pottery quilting rugs saddles taxidermy umbrellas violins weaving xylophones yachts zippers anchors buttons cymbals dominoes'.split(' ').map((w, i, all) => w + ' ' + all[(i + 7) % all.length]);
		const col = [...water, ...tire, ...filler];
		const g = analyzeTextColumn(col).groups;
		const waterGroup = g.find((x) => x.terms.includes('water'));
		expect(waterGroup).toBeDefined();
		expect(waterGroup!.terms).toContain('damage');
		const tireGroup = g.find((x) => x.terms.includes('tire'));
		expect(tireGroup).toBeDefined();
		expect(tireGroup).not.toBe(waterGroup);
		expect(g.every((x) => x.rows >= 2 && x.terms.length >= 2)).toBe(true);
	});

	it('is deterministic', () => {
		expect(analyzeTextColumn(rows)).toEqual(a);
	});

	it('returns empty structure for an empty column', () => {
		const e = analyzeTextColumn([]);
		expect(e.duplicates).toEqual([]);
		expect(e.groups).toEqual([]);
		expect(e.breadth.focused).toBe(0);
	});
});