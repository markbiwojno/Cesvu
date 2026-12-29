import { describe, it, expect } from 'vitest';
import { pinJumpFor, scrollColumnIntoView } from './pin-jump.js';

describe('pinJumpFor', () => {
	it('maps a single-cell note to a scroll-to-cell request', () => {
		expect(
			pinJumpFor({ kind: 'cell', sheet: 'Sheet1', column: 'Amount', rowIndex: 7 })
		).toEqual({ kind: 'cell', sheet: 'Sheet1', column: 'Amount', rowIndex: 7 });
	});

	it('maps a multi-cell note to a range flash carrying its anchor', () => {
		const anchor = { kind: 'range' as const, sheet: 'Sheet1', cols: [] };
		expect(pinJumpFor(anchor)).toEqual({ kind: 'range', anchor });
	});

	it('passes a whole-column note through with rowIndex -1', () => {
		expect(pinJumpFor({ kind: 'cell', sheet: 'Sheet1', column: 'Amount', rowIndex: -1 })).toEqual({
			kind: 'cell', sheet: 'Sheet1', column: 'Amount', rowIndex: -1
		});
	});

	it('ignores prose notes, which the document viewer handles', () => {
		expect(pinJumpFor({ kind: 'prose', offset: 10 })).toBeNull();
	});
});

describe('scrollColumnIntoView', () => {
	function table(left: number) {
		const th = { dataset: { col: 'Amount' }, getBoundingClientRect: () => ({ left, right: left + 100, width: 100 }) };
		return {
			scrollLeft: 0,
			querySelectorAll: () => [th],
			getBoundingClientRect: () => ({ left: 0, right: 500, width: 500 })
		};
	}

	it('centres a column that is off screen', () => {
		const el = table(900);
		scrollColumnIntoView(el as unknown as HTMLElement, 'Amount');
		expect(el.scrollLeft).toBe(700);
	});

	it('does not move when the column is already in view', () => {
		const el = table(200);
		scrollColumnIntoView(el as unknown as HTMLElement, 'Amount');
		expect(el.scrollLeft).toBe(0);
	});
});
