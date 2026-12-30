import { describe, it, expect } from 'vitest';
import {
	runsFromIndices,
	rangeNoteAt,
	runsContain,
	runsCount,
	subtractRuns,
	buildRangeAnchor,
	rangeCellCount,
	rangeContains,
	rangeFirstCell,
	rangesIntersect,
	subtractRange,
	describeRange
} from './note-range.js';

describe('note-range', () => {
	it('compresses indices into sorted runs', () => {
		expect(runsFromIndices([5, 3, 4, 10, 3, 12, 11])).toEqual([[3, 5], [10, 12]]);
		expect(runsFromIndices([])).toEqual([]);
	});

	it('contains / count', () => {
		const runs = runsFromIndices([1, 2, 3, 9]);
		expect(runsContain(runs, 2)).toBe(true);
		expect(runsContain(runs, 9)).toBe(true);
		expect(runsContain(runs, 4)).toBe(false);
		expect(runsCount(runs)).toBe(4);
	});

	it('subtracts runs, splitting where needed', () => {
		expect(subtractRuns([[0, 10]], [[3, 4]])).toEqual([[0, 2], [5, 10]]);
		expect(subtractRuns([[0, 10]], [[0, 10]])).toEqual([]);
		expect(subtractRuns([[0, 3], [8, 10]], [[2, 9]])).toEqual([[0, 1], [10, 10]]);
		expect(subtractRuns([[0, 3]], [[5, 6]])).toEqual([[0, 3]]);
	});

	it('builds an anchor for a large range cheaply', () => {
		const rows = Array.from({ length: 901 }, (_, i) => 23599 + i);
		const a = buildRangeAnchor('', ['ABC'], rows);
		expect(a.cols[0].runs).toEqual([[23599, 24499]]);
		expect(rangeCellCount(a)).toBe(901);
		expect(rangeContains(a, '', 'ABC', 24000)).toBe(true);
		expect(rangeContains(a, '', 'ABC', 24500)).toBe(false);
		expect(rangeContains(a, '', 'XYZ', 24000)).toBe(false);
		expect(rangeContains(a, 'S2', 'ABC', 24000)).toBe(false);
		expect(rangeFirstCell(a)).toEqual({ column: 'ABC', row: 23599 });
	});

	it('detects intersection and subtracts a selection', () => {
		const a = buildRangeAnchor('', ['A', 'B'], [1, 2, 3, 4]);
		const sel = buildRangeAnchor('', ['B'], [2, 3]);
		expect(rangesIntersect(a, sel)).toBe(true);
		expect(rangesIntersect(a, buildRangeAnchor('', ['C'], [2]))).toBe(false);
		const rest = subtractRange(a, sel)!;
		expect(rangeCellCount(rest)).toBe(6);
		expect(rangeContains(rest, '', 'B', 2)).toBe(false);
		expect(rangeContains(rest, '', 'A', 2)).toBe(true);
		expect(subtractRange(sel, sel)).toBeNull();
	});

	it('describes with 1-based row numbers', () => {
		expect(describeRange(buildRangeAnchor('', ['LoanNumber'], [23599, 23600, 23601]))).toBe('LoanNumber · rows 23,600–23,602');
		expect(describeRange(buildRangeAnchor('', ['A'], [4]))).toBe('A · row 5');
		expect(describeRange(buildRangeAnchor('', ['A'], [1, 5, 9]))).toBe('A · 3 rows');
		expect(describeRange(buildRangeAnchor('', ['A', 'B'], [0, 1]))).toBe('2 columns · rows 1–2 (4 cells)');
	});
});

describe('rangeNoteAt', () => {
	it('finds the covering range note across gaps and returns its pane number', () => {
		const notes = [
			{ id: 'n1', anchor: { kind: 'cell' } },
			{ id: 'n2', anchor: { kind: 'range', sheet: 'S', cols: [{ column: 'A', runs: [[1, 2], [10, 12]] }, { column: 'B', runs: [[5, 5]] }] } }
		];
		expect(rangeNoteAt(notes, 'S', 'A', 11)).toEqual({ id: 'n2', num: 2 });
		expect(rangeNoteAt(notes, 'S', 'A', 2)).toEqual({ id: 'n2', num: 2 });
		expect(rangeNoteAt(notes, 'S', 'A', 5)).toBeNull();
		expect(rangeNoteAt(notes, 'S', 'B', 5)).toEqual({ id: 'n2', num: 2 });
		expect(rangeNoteAt(notes, 'Other', 'A', 11)).toBeNull();
	});

	it('ignores replies, which share their parent anchor', () => {
		const cols = [{ column: 'A', runs: [[1, 2]] }];
		const notes = [
			{ id: 'r1', replyTo: 'n1', anchor: { kind: 'range', sheet: 'S', cols } },
			{ id: 'n1', anchor: { kind: 'range', sheet: 'S', cols } }
		];
		expect(rangeNoteAt(notes, 'S', 'A', 1)).toEqual({ id: 'n1', num: 2 });
	});
});

import { hasGridNotes } from './note-range.js';
describe('hasGridNotes', () => {
	it('is true for cell, range and row anchors', () => {
		expect(hasGridNotes([{ anchor: { kind: 'cell' } }])).toBe(true);
		expect(hasGridNotes([{ anchor: { kind: 'prose' } }, { anchor: { kind: 'range' } }])).toBe(true);
		expect(hasGridNotes([{ anchor: { kind: 'row' } }])).toBe(true);
	});
	it('is false for prose-only or empty', () => {
		expect(hasGridNotes([])).toBe(false);
		expect(hasGridNotes([{ anchor: { kind: 'prose' } }])).toBe(false);
	});
});
