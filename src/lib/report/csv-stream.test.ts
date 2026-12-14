import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCsvRows, CSV_DETAIL_ROW_LIMIT } from './csv-stream.js';
import {
	buildReport,
	buildDuplicationReport,
	describeBuildError,
	type ReportBuildRequest,
	type DuplicationBuildRequest
} from './report-worker.js';

function toBuffer(text: string): ArrayBuffer {
	const bytes = new TextEncoder().encode(text);
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('readCsvRows', () => {
	it('parses headers and typed cells', async () => {
		const { headers, rows } = await readCsvRows(toBuffer('Name,Amount\nAda,"$1,200"\nBob,\n'));
		expect(headers).toEqual(['Name', 'Amount']);
		expect(rows).toHaveLength(2);
		expect(rows[0].Amount.numeric).toBe(1200);
		expect(rows[0].Name.display).toBe('Ada');
		expect(rows[1].Amount.isBlank).toBe(true);
	});

	it('gives the same result for tiny chunks as for one chunk, including quoted newlines', async () => {
		const text = 'id,note\n1,"line one\nline two"\n2,plain\n3,"say ""hi"""\n4,end';
		const whole = await readCsvRows(toBuffer(text));
		const tiny = await readCsvRows(toBuffer(text), { chunkBytes: 7 });
		expect(tiny.headers).toEqual(whole.headers);
		expect(tiny.rows).toEqual(whole.rows);
		expect(tiny.rows[0].note.display).toBe('line one\nline two');
		expect(tiny.rows[2].note.display).toBe('say "hi"');
	});

	it('does not split a multi-byte character across chunks', async () => {
		const text = 'a,b\n' + 'é€😀,x\n'.repeat(20);
		const { rows } = await readCsvRows(toBuffer(text), { chunkBytes: 5 });
		expect(rows).toHaveLength(20);
		expect(rows.every((r) => r.a.display === 'é€😀')).toBe(true);
	});

	it('handles CRLF line endings and no trailing newline', async () => {
		const { rows } = await readCsvRows(toBuffer('a,b\r\n1,2\r\n3,4'), { chunkBytes: 4 });
		expect(rows.map((r) => r.a.display)).toEqual(['1', '3']);
		expect(rows.map((r) => r.b.display)).toEqual(['2', '4']);
	});

	it('only builds the requested columns past the full-column row limit', async () => {
		const text = 'k,v,extra\n' + Array.from({ length: 5 }, (_, i) => `g${i},${i},junk${i}`).join('\n');
		const { rows } = await readCsvRows(toBuffer(text), {
			columns: ['k', 'v'],
			allColumnsRowLimit: 2,
			displayColumns: ['k']
		});
		expect(Object.keys(rows[0])).toEqual(['k', 'v', 'extra']);
		expect(Object.keys(rows[4])).toEqual(['k', 'v']);
		expect(rows[4].k.display).toBe('g4');
		expect(rows[4].v.numeric).toBe(4);
		expect(rows[4].v.display).toBe('');
	});

	it('reports progress up to the full file size', async () => {
		const calls: [number, number][] = [];
		const buf = toBuffer('a\n' + '1\n'.repeat(100));
		await readCsvRows(buf, { chunkBytes: 50, onProgress: (r, t) => calls.push([r, t]) });
		expect(calls.length).toBeGreaterThan(1);
		expect(calls[calls.length - 1]).toEqual([buf.byteLength, buf.byteLength]);
	});
});

describe('describeBuildError', () => {
	it('turns memory failures into advice and passes other errors through', () => {
		expect(describeBuildError(new RangeError('Invalid string length'))).toMatch(/too large/);
		expect(describeBuildError(new Error('Array buffer allocation failed'))).toMatch(/too large/);
		expect(describeBuildError(new Error('Could not load the report font (404)'))).toBe(
			'Could not load the report font (404)'
		);
	});
});

describe('CSV reports on a large file', () => {
	const ROWS = CSV_DETAIL_ROW_LIMIT + 5_000;
	let csv: ArrayBuffer;
	let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };

	beforeAll(() => {
		const lines = ['Region,Amount,Note'];
		for (let i = 0; i < ROWS; i++) lines.push(`R${i % 3},${i % 10},n${i}`);
		csv = toBuffer(lines.join('\n'));
		const dir = join(dirname(fileURLToPath(import.meta.url)), 'fonts');
		fonts = {
			regular: toArrayBuffer(readFileSync(join(dir, 'NotoSans-Regular.ttf'))),
			bold: toArrayBuffer(readFileSync(join(dir, 'NotoSans-Bold.ttf')))
		};
	}, 60_000);

	function toArrayBuffer(buf: Buffer): ArrayBuffer {
		return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
	}

	it('keeps totals over every row but caps detail pages and says so', async () => {
		const request: ReportBuildRequest = {
			fileName: 'big.csv',
			sourceType: 'csv',
			fileBytes: csv,
			sheetName: 'Sheet1',
			title: 'Big',
			groupByColumn: 'Region',
			columnAggregations: [{ column: 'Amount', aggregation: 'sum' }],
			sort: { by: 'group-key', direction: 'asc' },
			sortDescription: 'Group key (asc)',
			detail: 'summary-and-detail',
			pageSize: 'A4',
			generatedAtDisplay: 'now'
		};
		const result = await buildReport(request, fonts);
		expect(result.groupCount).toBe(3);
		expect(result.warnings.join(' ')).toContain(
			`first ${CSV_DETAIL_ROW_LIMIT.toLocaleString()} of ${ROWS.toLocaleString()} rows`
		);
		expect(result.pdfBytes.byteLength).toBeGreaterThan(1000);
	}, 120_000);

	it('downgrades full duplication detail to compact above the limit', async () => {
		const request: DuplicationBuildRequest = {
			fileName: 'big.csv',
			sourceType: 'csv',
			fileBytes: csv,
			sheetName: 'Sheet1',
			title: 'Dups',
			keyColumns: ['Region'],
			caseInsensitive: true,
			trimWhitespace: true,
			detail: 'full',
			pageSize: 'A4',
			generatedAtDisplay: 'now'
		};
		const result = await buildDuplicationReport(request, fonts);
		expect(result.groupCount).toBe(3);
		expect(result.duplicateRowCount).toBe(ROWS);
	}, 120_000);
});
