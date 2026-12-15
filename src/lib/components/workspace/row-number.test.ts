import { describe, it, expect } from 'vitest';
import { fileRowNumber, selectedFileRowIdx, selectedSheetRowIdx } from './row-number';

describe('fileRowNumber', () => {
	it('uses the stamped file row, not the list position', () => {
		expect(fileRowNumber({ a: 1, __rowIdx__: 4999 }, 0)).toBe(5000);
	});
	it('handles the first row', () => {
		expect(fileRowNumber({ __rowIdx__: 0 }, 7)).toBe(1);
	});
	it('falls back to the position when there is no stamp', () => {
		expect(fileRowNumber({ a: 1 }, 41)).toBe(42);
		expect(fileRowNumber(undefined, 2)).toBe(3);
	});
});

describe('selectedFileRowIdx', () => {
	it('reads the file row from a row selection', () => {
		expect(selectedFileRowIdx({ type: 'row', data: { rowData: { __rowIdx__: 9 } } })).toBe(9);
	});
	it('reads the file row from a cell selection', () => {
		expect(selectedFileRowIdx({ type: 'cell', data: { rowOrigIdx: 3 } })).toBe(3);
	});
	it('is null for other selections', () => {
		expect(selectedFileRowIdx({ type: 'column', data: { column: 'a' } })).toBeNull();
		expect(selectedFileRowIdx(null)).toBeNull();
	});
});

describe('selectedSheetRowIdx', () => {
	it('returns the row for a selection made on the same sheet', () => {
		expect(selectedSheetRowIdx({ type: 'row', data: { rowData: { __rowIdx__: 4 }, sheet: 'A' } }, 'A')).toBe(4);
		expect(selectedSheetRowIdx({ type: 'cell', data: { rowOrigIdx: 7, sheet: 'A' } }, 'A')).toBe(7);
	});
	it('returns null for a selection made on another sheet', () => {
		expect(selectedSheetRowIdx({ type: 'row', data: { rowData: { __rowIdx__: 4 }, sheet: 'A' } }, 'B')).toBeNull();
	});
	it('returns null for no selection or a column selection', () => {
		expect(selectedSheetRowIdx(null, 'A')).toBeNull();
		expect(selectedSheetRowIdx({ type: 'column', data: { column: 'x', sheet: 'A' } }, 'A')).toBeNull();
	});
});
