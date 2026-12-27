import { describe, it, expect } from 'vitest';
import { resolveRowJump } from './row-jump';

// Filtered rows at file rows 321, 340 and 399 (stamped __rowIdx__ is 0-based, so 320, 339, 398).
const filtered = [{ __rowIdx__: 320 }, { __rowIdx__: 339 }, { __rowIdx__: 398 }];

describe('resolveRowJump', () => {
	it('goes to a visible file row when the typed number is exactly that row', () => {
		expect(resolveRowJump(340, filtered)).toBe(1);
		expect(resolveRowJump(321, filtered)).toBe(0);
	});
	it('goes to the first visible row at or after a hidden file row', () => {
		expect(resolveRowJump(1, filtered)).toBe(0);
		expect(resolveRowJump(322, filtered)).toBe(1);
		expect(resolveRowJump(341, filtered)).toBe(2);
	});
	it('clamps a number past the last visible row to the last visible row', () => {
		expect(resolveRowJump(400, filtered)).toBe(2);
		expect(resolveRowJump(999, filtered)).toBe(2);
	});
	it('clamps zero and negative input to the first visible row', () => {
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
	it('lands a hidden number on the next visible row (file rows 33 and 40)', () => {
		const rows = [{ __rowIdx__: 32 }, { __rowIdx__: 39 }];
		expect(resolveRowJump(1, rows)).toBe(0);
		expect(resolveRowJump(34, rows)).toBe(1);
	});
});
