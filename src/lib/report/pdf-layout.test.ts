import { describe, it, expect } from 'vitest';
import {
	wrapText,
	wrapTitle,
	truncateToWidth,
	computeColumnWidths,
	shrinkColumnsToFit
} from './pdf-layout.js';

/** 1 unit of width per character — makes wrap-point math exact in tests. */
const MONO = { widthOfTextAtSize: (text: string) => text.length };

describe('wrapText', () => {
	it('returns a single line when the text fits', () => {
		expect(wrapText('hello world', MONO, 1, 20)).toEqual(['hello world']);
	});

	it('wraps on word boundaries', () => {
		expect(wrapText('one two three four', MONO, 1, 9)).toEqual(['one two', 'three', 'four']);
	});

	it('hard-splits a single word wider than maxWidth', () => {
		expect(wrapText('abcdefghij', MONO, 1, 4)).toEqual(['abcd', 'efgh', 'ij']);
	});

	it('splits on \\n into separate paragraphs, each wrapped independently', () => {
		expect(wrapText('ab cd\nef gh', MONO, 1, 5)).toEqual(['ab cd', 'ef gh']);
	});

	it('returns [""] for empty input', () => {
		expect(wrapText('', MONO, 1, 10)).toEqual(['']);
	});

	it('preserves an empty line between two \\n characters', () => {
		expect(wrapText('a\n\nb', MONO, 1, 10)).toEqual(['a', '', 'b']);
	});
});

describe('computeColumnWidths', () => {
	it('sizes a column to its widest header/value, clamped to [min,max]', () => {
		const widths = computeColumnWidths(
			[
				{ header: 'ID', sampleValues: ['1', '2'] },
				{ header: 'Customer Name', sampleValues: ['Jane Doe', 'A Much Longer Company Name LLC'] }
			],
			{ minWidth: 10, maxWidth: 100, headerFont: MONO, headerSize: 1, cellFont: MONO, cellSize: 1, padding: 2 }
		);
		// 'ID' header is only 2 chars -> clamped up to minWidth (10).
		expect(widths[0]).toBe(10);
		// Longest value ('A Much Longer Company Name LLC' = 30 chars) + padding*2 = 34, under maxWidth.
		expect(widths[1]).toBe(34);
	});

	it('clamps at maxWidth for very wide content', () => {
		const widths = computeColumnWidths(
			[{ header: 'H', sampleValues: ['x'.repeat(500)] }],
			{ minWidth: 5, maxWidth: 50, headerFont: MONO, headerSize: 1, cellFont: MONO, cellSize: 1, padding: 0 }
		);
		expect(widths[0]).toBe(50);
	});
});

describe('shrinkColumnsToFit', () => {
	it('leaves widths unchanged when they already fit', () => {
		expect(shrinkColumnsToFit([10, 20, 30], 100, 5)).toEqual([10, 20, 30]);
	});

	it('shrinks proportionally above the floor when over budget', () => {
		const result = shrinkColumnsToFit([20, 80], 70, 5);
		const total = result.reduce((a, b) => a + b, 0);
		expect(total).toBeCloseTo(70, 5);
		// The wider column (80) should still end up wider than the narrower one (20).
		expect(result[1]).toBeGreaterThan(result[0]);
		expect(result[0]).toBeGreaterThanOrEqual(5);
	});

	it('never shrinks a column below minWidth even in a degenerate case', () => {
		const result = shrinkColumnsToFit([50, 50, 50, 50], 40, 10);
		for (const w of result) expect(w).toBeGreaterThanOrEqual(10 - 1e-9);
	});
});

describe('wrapTitle', () => {
	const NAME = 'Employment-Sample-Agreement-for-Home-Care-Workers.flat.docx';

	it('returns one line for a title that fits, unchanged', () => {
		expect(wrapTitle('Report title', MONO, 1, 40)).toEqual(['Report title']);
	});

	it('returns a single empty line for empty input', () => {
		expect(wrapTitle('', MONO, 1, 40)).toEqual(['']);
		expect(wrapTitle('   ', MONO, 1, 40)).toEqual(['']);
	});

	it('wraps a long space-free filename AFTER a hyphen or dot, not mid-word', () => {
		const lines = wrapTitle(NAME, MONO, 1, 30);
		expect(lines.length).toBeGreaterThan(1);
		// Every line but the last ends at a soft-break character.
		for (const line of lines.slice(0, -1)) expect(line).toMatch(/[-._/]$/);
		// Nothing is lost or reordered.
		expect(lines.join('')).toBe(NAME);
	});

	it('never produces a line wider than the available width', () => {
		for (const width of [10, 17, 25, 40, 80]) {
			for (const line of wrapTitle(`${NAME} — Document Notes Report`, MONO, 1, width, 10)) {
				expect(line.length).toBeLessThanOrEqual(width);
			}
		}
	});

	it('splits a single piece wider than a whole line by character', () => {
		const lines = wrapTitle('A'.repeat(25), MONO, 1, 10, 5);
		expect(lines).toEqual(['A'.repeat(10), 'A'.repeat(10), 'A'.repeat(5)]);
	});

	it('keeps ordinary word wrapping for titles with spaces', () => {
		expect(wrapTitle('alpha beta gamma delta', MONO, 1, 11)).toEqual(['alpha beta', 'gamma delta']);
	});

	it('restores the space between words when it joins them on one line', () => {
		expect(wrapTitle('one two', MONO, 1, 20)).toEqual(['one two']);
	});

	it('caps the line count and ends the last line with an ellipsis that still fits', () => {
		const lines = wrapTitle(NAME.repeat(4), MONO, 1, 20, 3);
		expect(lines).toHaveLength(3);
		expect(lines[2].endsWith('…')).toBe(true);
		for (const line of lines) expect(line.length).toBeLessThanOrEqual(20);
	});

	it('does not add an ellipsis when it fits within the cap', () => {
		const lines = wrapTitle(NAME, MONO, 1, 30, 5);
		expect(lines.join('')).not.toContain('…');
	});

	it('collapses runs of whitespace', () => {
		expect(wrapTitle('a   b\n\nc', MONO, 1, 20)).toEqual(['a b c']);
	});
});

describe('truncateToWidth', () => {
	it('returns text that already fits unchanged', () => {
		expect(truncateToWidth('short', MONO, 1, 10)).toBe('short');
	});

	it('shortens with an ellipsis so the result fits', () => {
		const out = truncateToWidth('abcdefghijklmnop', MONO, 1, 8);
		expect(out).toBe('abcdefg…');
		expect(out.length).toBeLessThanOrEqual(8);
	});

	it('handles a width too small for anything but the ellipsis', () => {
		expect(truncateToWidth('abcdef', MONO, 1, 1)).toBe('…');
	});
});
