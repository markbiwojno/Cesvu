import { describe, it, expect } from 'vitest';
import { resolveRowJump } from './row-jump';

// Filtered rows that begin at file row 321 (stamped __rowIdx__ is 0-based, so 320 here).
const filtered = [{ __rowIdx__: 320 }, { __rowIdx__: 339 }, { __rowIdx__: 398 }];

describe('resolveRowJump', () => {
	it('goes to the visible file row when the typed number is one', () => {
		expect(resolveRowJump(340, filtered)).toBe(1);
		expect(resolveRowJump(321, filtered)).toBe(0);
	});
	it('treats a hidden file row as a match position (1 is the first match)', () => {
		expect(resolveRowJump(1, filtered)).toBe(0);
		expect(resolveRowJump(2, filtered)).toBe(1);
		expect(resolveRowJump(3, filtered)).toBe(2);
	});
	it('clamps a match position past the last match to the last match', () => {
		expect(resolveRowJump(99, filtered)).toBe(2);
	});
	it('clamps zero and negative input to the first row', () => {
		expect(resolveRowJump(0, filtered)).toBe(0);
		expect(resolveRowJump(-5, filtered)).toBe(0);
	});
	it('rounds fractional input', () => {
		expect(resolveRowJump(340.4, filtered)).toBe(1);
	});
	it('uses list position for unstamped rows', () => {
		expect(resolveRowJump(2, [{ a: 1 }, { a: 2 }, { a: 3 }])).toBe(1);
	});
	it('finds the file row when the list is unfiltered and in file order', () => {
		const all = [{ __rowIdx__: 0 }, { __rowIdx__: 1 }, { __rowIdx__: 2 }];
		expect(resolveRowJump(3, all)).toBe(2);
	});
});
