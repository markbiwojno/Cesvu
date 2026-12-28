import { describe, it, expect } from 'vitest';
import { findFactSpans, isRangeInView } from './fact-highlight.js';

describe('isRangeInView', () => {
	it('is true when the range lies fully inside the view', () => {
		expect(isRangeInView(100, 120, 0, 500)).toBe(true);
	});

	it('is false when the range starts above or ends below the view', () => {
		expect(isRangeInView(-10, 20, 0, 500)).toBe(false);
		expect(isRangeInView(480, 510, 0, 500)).toBe(false);
	});

	it('is true at the exact edges of the view', () => {
		expect(isRangeInView(0, 500, 0, 500)).toBe(true);
	});
});

describe('findFactSpans', () => {
	it('finds a fact inside a single span', () => {
		expect(findFactSpans(['Pay', 'the fee of $1,250.50 now'], '$1,250.50')).toEqual([1]);
	});

	it('finds a fact split across spans, with the spaces missing between them', () => {
		expect(findFactSpans(['on March', '14,', '2023', 'in full'], 'March 14, 2023')).toEqual([0, 1, 2]);
	});

	it('ignores non-breaking spaces and repeated whitespace', () => {
		expect(findFactSpans(['due\u00a0on', ' 5%  days'], 'due on 5% days')).toEqual([0, 1]);
	});

	it('matches compatibility forms such as the fi ligature', () => {
		expect(findFactSpans(['\ufb01rst payment 30 days'], 'first payment 30 days')).toEqual([0]);
	});

	it('is case-insensitive', () => {
		expect(findFactSpans(['JANUARY 1, 2024'], 'january 1, 2024')).toEqual([0]);
	});

	it('returns only the first occurrence on the page', () => {
		expect(findFactSpans(['5%', 'and', '5%'], '5%')).toEqual([0]);
	});

	it('returns nothing when the text is not on the page', () => {
		expect(findFactSpans(['nothing like it'], '$9')).toEqual([]);
	});

	it('returns nothing for an empty fact', () => {
		expect(findFactSpans(['anything'], '   ')).toEqual([]);
	});
});
