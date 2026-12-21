import { describe, it, expect } from 'vitest';
import { createMultiSelect } from './multi-select.svelte.js';
import { selectionToTsv } from './multi-select-text.js';

const columns = ['A', 'B', 'C'];
// display order is reversed vs original order, to prove selection is keyed by original index
const rows = [
	{ __rowIdx__: 3, A: 'a3', B: 'b3', C: 'c3' },
	{ __rowIdx__: 2, A: 'a2', B: 'b2', C: 'c2' },
	{ __rowIdx__: 1, A: 'a1', B: 'b\t1', C: 'c1' },
	{ __rowIdx__: 0, A: 'a0', B: 'b0', C: 'c0' }
];
const origAt = (i: number) => (rows[i] ? rows[i].__rowIdx__ : undefined);

describe('multi-select', () => {
	it('click then shift+click selects the rectangle', () => {
		const ms = createMultiSelect();
		ms.setAnchor({ col: 'A', absIdx: 0, orig: 3 });
		expect(ms.active).toBe(false);
		expect(ms.extend({ col: 'B', absIdx: 2, orig: 1 }, columns, origAt, '')).toBe(true);
		expect(ms.count).toBe(6);
		expect(ms.has('A', 3)).toBe(true);
		expect(ms.has('B', 1)).toBe(true);
		expect(ms.has('C', 2)).toBe(false);
		expect(ms.has('A', 0)).toBe(false);
	});

	it('works in reverse direction and clears', () => {
		const ms = createMultiSelect();
		ms.setAnchor({ col: 'C', absIdx: 3, orig: 0 });
		ms.extend({ col: 'B', absIdx: 1, orig: 2 }, columns, origAt, '');
		expect(ms.count).toBe(6);
		ms.clear();
		expect(ms.count).toBe(0);
		expect(ms.has('B', 2)).toBe(false);
	});

	it('shift+click with no anchor only sets the anchor', () => {
		const ms = createMultiSelect();
		expect(ms.extend({ col: 'A', absIdx: 1, orig: 2 }, columns, origAt, '')).toBe(false);
		expect(ms.active).toBe(false);
		expect(ms.extend({ col: 'B', absIdx: 2, orig: 1 }, columns, origAt, '')).toBe(true);
		expect(ms.count).toBe(4);
	});

	it('a plain click drops the multi-selection', () => {
		const ms = createMultiSelect();
		ms.setAnchor({ col: 'A', absIdx: 0, orig: 3 });
		ms.extend({ col: 'C', absIdx: 1, orig: 2 }, columns, origAt, '');
		expect(ms.active).toBe(true);
		ms.setAnchor({ col: 'B', absIdx: 3, orig: 0 });
		expect(ms.active).toBe(false);
	});
});

describe('selectionToTsv', () => {
	it('copies in display order and column order, one line per row', () => {
		const ms = createMultiSelect();
		ms.setAnchor({ col: 'A', absIdx: 1, orig: 2 });
		ms.extend({ col: 'B', absIdx: 2, orig: 1 }, columns, origAt, '');
		const out = selectionToTsv(ms.anchor!, columns, rows, (r) => r.__rowIdx__ as number);
		expect(out.text).toBe('a2\tb2\na1\tb 1');
		expect(out.cells).toBe(4);
		expect(out.truncated).toBe(false);
	});
});

describe('multi-select from a note', () => {
	it('loads a sparse, per-column range and drops unknown columns', () => {
		const ms = createMultiSelect();
		const n = ms.setFromRange(
			{ kind: 'range', sheet: '', cols: [
				{ column: 'C', runs: [[0, 0], [5, 6]] },
				{ column: 'A', runs: [[2, 3]] },
				{ column: 'Gone', runs: [[1, 1]] }
			] },
			columns
		);
		expect(n).toBe(5);
		expect(ms.count).toBe(5);
		expect(ms.has('C', 6)).toBe(true);
		expect(ms.has('C', 3)).toBe(false);
		expect(ms.has('A', 3)).toBe(true);
		expect(ms.has('A', 5)).toBe(false);
		expect(ms.has('Gone', 1)).toBe(false);
	});

	it('copies only the covered cells when columns cover different rows', () => {
		const ms = createMultiSelect();
		ms.setFromRange({ kind: 'range', sheet: '', cols: [{ column: 'A', runs: [[3, 3]] }, { column: 'B', runs: [[2, 3]] }] }, columns);
		const out = selectionToTsv(ms.anchor!, columns, rows, (r) => r.__rowIdx__ as number);
		expect(out.text).toBe('a3\tb3\n\tb2');
		expect(out.cells).toBe(3);
	});
});
