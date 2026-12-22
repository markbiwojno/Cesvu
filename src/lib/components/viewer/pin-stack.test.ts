import { describe, it, expect } from 'vitest';
import { planCellPins, PIN_STEP } from './pin-stack.js';

const pins = (...nums: number[]) => nums.map((n) => ({ id: `id${n}`, num: n }));

describe('planCellPins', () => {
	it('draws nothing for a cell with no notes', () => {
		expect(planCellPins([])).toEqual([]);
	});

	it('keeps a single note as one pin at the corner', () => {
		const [p] = planCellPins(pins(4));
		expect(p).toMatchObject({ kind: 'note', label: '4', id: 'id4', left: 2 });
	});

	it('spaces up to three notes side by side so every number shows', () => {
		const out = planCellPins(pins(1, 5, 9));
		expect(out.map((p) => p.label)).toEqual(['1', '5', '9']);
		expect(out.map((p) => p.left)).toEqual([2, 2 + PIN_STEP, 2 + 2 * PIN_STEP]);
	});

	it('folds four or more into two numbers plus a +N pin that opens the first hidden note', () => {
		const out = planCellPins(pins(1, 2, 3, 4, 5));
		expect(out.map((p) => p.label)).toEqual(['1', '2', '+3']);
		expect(out[2]).toMatchObject({ kind: 'more', id: 'id3' });
		expect(out[2].title).toContain('#3, #4, #5');
		// The popover lists every note on the cell, not only the hidden ones.
		expect(out[2].all?.map((p) => p.num)).toEqual([1, 2, 3, 4, 5]);
		expect(out[0].all).toBeUndefined();
	});
});
