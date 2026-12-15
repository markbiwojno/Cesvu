import { describe, it, expect } from 'vitest';
import {
	buildReportSource,
	cellToString,
	csvHeaders,
	inferCsvProfiles,
	CSV_SHEET_NAME,
	type ReportSourceInput
} from './report-source.js';
import type { Workbook, WorkbookProfile } from '$lib/data/workbook.js';
import type { ColumnProfile } from '$lib/types.js';

/**
 * Rows as the STREAMING csv parser produces them (parsers/csv.ts): papaparse with
 * header + dynamicTyping, so numbers are real numbers, empty cells are null, and
 * each row carries an internal __rowIdx__. (parseCSV itself needs FileReaderSync,
 * a browser-worker API, so it can't run under Node; these mirror its row shape.)
 */
function streamedRows(): Record<string, unknown>[] {
	return [
		{ Region: 'East', Amount: 100.5, Units: 3, Note: 'first', __rowIdx__: 0 },
		{ Region: 'West', Amount: 2000, Units: null, Note: null, __rowIdx__: 1 },
		{ Region: 'East', Amount: null, Units: 7, Note: 'x', __rowIdx__: 2 }
	];
}

function csvInput(overrides: Partial<ReportSourceInput> = {}): ReportSourceInput {
	return {
		fileType: 'csv',
		fileName: 'ledger.csv',
		workbook: null,
		workbookProfile: null,
		csvRows: streamedRows(),
		...overrides
	};
}

const profile = (name: string, type: ColumnProfile['type']): ColumnProfile => ({
	name,
	type,
	count: 3,
	uniqueCount: 3,
	nullCount: 0
});

describe('cellToString', () => {
	it('shows a cell the way a spreadsheet would: never null, always a string', () => {
		expect(cellToString(null)).toBe('');
		expect(cellToString(undefined)).toBe('');
		expect(cellToString('abc')).toBe('abc');
		expect(cellToString(100.5)).toBe('100.5');
		expect(cellToString(0)).toBe('0');
		expect(cellToString(NaN)).toBe('');
		expect(cellToString(Infinity)).toBe('');
		expect(cellToString(true)).toBe('true');
	});
});

describe('csvHeaders', () => {
	it("prefers the parser's own column order and drops __rowIdx__", () => {
		const h = csvHeaders({ csvColumns: ['Region', 'Amount', '__rowIdx__'], csvRows: streamedRows() });
		expect(h).toEqual(['Region', 'Amount']);
	});
	it('falls back to the profiles, then to the first row', () => {
		expect(csvHeaders({ csvProfiles: [profile('A', 'text'), profile('B', 'numeric')], csvRows: [] })).toEqual(['A', 'B']);
		expect(csvHeaders({ csvRows: streamedRows() })).toEqual(['Region', 'Amount', 'Units', 'Note']);
	});
	it('is empty when there is nothing to read', () => {
		expect(csvHeaders({ csvRows: [] })).toEqual([]);
	});
});

describe('inferCsvProfiles', () => {
	it('calls a column numeric when most non-blank values are numbers', () => {
		const p = inferCsvProfiles(['Region', 'Amount', 'Units', 'Note'], streamedRows());
		const type = (n: string) => p.find((c) => c.name === n)!.type;
		expect(type('Amount')).toBe('numeric');
		expect(type('Units')).toBe('numeric');
		expect(type('Region')).toBe('text');
		expect(type('Note')).toBe('text');
	});
	it('reads numbers stored as text ("$1,234.50") as numeric, like the file profile does', () => {
		const rows = Array.from({ length: 10 }, (_, i) => ({ Amt: `$${(i + 1) * 100}.00` }));
		expect(inferCsvProfiles(['Amt'], rows)[0].type).toBe('numeric');
	});
	it('keeps a mostly-text column with a few numbers as text', () => {
		const rows = [{ C: 'a' }, { C: 'b' }, { C: 'c' }, { C: 4 }];
		expect(inferCsvProfiles(['C'], rows)[0].type).toBe('text');
	});
	it('counts blanks, and an all-blank column is not numeric', () => {
		const p = inferCsvProfiles(['E'], [{ E: null }, { E: '' }, { E: null }])[0];
		expect(p.type).toBe('text');
		expect(p.nullCount).toBe(3);
	});
});

describe('buildReportSource: streamed CSV (workbook is null)', () => {
	it('gives the modal the columns it was missing (the "no columns detected" bug)', () => {
		const src = buildReportSource(csvInput());
		expect(src.workbook).not.toBeNull();
		const sheet = src.workbook!.sheets[0];
		expect(sheet.name).toBe(CSV_SHEET_NAME);
		expect(sheet.headers).toEqual(['Region', 'Amount', 'Units', 'Note']);
		expect(src.workbook!.activeSheet).toBe(CSV_SHEET_NAME);
	});

	it('numeric columns come out of the profile, so Outlier and Benford can list them', () => {
		const src = buildReportSource(csvInput());
		const numeric = src.profile!.sheets[0].columns.filter((c) => c.type === 'numeric').map((c) => c.name);
		expect(numeric).toEqual(['Amount', 'Units']);
	});

	it('turns parsed numbers and nulls back into display strings, like an Excel sheet', () => {
		const sheet = buildReportSource(csvInput()).workbook!.sheets[0];
		expect(sheet.rows[0]).toEqual({ Region: 'East', Amount: '100.5', Units: '3', Note: 'first' });
		expect(sheet.rows[1]).toEqual({ Region: 'West', Amount: '2000', Units: '', Note: '' });
		for (const r of sheet.rows) for (const v of Object.values(r)) expect(typeof v).toBe('string');
	});

	it('never exposes __rowIdx__ as a column or a cell', () => {
		const sheet = buildReportSource(csvInput({ csvColumns: ['Region', 'Amount', 'Units', 'Note', '__rowIdx__'] })).workbook!.sheets[0];
		expect(sheet.headers).not.toContain('__rowIdx__');
		expect(Object.keys(sheet.rows[0])).not.toContain('__rowIdx__');
	});

	it("uses the parser's profiles (computed over every row) over its own guess", () => {
		// A parser profile says Units is categorical even though the loaded rows look numeric.
		const profiles = [profile('Region', 'categorical'), profile('Amount', 'numeric'), profile('Units', 'categorical'), profile('Note', 'text')];
		const cols = buildReportSource(csvInput({ csvProfiles: profiles })).profile!.sheets[0].columns;
		expect(cols.find((c) => c.name === 'Units')!.type).toBe('categorical');
		expect(cols.map((c) => c.name)).toEqual(['Region', 'Amount', 'Units', 'Note']);
	});

	it('infers any column the parser profiles do not cover', () => {
		const cols = buildReportSource(csvInput({ csvProfiles: [profile('Region', 'categorical')] })).profile!.sheets[0].columns;
		expect(cols.find((c) => c.name === 'Region')!.type).toBe('categorical');
		expect(cols.find((c) => c.name === 'Amount')!.type).toBe('numeric');
	});

	it('flags the previews as partial when the file has more rows than are loaded', () => {
		const capped = buildReportSource(csvInput({ csvTotalRows: 1_000_000 }));
		expect(capped.previewIsPartial).toBe(true);
		expect(capped.previewRowCount).toBe(3);
		expect(capped.profile!.sheets[0].rowCount).toBe(1_000_000);
		expect(buildReportSource(csvInput({ csvTotalRows: 3 })).previewIsPartial).toBe(false);
		expect(buildReportSource(csvInput()).previewIsPartial).toBe(false);
	});

	it('returns no workbook when the CSV has no columns or rows yet (loading)', () => {
		const src = buildReportSource(csvInput({ csvRows: [] }));
		expect(src.workbook).toBeNull();
		expect(src.profile).toBeNull();
	});
});

describe('buildReportSource: the string rows are built lazily', () => {
	it('does not touch the loaded rows until the sheet rows are read', () => {
		let reads = 0;
		const csvRows = streamedRows().map((r) => new Proxy(r, { get(t, k, rc) { reads++; return Reflect.get(t, k, rc); } }));
		const profiles = [profile('Region', 'categorical'), profile('Amount', 'numeric'), profile('Units', 'numeric'), profile('Note', 'text')];
		const src = buildReportSource(csvInput({ csvRows, csvProfiles: profiles, csvColumns: ['Region', 'Amount', 'Units', 'Note'] }));
		expect(src.previewRowCount).toBe(3);
		expect(src.workbook!.sheets[0].rowCount).toBe(3);
		expect(src.profile!.sheets[0].columns.length).toBe(4);
		expect(reads).toBe(0);
		expect(src.workbook!.sheets[0].rows.length).toBe(3);
		expect(reads).toBeGreaterThan(0);
	});

	it('builds once and returns the same array on later reads', () => {
		const sheet = buildReportSource(csvInput()).workbook!.sheets[0];
		expect(sheet.rows).toBe(sheet.rows);
	});

	it('rebuilds when more rows have been loaded', () => {
		const csvRows = streamedRows();
		const sheet = buildReportSource(csvInput({ csvRows })).workbook!.sheets[0];
		expect(sheet.rows.length).toBe(3);
		csvRows.push({ Region: 'North', Amount: 5, Units: 1, Note: 'late' });
		expect(sheet.rows.length).toBe(4);
		expect(sheet.rows[3]).toEqual({ Region: 'North', Amount: '5', Units: '1', Note: 'late' });
	});
});

describe('buildReportSource: Excel and other files are left exactly as they were', () => {
	const workbook: Workbook = {
		fileName: 'b.xlsx',
		activeSheet: 'Two',
		sheets: [
			{ name: 'One', headers: ['A'], rows: [{ A: '1' }], rowCount: 1 },
			{ name: 'Two', headers: ['B', 'C'], rows: [{ B: '2', C: 'x' }, { B: '3', C: 'y' }], rowCount: 2 }
		]
	};
	const wbProfile: WorkbookProfile = {
		fileName: 'b.xlsx',
		sheets: [
			{ name: 'One', rowCount: 1, columns: [profile('A', 'numeric')], hasFormulas: false },
			{ name: 'Two', rowCount: 2, columns: [profile('B', 'numeric'), profile('C', 'text')], hasFormulas: false }
		],
		totalRows: 3,
		totalColumns: 3
	};

	it('passes the workbook and its profile straight through (same objects)', () => {
		const src = buildReportSource({ fileType: 'excel', fileName: 'b.xlsx', workbook, workbookProfile: wbProfile, csvRows: [] });
		expect(src.workbook).toBe(workbook);
		expect(src.profile).toBe(wbProfile);
		expect(src.previewIsPartial).toBe(false);
		expect(src.previewRowCount).toBe(3);
	});

	it('ignores stale CSV rows when a workbook is present', () => {
		const src = buildReportSource({ fileType: 'excel', fileName: 'b.xlsx', workbook, workbookProfile: wbProfile, csvRows: streamedRows() });
		expect(src.workbook!.sheets.map((s) => s.name)).toEqual(['One', 'Two']);
	});

	it('gives nothing for a document (pdf, docx, txt)', () => {
		for (const fileType of ['pdf', 'docx', 'txt', 'md', undefined]) {
			const src = buildReportSource({ fileType, fileName: 'd', workbook: null, workbookProfile: null, csvRows: streamedRows() });
			expect(src.workbook).toBeNull();
		}
	});
});
