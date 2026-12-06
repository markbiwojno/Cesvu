import { describe, it, expect } from 'vitest';
import { layoutWordCloud, sizeFor, MIN_CLOUD_WORDS, type CloudWordInput } from './word-cloud.js';

/** Stand-in for a font: every character is 0.55 of the font size wide. */
const measure = (text: string, size: number) => text.length * size * 0.55;

const words = (n: number): CloudWordInput[] =>
	Array.from({ length: n }, (_, i) => ({ text: 'word' + String.fromCharCode(97 + (i % 26)) + i, weight: n - i, color: '#000000' }));

const BOX = { width: 480, height: 220 };

describe('sizeFor', () => {
	it('maps the smallest weight to the minimum and the largest to the maximum', () => {
		expect(sizeFor(1, 1, 100, 8, 30)).toBeCloseTo(8, 5);
		expect(sizeFor(100, 1, 100, 8, 30)).toBeCloseTo(30, 5);
	});

	it('grows with weight but not linearly', () => {
		const mid = sizeFor(50, 1, 100, 8, 30);
		expect(mid).toBeGreaterThan(19);
		expect(sizeFor(10, 1, 100, 8, 30)).toBeLessThan(mid);
	});

	it('uses the middle size when every weight is equal', () => {
		expect(sizeFor(5, 5, 5, 8, 30)).toBe(19);
	});
});

describe('layoutWordCloud', () => {
	const layout = layoutWordCloud(words(40), measure, BOX);

	it('places words and keeps every one inside the box', () => {
		expect(layout.words.length).toBeGreaterThan(20);
		for (const w of layout.words) {
			expect(w.x).toBeGreaterThanOrEqual(0);
			expect(w.y).toBeGreaterThanOrEqual(0);
			expect(w.x + w.width).toBeLessThanOrEqual(BOX.width + 1e-6);
			expect(w.y + w.height).toBeLessThanOrEqual(BOX.height + 1e-6);
		}
	});

	it('never lets two words overlap', () => {
		const ws = layout.words;
		for (let i = 0; i < ws.length; i++) {
			for (let j = i + 1; j < ws.length; j++) {
				const a = ws[i];
				const b = ws[j];
				const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
				expect(overlap).toBe(false);
			}
		}
	});

	it('puts the heaviest word first, largest, and near the middle', () => {
		const top = layout.words[0];
		expect(top.weight).toBe(40);
		expect(top.size).toBeCloseTo(30, 5);
		expect(Math.abs(top.x + top.width / 2 - BOX.width / 2)).toBeLessThan(2);
		expect(Math.abs(top.y + top.height / 2 - BOX.height / 2)).toBeLessThan(2);
		for (const w of layout.words) expect(w.size).toBeLessThanOrEqual(top.size + 1e-9);
	});

	it('sizes words by weight', () => {
		for (let i = 1; i < layout.words.length; i++) {
			expect(layout.words[i - 1].size).toBeGreaterThanOrEqual(layout.words[i].size - 1e-9);
		}
	});

	it('puts the baseline inside the word rectangle', () => {
		for (const w of layout.words) {
			expect(w.baseline).toBeGreaterThan(w.y);
			expect(w.baseline).toBeLessThanOrEqual(w.y + w.height + 1e-6);
		}
	});

	it('is deterministic and ignores the order of the input', () => {
		const again = layoutWordCloud(words(40).reverse(), measure, BOX);
		expect(again).toEqual(layout);
	});

	it('counts words that did not fit', () => {
		const crowded = layoutWordCloud(words(60), measure, { width: 120, height: 50 });
		expect(crowded.omitted).toBeGreaterThan(0);
		expect(crowded.words.length + crowded.omitted).toBe(60);
	});

	it('counts words beyond maxWords as omitted', () => {
		const r = layoutWordCloud(words(30), measure, { ...BOX, maxWords: 10 });
		expect(r.words.length).toBeLessThanOrEqual(10);
		expect(r.words.length + r.omitted).toBe(30);
	});

	it('shrinks a word that is wider than the box instead of dropping it', () => {
		const r = layoutWordCloud([{ text: 'fifteenletters!', weight: 5, color: '#000' }], measure, { width: 100, height: 60 });
		expect(r.words).toHaveLength(1);
		expect(r.words[0].width).toBeLessThanOrEqual(100);
		expect(r.words[0].size).toBeLessThan(19);
	});

	it('leaves out a word that cannot fit even at the smallest size', () => {
		const r = layoutWordCloud([{ text: 'extraordinarilylongword', weight: 5, color: '#000' }], measure, { width: 100, height: 60 });
		expect(r.words).toEqual([]);
		expect(r.omitted).toBe(1);
	});

	it('passes colours through and skips empty or zero-weight words', () => {
		const r = layoutWordCloud(
			[
				{ text: 'blue', weight: 3, color: '#0000ff' },
				{ text: '', weight: 9, color: '#000' },
				{ text: 'none', weight: 0, color: '#000' }
			],
			measure,
			BOX
		);
		expect(r.words.map((w) => w.text)).toEqual(['blue']);
		expect(r.words[0].color).toBe('#0000ff');
	});

	it('returns nothing for no words or an empty box', () => {
		expect(layoutWordCloud([], measure, BOX)).toEqual({ words: [], omitted: 0 });
		expect(layoutWordCloud(words(5), measure, { width: 0, height: 100 }).words).toEqual([]);
	});

	it('exports the minimum word count', () => {
		expect(MIN_CLOUD_WORDS).toBe(8);
	});
});