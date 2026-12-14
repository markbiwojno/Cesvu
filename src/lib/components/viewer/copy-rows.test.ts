import { describe, it, expect } from 'vitest';
import { rowsToTSV, escapeTsvCell, MAX_COPY_ROWS } from './copy-rows.js';

describe('escapeTsvCell', () => {
	it('leaves plain text alone', () => {
		expect(escapeTsvCell('hello world')).toBe('hello world');
	});
	it('quotes tabs, line breaks and quotes, doubling inner quotes', () => {
		expect(escapeTsvCell('a\tb')).toBe('"a\tb"');
		expect(escapeTsvCell('a\nb')).toBe('"a\nb"');
		expect(escapeTsvCell('say "hi"')).toBe('"say ""hi"""');
	});
});

describe('rowsToTSV', () => {
	const columns = ['Name', 'Region', 'Date'];

	it('puts the header first and keeps the given row order (the on-screen sort)', () => {
		const rows = [
			{ Name: 'Zed', Region: 'North', Date: '01/02/2024' },
			{ Name: 'Amy', Region: 'North', Date: '03/04/2024' }
		];
		const r = rowsToTSV(rows, columns);
		expect(r.text).toBe('Name\tRegion\tDate\nZed\tNorth\t01/02/2024\nAmy\tNorth\t03/04/2024');
		expect(r.rowCount).toBe(2);
		expect(r.truncated).toBe(false);
	});

	it('uses column order, and empties for missing / null cells', () => {
		const r = rowsToTSV([{ Region: 'East', Name: null }], columns);
		expect(r.text).toBe('Name\tRegion\tDate\n\tEast\t');
	});

	it('uses the full date-time for rows with one, looked up by original row index', () => {
		const rows = [
			{ __rowIdx__: 5, Name: 'A', Region: 'N', Date: '01/02/2024' },
			{ __rowIdx__: 2, Name: 'B', Region: 'N', Date: '03/04/2024' }
		];
		const full: Record<string, string>[] = [];
		full[5] = { Date: '01/02/2024 13:45:10' };
		const r = rowsToTSV(rows, columns, full);
		expect(r.text.split('\n')[1]).toBe('A\tN\t01/02/2024 13:45:10');
		expect(r.text.split('\n')[2]).toBe('B\tN\t03/04/2024');
	});

	it('quotes a cell with a line break so columns do not shift', () => {
		const r = rowsToTSV([{ Name: 'a\nb', Region: 'N', Date: 'd' }], columns);
		expect(r.text).toBe('Name\tRegion\tDate\n"a\nb"\tN\td');
	});

	it('copies only the first MAX_COPY_ROWS and reports truncation', () => {
		const rows = Array.from({ length: MAX_COPY_ROWS + 5 }, (_, i) => ({ Name: String(i) }));
		const r = rowsToTSV(rows, ['Name']);
		expect(r.truncated).toBe(true);
		expect(r.rowCount).toBe(MAX_COPY_ROWS);
		expect(r.text.split('\n').length).toBe(MAX_COPY_ROWS + 1);
	});

	it('handles no rows (header only)', () => {
		expect(rowsToTSV([], columns).text).toBe('Name\tRegion\tDate');
	});
});
