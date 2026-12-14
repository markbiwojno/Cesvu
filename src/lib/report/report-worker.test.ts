import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	buildReport,
	buildDuplicationReport,
	buildOutlierReport,
	buildContractReport,
	buildDocumentNotesReport,
	type ReportBuildRequest,
	type DuplicationBuildRequest,
	type OutlierBuildRequest,
	type ContractBuildRequest,
	type DocumentNotesBuildRequest
} from './report-worker.js';
import {
	buildDocumentNoteRows,
	buildDocumentNoteSection,
	buildDocumentSegments,
	buildNoteListEntries
} from './document-notes-report.js';
import type { ContractProfile } from '$lib/lenses/contract/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let fontBytesOverride: { regular: ArrayBuffer; bold: ArrayBuffer };

/**
 * These tests exercise `buildReport` directly (not through a real Worker —
 * `report-worker.ts` only wires up `self.onmessage` when `self.postMessage`
 * exists, which it does not under plain Node/Vitest). This is the same
 * approach as pdf-writer.test.ts: real xlsx/pdf-lib/pdfjs-dist, just without
 * the postMessage plumbing.
 */

let xlsxFixtureBytes: ArrayBuffer;
let xlsxDuplicatesFixtureBytes: ArrayBuffer;
let xlsxOutlierFixtureBytes: ArrayBuffer;

beforeAll(async () => {
	const XLSX = (await import('xlsx')).default;
	const ws: Record<string, unknown> = {
		'!ref': 'A1:D4',
		A1: { t: 's', v: 'Region' },
		B1: { t: 's', v: 'Amount' },
		C1: { t: 's', v: 'Invoice #' },
		D1: { t: 's', v: 'Date' },
		A2: { t: 's', v: 'East' },
		B2: { t: 'n', v: 100, z: '$#,##0.00', w: '$100.00' },
		C2: { t: 'n', v: 1001, w: '1001' },
		D2: { t: 'n', v: 45000, z: 'm/d/yyyy', w: '3/15/2023' },
		A3: { t: 's', v: 'West' },
		B3: { t: 'n', v: 200, z: '$#,##0.00', w: '$200.00' },
		C3: { t: 'n', v: 1002, w: '1002' },
		D3: { t: 'n', v: 45010, z: 'm/d/yyyy', w: '3/25/2023' },
		A4: { t: 's', v: 'East' },
		B4: { t: 'e', v: 15, w: '#DIV/0!' },
		C4: { t: 'n', v: 1003, w: '1003' },
		D4: { t: 'n', v: 45020, z: 'm/d/yyyy', w: '4/4/2023' }
	};
	const workbook = { SheetNames: ['Sheet1'], Sheets: { Sheet1: ws } };
	const buf: Buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
	const toArrayBuffer = (b: Buffer): ArrayBuffer =>
		b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
	xlsxFixtureBytes = toArrayBuffer(buf);

	fontBytesOverride = {
		regular: toArrayBuffer(readFileSync(join(__dirname, 'fonts/NotoSans-Regular.ttf'))),
		bold: toArrayBuffer(readFileSync(join(__dirname, 'fonts/NotoSans-Bold.ttf')))
	};

	// A second fixture with a known duplicate pair (rows 1 and 3, both
	// "Alice"/"alice " after normalization) plus a unique row (Bob), for
	// the Data Duplication Report tests.
	const dupWs: Record<string, unknown> = {
		'!ref': 'A1:B4',
		A1: { t: 's', v: 'Name' },
		B1: { t: 's', v: 'City' },
		A2: { t: 's', v: 'Alice' },
		B2: { t: 's', v: 'NYC' },
		A3: { t: 's', v: 'Bob' },
		B3: { t: 's', v: 'LA' },
		A4: { t: 's', v: 'alice ' }, // same as row 2 after case/whitespace normalization
		B4: { t: 's', v: 'NYC' }
	};
	const dupWorkbook = { SheetNames: ['Sheet1'], Sheets: { Sheet1: dupWs } };
	const dupBuf: Buffer = XLSX.write(dupWorkbook, { type: 'buffer', bookType: 'xlsx' });
	xlsxDuplicatesFixtureBytes = toArrayBuffer(dupBuf);

	// A third fixture with a tight cluster of "normal" Amount values (rows
	// 1-9) plus one clear high outlier (row 10, value 500), for the Data
	// Outlier Analysis tests.
	const outlierValues = [10, 11, 12, 13, 14, 12, 11, 13, 10, 500];
	const outlierWs: Record<string, unknown> = { '!ref': `A1:A${outlierValues.length + 1}` };
	outlierWs.A1 = { t: 's', v: 'Amount' };
	outlierValues.forEach((v, i) => {
		outlierWs[`A${i + 2}`] = { t: 'n', v, w: String(v) };
	});
	const outlierWorkbook = { SheetNames: ['Sheet1'], Sheets: { Sheet1: outlierWs } };
	const outlierBuf: Buffer = XLSX.write(outlierWorkbook, { type: 'buffer', bookType: 'xlsx' });
	xlsxOutlierFixtureBytes = toArrayBuffer(outlierBuf);
});

function baseDuplicationRequest(
	overrides: Partial<DuplicationBuildRequest> = {}
): DuplicationBuildRequest {
	return {
		fileName: 'test.xlsx',
		sourceType: 'excel',
		fileBytes: xlsxDuplicatesFixtureBytes,
		sheetName: 'Sheet1',
		title: 'Test Duplication Report',
		keyColumns: ['Name'],
		caseInsensitive: true,
		trimWhitespace: true,
		detail: 'compact',
		pageSize: 'Letter',
		generatedAtDisplay: '2024-01-01 12:00 UTC',
		...overrides
	};
}

function baseOutlierRequest(overrides: Partial<OutlierBuildRequest> = {}): OutlierBuildRequest {
	return {
		fileName: 'test.xlsx',
		sourceType: 'excel',
		fileBytes: xlsxOutlierFixtureBytes,
		sheetName: 'Sheet1',
		title: 'Test Outlier Report',
		columns: ['Amount'],
		sensitivity: 'standard',
		detail: 'summary-and-detail',
		pageSize: 'Letter',
		generatedAtDisplay: '2024-01-01 12:00 UTC',
		...overrides
	};
}

function baseRequest(overrides: Partial<ReportBuildRequest> = {}): ReportBuildRequest {
	return {
		fileName: 'test.xlsx',
		sourceType: 'excel',
		fileBytes: xlsxFixtureBytes,
		sheetName: 'Sheet1',
		title: 'Test Report',
		groupByColumn: 'Region',
		columnAggregations: [
			{ column: 'Amount', aggregation: 'sum' },
			{ column: 'Invoice #', aggregation: 'none' }
		],
		sort: { by: 'group-key', direction: 'asc' },
		sortDescription: 'Group key (asc)',
		detail: 'summary-and-detail',
		pageSize: 'Letter',
		generatedAtDisplay: '2024-01-01 12:00 UTC',
		...overrides
	};
}

async function extractAllText(bytes: Uint8Array): Promise<string> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes }).promise;
	let text = '';
	for (let i = 1; i <= doc.numPages; i++) {
		const page = await doc.getPage(i);
		const content = await page.getTextContent();
		text += content.items.map((it) => ('str' in it ? (it.str as string) : '')).join('') + '\n';
	}
	return text;
}

describe('buildReport — end to end (Excel source)', () => {
	it('re-parses the ORIGINAL bytes and sums Amount, excluding the error cell', async () => {
		const result = await buildReport(baseRequest(), fontBytesOverride);
		const text = await extractAllText(result.pdfBytes);
		// 100 + 200 = 300 (the #DIV/0! cell must be excluded).
		expect(text).toContain('$300.00');
		expect(result.warnings.some((w) => w.includes('error or unresolved-formula'))).toBe(true);
	});

	it('excludes "Invoice #" from aggregation even though it is numeric (ID heuristic)', async () => {
		const result = await buildReport(baseRequest(), fontBytesOverride);
		const text = await extractAllText(result.pdfBytes);
		expect(text).not.toMatch(/Invoice #.*Sum/);
	});

	it('excludes the date column from aggregation and uses it for a KPI date range instead', async () => {
		const result = await buildReport(
			baseRequest({
				columnAggregations: [
					{ column: 'Amount', aggregation: 'sum' },
					{ column: 'Date', aggregation: 'sum' } // caller mistakenly asks to sum a date column
				]
			}),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Date range');
		expect(text).not.toMatch(/Grand total Date/);
	});

	it('includes the full SHA-256 of the ORIGINAL bytes in settings and in the footer', async () => {
		const result = await buildReport(baseRequest(), fontBytesOverride);
		expect(result.sha256Full).toHaveLength(64);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain(result.sha256Full);
		expect(text).toContain('SHA-256 ' + result.sha256Full);
	});

	it('produces a group-summary table before the detail rows, and a "summary only" mode without detail', async () => {
		const full = await buildReport(baseRequest({ detail: 'summary-and-detail' }), fontBytesOverride);
		const fullText = await extractAllText(full.pdfBytes);
		expect(fullText).toContain('Group summary');
		// "Detail" also appears in the Settings block ("Detail: Summary +
		// detail rows") — look specifically for the DETAIL TABLE's own
		// column-header row (Region/Amount repeated a second time), which only
		// exists once the detail section itself is rendered.
		const groupSummaryIdx = fullText.indexOf('Group summary');
		const detailHeadingIdx = fullText.indexOf('Detail', groupSummaryIdx);
		expect(detailHeadingIdx).toBeGreaterThan(groupSummaryIdx);

		const summaryOnly = await buildReport(baseRequest({ detail: 'summary' }), fontBytesOverride);
		const summaryOnlyText = await extractAllText(summaryOnly.pdfBytes);
		expect(summaryOnlyText).toContain('Group summary');
		// No detail-table heading after the settings block's "Detail:" line.
		const settingsDetailIdx = summaryOnlyText.indexOf('Detail:');
		expect(settingsDetailIdx).toBeGreaterThanOrEqual(0);
		expect(summaryOnlyText.indexOf('Detail', settingsDetailIdx + 'Detail:'.length)).toBe(-1);
	});

	it('reports the correct group count', async () => {
		const result = await buildReport(baseRequest(), fontBytesOverride);
		expect(result.groupCount).toBe(2); // East, West
	});
});

describe('buildDuplicationReport — end to end (Excel source)', () => {
	it('finds the normalized "Alice"/"alice " duplicate pair and excludes the unique "Bob" row', async () => {
		const result = await buildDuplicationReport(baseDuplicationRequest(), fontBytesOverride);
		expect(result.groupCount).toBe(1);
		expect(result.duplicateRowCount).toBe(2);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Duplicate groups');
		expect(text).toContain('Alice');
		expect(text).not.toContain('Bob');
	});

	it('finds no duplicates when case/whitespace normalization is turned off', async () => {
		const result = await buildDuplicationReport(
			baseDuplicationRequest({ caseInsensitive: false, trimWhitespace: false }),
			fontBytesOverride
		);
		expect(result.groupCount).toBe(0);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('No duplicate groups were found');
	});

	it('includes the row numbers for the matched duplicate group in compact mode', async () => {
		const result = await buildDuplicationReport(baseDuplicationRequest(), fontBytesOverride);
		const text = await extractAllText(result.pdfBytes);
		// Rows 1 and 3 (1-based, Alice at row 1, "alice " at row 3) should
		// both be listed.
		expect(text).toMatch(/1.*3|1,\s*3/);
	});

	it('full detail mode includes every column for every duplicated row, not just the key column', async () => {
		const result = await buildDuplicationReport(
			baseDuplicationRequest({ detail: 'full' }),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('NYC'); // the City column value, only present in 'full' mode
	});

	it('includes the full SHA-256 of the original bytes', async () => {
		const result = await buildDuplicationReport(baseDuplicationRequest(), fontBytesOverride);
		expect(result.sha256Full).toHaveLength(64);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain(result.sha256Full);
	});
});

async function pairFixture(rows: [number | string, number | string][]): Promise<ArrayBuffer> {
	const XLSX = (await import('xlsx')).default;
	const ws: Record<string, unknown> = { '!ref': `A1:B${rows.length + 1}`, A1: { t: 's', v: 'Amount' }, B1: { t: 's', v: 'Undisbursed' } };
	rows.forEach(([x, y], i) => {
		ws[`A${i + 2}`] = { t: 'n', v: x };
		ws[`B${i + 2}`] = { t: 'n', v: y };
	});
	const buf: Buffer = XLSX.write({ SheetNames: ['Sheet1'], Sheets: { Sheet1: ws } }, { type: 'buffer', bookType: 'xlsx' });
	return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe('buildOutlierReport — compare within a category', () => {
	it('judges jobs against the same industry code, not against the whole file', async () => {
		const XLSX = (await import('xlsx')).default;
		const farms = Array.from({ length: 60 }, (_, i) => ['111110', 200 + i * 3]);
		const cafes = Array.from({ length: 200 }, (_, i) => ['722511', 5 + (i % 20)]);
		const rows = [...farms, ['111110', 9000], ...cafes];
		const ws: Record<string, unknown> = { '!ref': `A1:B${rows.length + 1}`, A1: { t: 's', v: 'NAICSCode' }, B1: { t: 's', v: 'JobsReported' } };
		rows.forEach(([c, j], i) => {
			ws[`A${i + 2}`] = { t: 's', v: c };
			ws[`B${i + 2}`] = { t: 'n', v: j };
		});
		const buf: Buffer = XLSX.write({ SheetNames: ['Sheet1'], Sheets: { Sheet1: ws } }, { type: 'buffer', bookType: 'xlsx' });
		const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
		const result = await buildOutlierReport(
			baseOutlierRequest({ columns: ['JobsReported'], fileBytes: bytes, groupBy: { column: 'NAICSCode' } }),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Category comparison summary');
		expect(text).toContain('Compared within categories of');
		expect(text).toContain('used as a label');
		expect(text).not.toContain('Column outlier summary');
		expect(text).not.toContain('Typical relationship');
	});
});

describe('buildOutlierReport — linked columns only (no single column)', () => {
	it('builds a chart and tables from a pair alone, without column lines or warnings', async () => {
		const rows: [number, number][] = Array.from({ length: 200 }, (_, i) => {
			const x = 1000 + i * 40;
			return [x, i === 20 ? 400 : Math.round(x * 0.6 + ((i * 13) % 17))];
		});
		const result = await buildOutlierReport(
			baseOutlierRequest({ columns: [], fileBytes: await pairFixture(rows), pairs: [{ x: 'Amount', y: 'Undisbursed' }] }),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Typical relationship');
		expect(text).toContain('Linked columns summary');
		expect(text).not.toContain('Columns analyzed');
		expect(text).not.toContain('Column outlier summary');
		expect(text).not.toContain('No outliers were found');
	});

	it('explains why a pair could not be analysed', async () => {
		const rows: [number, number][] = [[1, 5], [1, 6], [1, 7], [1, 8]];
		const result = await buildOutlierReport(
			baseOutlierRequest({ columns: [], fileBytes: await pairFixture(rows), pairs: [{ x: 'Amount', y: 'Undisbursed' }] }),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('were not analysed');
		expect(text).toContain('same value in every tested row');
	});
});

describe('buildOutlierReport — end to end (Excel source)', () => {
	it('flags the clear high outlier (value 500, row 10) and reports its deviation', async () => {
		const result = await buildOutlierReport(baseOutlierRequest(), fontBytesOverride);
		expect(result.columnsAnalyzed).toBe(1);
		expect(result.totalOutlierCount).toBe(1);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Column outlier summary');
		expect(text).toContain('Outlier detail');
		expect(text).toContain('500');
		expect(text).toMatch(/IQR above fence/);
	});

	it('finds no outliers and surfaces the "no outliers" warning when none are present', async () => {
		const result = await buildOutlierReport(
			baseOutlierRequest({ columns: [] }),
			fontBytesOverride
		);
		expect(result.totalOutlierCount).toBe(0);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('No outliers were found');
	});

	it('"extreme" sensitivity (3x IQR) flags fewer or equal outliers than "standard" (1.5x)', async () => {
		const standard = await buildOutlierReport(
			baseOutlierRequest({ sensitivity: 'standard' }),
			fontBytesOverride
		);
		const extreme = await buildOutlierReport(
			baseOutlierRequest({ sensitivity: 'extreme' }),
			fontBytesOverride
		);
		expect(extreme.totalOutlierCount).toBeLessThanOrEqual(standard.totalOutlierCount);
	});

	it('"summary" detail mode omits the Outlier detail table', async () => {
		const result = await buildOutlierReport(
			baseOutlierRequest({ detail: 'summary' }),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Column outlier summary');
		expect(text).not.toContain('Outlier detail');
	});

	it('includes the full SHA-256 of the original bytes', async () => {
		const result = await buildOutlierReport(baseOutlierRequest(), fontBytesOverride);
		expect(result.sha256Full).toHaveLength(64);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain(result.sha256Full);
	});
});

function baseContractProfile(overrides: Partial<ContractProfile> = {}): ContractProfile {
	return {
		riskSummary: { high: 1, medium: 1, low: 0 },
		clauses: [
			{
				id: 'c1',
				number: 1,
				label: 'Indemnification',
				rawLabel: 'indemnification',
				risk: 'high',
				description: 'One party covers the other\'s losses.',
				startOffset: 0,
				endOffset: 100
			},
			{
				id: 'c2',
				number: 2,
				label: 'Termination',
				rawLabel: 'termination_convenience',
				risk: 'medium',
				description: 'Either party may end the agreement.',
				startOffset: 100,
				endOffset: 200
			}
		],
		parties: [{ name: 'Acme Corp', kind: 'org', role: 'Company', source: 'auto-preamble' }],
		dates: [{ label: 'Effective', value: 'Jan 1, 2024' }],
		missingStandardClauses: ['Confidentiality'],
		...overrides
	};
}

function baseContractRequest(overrides: Partial<ContractBuildRequest> = {}): ContractBuildRequest {
	return {
		fileName: 'nda.pdf',
		title: 'nda.pdf — Contract Risk Report',
		profile: baseContractProfile(),
		notes: [],
		pageSize: 'Letter',
		generatedAtDisplay: '2024-01-01 12:00 PM',
		fileBytes: xlsxFixtureBytes,
		...overrides
	};
}

describe('buildContractReport — end to end (ContractProfile, no re-parse)', () => {
	it('renders the Clauses, Parties, and Key Dates tables with risk-colored cells', async () => {
		const result = await buildContractReport(baseContractRequest(), fontBytesOverride);
		expect(result.clauseCount).toBe(2);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Clauses');
		expect(text).toContain('Indemnification');
		expect(text).toContain('Termination');
		expect(text).toContain('Parties');
		expect(text).toContain('Acme Corp');
		expect(text).toContain('Key Dates');
		expect(text).toContain('Jan 1, 2024');
	});

	it('surfaces missing standard clauses as a warning', async () => {
		const result = await buildContractReport(baseContractRequest(), fontBytesOverride);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('No confidentiality clause detected.');
	});

	it('omits the Parties/Key Dates sections when the profile has none', async () => {
		const result = await buildContractReport(
			baseContractRequest({ profile: baseContractProfile({ parties: [], dates: [] }) }),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		// "Parties: 0" still appears in the settings block (an accurate
		// count), but the PARTIES TABLE itself (party name/type columns)
		// should be absent — same for the Key Dates table.
		expect(text).not.toContain('Organization');
		expect(text).not.toContain('Individual');
		expect(text).not.toContain('Key Dates');
	});

	it('includes the full SHA-256 of the original bytes', async () => {
		const result = await buildContractReport(baseContractRequest(), fontBytesOverride);
		expect(result.sha256Full).toHaveLength(64);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain(result.sha256Full);
	});

	it('renders a prose note inline, under the clause it is anchored inside', async () => {
		const result = await buildContractReport(
			baseContractRequest({
				notes: [{ offset: 10, body: 'Push back on this indemnity scope.' }]
			}),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Push back on this indemnity scope.');
		expect(text).toContain('Note:');
		// The note (offset 10, inside c1's [0,100) range) should appear AFTER
		// "Indemnification" but BEFORE "Termination" — i.e. genuinely inline
		// under its own clause, not collected into a separate table.
		const noteIdx = text.indexOf('Push back on this indemnity scope.');
		const indemnIdx = text.indexOf('Indemnification');
		const terminationIdx = text.indexOf('Termination');
		expect(indemnIdx).toBeGreaterThanOrEqual(0);
		expect(noteIdx).toBeGreaterThan(indemnIdx);
		expect(noteIdx).toBeLessThan(terminationIdx);
	});

	it('includes a note count in settings and warns about unmatched notes', async () => {
		const result = await buildContractReport(
			baseContractRequest({
				notes: [
					{ offset: 10, body: 'Matched note.' },
					{ offset: 9999, body: 'Unmatched note (outside any clause range).' }
				]
			}),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Notes: 2');
		expect(text).toContain('Matched note.');
		expect(text).not.toContain('Unmatched note');
		expect(text).toMatch(/1 note could not be matched/);
	});
});

function baseDocumentNotesRequest(
	overrides: Partial<DocumentNotesBuildRequest> = {}
): DocumentNotesBuildRequest {
	const rows = buildDocumentNoteRows(
		[
			{ offset: 10, body: 'First note', author: 'You', createdAt: 1 },
			{ offset: 200, body: 'Second note', author: 'You', createdAt: 2 }
		],
		'word '.repeat(100),
		null
	);
	return {
		fileName: 'notes.txt',
		title: 'notes.txt — Document Notes Report',
		pageSize: 'Letter',
		generatedAtDisplay: '2024-01-01 12:00 PM',
		fileBytes: xlsxFixtureBytes,
		mode: 'excerpts',
		section: buildDocumentNoteSection(rows),
		...overrides
	} as DocumentNotesBuildRequest;
}

describe('buildDocumentNotesReport — end to end (pre-built section, no re-parse)', () => {
	it('renders the notes table in reading order', async () => {
		const result = await buildDocumentNotesReport(baseDocumentNotesRequest(), fontBytesOverride);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('First note');
		expect(text).toContain('Second note');
		const firstIdx = text.indexOf('First note');
		const secondIdx = text.indexOf('Second note');
		expect(firstIdx).toBeGreaterThanOrEqual(0);
		expect(secondIdx).toBeGreaterThan(firstIdx);
	});

	it('omits the Page column when no page count was supplied (txt/md/docx)', async () => {
		const result = await buildDocumentNotesReport(baseDocumentNotesRequest(), fontBytesOverride);
		const text = await extractAllText(result.pdfBytes);
		expect(text).not.toContain('Page (approx.)');
	});

	it('includes an approximate Page column when the source had a page count (PDF)', async () => {
		const rows = buildDocumentNoteRows(
			[{ offset: 0, body: 'Pinned on page one', author: 'You', createdAt: 1 }],
			'word '.repeat(100),
			4
		);
		const result = await buildDocumentNotesReport(
			baseDocumentNotesRequest({ section: buildDocumentNoteSection(rows) }),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Page (approx.)');
	});

	it('includes the note count in settings and the full SHA-256 of the original bytes', async () => {
		const result = await buildDocumentNotesReport(baseDocumentNotesRequest(), fontBytesOverride);
		expect(result.sha256Full).toHaveLength(64);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Notes: 2');
		expect(text).toContain(result.sha256Full);
	});
});

function fullModeRequest(
	documentText: string,
	notes: { offset: number; body: string; createdAt: number }[]
): DocumentNotesBuildRequest {
	const input = notes.map((n) => ({ ...n, author: 'You' }));
	return {
		fileName: 'notes.txt',
		title: 'notes.txt — Document Notes Report',
		pageSize: 'Letter',
		generatedAtDisplay: '2024-01-01 12:00 PM',
		fileBytes: xlsxFixtureBytes,
		mode: 'full',
		segments: buildDocumentSegments(documentText, input),
		noteList: buildNoteListEntries(input)
	};
}

async function pageCountOf(bytes: Uint8Array): Promise<number> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	return (await pdfjs.getDocument({ data: bytes }).promise).numPages;
}

describe('buildDocumentNotesReport — full-document mode', () => {
	const DOC = 'Alpha beta gamma delta.\n\nEpsilon zeta eta theta. Iota kappa lambda mu.';

	it('regenerates the whole document with a [n] tag at each pin and the notes listed first', async () => {
		const result = await buildDocumentNotesReport(
			fullModeRequest(DOC, [
				{ offset: 8, body: 'About beta.', createdAt: 1 },
				{ offset: 40, body: 'About theta.', createdAt: 2 }
			]),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		// Whole document text is present, not just excerpts.
		for (const word of ['Alpha', 'delta.', 'Epsilon', 'Iota', 'lambda', 'mu.']) {
			expect(text).toContain(word);
		}
		expect(text).toContain('[1]');
		expect(text).toContain('[2]');
		expect(text).toContain('Content: Full document, notes marked in place');
		// The notes list comes BEFORE the document body.
		expect(text.indexOf('About theta.')).toBeLessThan(text.indexOf('Alpha'));
		expect(text.indexOf('About beta.')).toBeLessThan(text.indexOf('Alpha'));
		expect(text).toContain('About beta.');
		expect(text).toContain('About theta.');
	});

	it('places the [n] tag right after the word the pin landed in', async () => {
		const result = await buildDocumentNotesReport(
			fullModeRequest(DOC, [{ offset: 8, body: 'x', createdAt: 1 }]), // inside "beta"
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		const compact = text.replace(/\s+/g, '');
		expect(compact).toContain('Alphabeta[1]gamma');
	});

	it('numbers tags by creation order, matching the on-screen pins', async () => {
		const result = await buildDocumentNotesReport(
			fullModeRequest(DOC, [
				{ offset: 40, body: 'created first', createdAt: 1 },
				{ offset: 8, body: 'created second', createdAt: 2 }
			]),
			fontBytesOverride
		);
		const compact = (await extractAllText(result.pdfBytes)).replace(/\s+/g, '');
		// The later-created note sits earlier in the text but keeps number 2.
		expect(compact).toContain('Alphabeta[2]gamma');
		// Offset 40 is inside "eta", so that tag snaps to just after the word.
		expect(compact).toContain('eta[1]theta.');
	});

	it('runs to many more pages than excerpts mode for a long document', async () => {
		const longDoc = 'The quick brown fox jumps over the lazy dog. '.repeat(1500);
		const notes = [{ offset: 100, body: 'a note', createdAt: 1 }];
		const full = await buildDocumentNotesReport(fullModeRequest(longDoc, notes), fontBytesOverride);
		const excerpts = await buildDocumentNotesReport(
			baseDocumentNotesRequest({
				section: buildDocumentNoteSection(
					buildDocumentNoteRows(notes.map((n) => ({ ...n, author: 'You' })), longDoc, null)
				)
			}),
			fontBytesOverride
		);
		expect(await pageCountOf(full.pdfBytes)).toBeGreaterThan(await pageCountOf(excerpts.pdfBytes));
	});

	it('keeps tags in the right place when the font replaces unsupported characters', async () => {
		const doc = 'Hello 日本語 world and more words here';
		const pin = doc.indexOf('world') + 2; // inside "world"
		const result = await buildDocumentNotesReport(
			fullModeRequest(doc, [{ offset: pin, body: 'n', createdAt: 1 }]),
			fontBytesOverride
		);
		expect(result.replacedCharacterCount).toBe(3);
		const compact = (await extractAllText(result.pdfBytes)).replace(/\s+/g, '');
		expect(compact).toContain('world[1]and');
	});

	it('shares one marker between notes pinned at the same spot', async () => {
		const result = await buildDocumentNotesReport(
			fullModeRequest(DOC, [
				{ offset: 8, body: 'one', createdAt: 1 },
				{ offset: 9, body: 'two', createdAt: 2 }
			]),
			fontBytesOverride
		);
		const compact = (await extractAllText(result.pdfBytes)).replace(/\s+/g, '');
		expect(compact).toContain('Alphabeta[1][2]gamma');
	});
});


// ── PDF overlay + DOCX images ─────────────────────────────────────────────

// 1x1 red PNG.
const TINY_PNG = Uint8Array.from(
	atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='),
	(c) => c.charCodeAt(0)
);

/** A 2-page PDF: page 1 has text + an embedded image, page 2 has text. */
async function sourcePdfBytes(): Promise<ArrayBuffer> {
	const { PDFDocument, StandardFonts } = await import('pdf-lib');
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const png = await doc.embedPng(TINY_PNG);
	const p1 = doc.addPage([612, 792]);
	p1.drawText('Alpha beta gamma', { x: 50, y: 700, size: 12, font });
	p1.drawImage(png, { x: 50, y: 500, width: 100, height: 100 });
	const p2 = doc.addPage([612, 792]);
	p2.drawText('delta epsilon', { x: 50, y: 700, size: 12, font });
	const out = await doc.save();
	return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

function overlayRequest(
	source: ArrayBuffer,
	overrides: Partial<Extract<DocumentNotesBuildRequest, { mode: 'pdf-overlay' }>> = {}
): DocumentNotesBuildRequest {
	const notes = [
		{ offset: 8, body: 'On page one.', author: 'You', createdAt: 1 },
		{ offset: 40, body: 'On page two.', author: 'You', createdAt: 2 }
	];
	return {
		fileName: 'src.pdf',
		title: 'src.pdf — Document Notes Report',
		pageSize: 'Letter',
		generatedAtDisplay: '2024-01-01 12:00 PM',
		fileBytes: source,
		mode: 'pdf-overlay',
		placements: [
			{ numbers: [1], pageNumber: 1, x: 90, y: 700, size: 12 },
			{ numbers: [2], pageNumber: 2, x: 100, y: null as unknown as number, size: 12 }
		],
		noteList: buildNoteListEntries(notes),
		segments: buildDocumentSegments('Alpha beta gamma delta epsilon', notes),
		...overrides
	} as DocumentNotesBuildRequest;
}

async function pageTexts(bytes: Uint8Array): Promise<string[]> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes }).promise;
	const out: string[] = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const content = await (await doc.getPage(i)).getTextContent();
		out.push(content.items.map((it) => ('str' in it ? (it.str as string) : '')).join(''));
	}
	return out;
}

describe('buildDocumentNotesReport — PDF overlay (original pages kept)', () => {
	// The source PDF has 2 pages. The notes pages go in FRONT of them, so the
	// original pages are always the LAST two pages of the output.
	const ORIGINAL_PAGES = 2;
	const split = (pages: string[]) => ({
		front: pages.slice(0, pages.length - ORIGINAL_PAGES),
		original: pages.slice(pages.length - ORIGINAL_PAGES)
	});

	it('puts the notes pages in front of the original pages', async () => {
		const src = await sourcePdfBytes();
		const result = await buildDocumentNotesReport(overlayRequest(src), fontBytesOverride);
		expect(result.fallback).toBeUndefined();
		const pages = await pageTexts(result.pdfBytes);
		expect(pages.length).toBeGreaterThan(ORIGINAL_PAGES);
		const { front, original } = split(pages);
		// The notes list and settings come FIRST.
		expect(front.length).toBeGreaterThanOrEqual(1);
		const head = front.join('\n');
		expect(head).toContain('On page one.');
		expect(head).toContain('On page two.');
		expect(head).toContain('Content: Original pages with notes marked in place');
		// The original page text is intact, after them, in order.
		expect(original[0]).toContain('Alpha beta gamma');
		expect(original[1]).toContain('delta epsilon');
		// And the notes text is NOT repeated on the original pages.
		expect(original.join('\n')).not.toContain('On page one.');
	});

	it('draws each [n] tag on the original page it belongs to', async () => {
		const src = await sourcePdfBytes();
		const result = await buildDocumentNotesReport(overlayRequest(src), fontBytesOverride);
		const { original } = split(await pageTexts(result.pdfBytes));
		expect(original[0]).toContain('[1]');
		expect(original[0]).not.toContain('[2]');
		expect(original[1]).toContain('[2]'); // page-level fallback tag (no y) still lands on page 2
	});

	it('lists the notes before the document in the text-reflow fallback too', async () => {
		const junk = new TextEncoder().encode('this is not a pdf').buffer as ArrayBuffer;
		const result = await buildDocumentNotesReport(overlayRequest(junk), fontBytesOverride);
		const text = await extractAllText(result.pdfBytes);
		expect(text.indexOf('On page one.')).toBeGreaterThanOrEqual(0);
		expect(text.indexOf('On page one.')).toBeLessThan(text.indexOf('Alpha'));
	});

	it('preserves the original page images', async () => {
		const src = await sourcePdfBytes();
		const result = await buildDocumentNotesReport(overlayRequest(src), fontBytesOverride);
		const { PDFDocument, PDFName } = await import('pdf-lib');
		const out = await PDFDocument.load(result.pdfBytes);
		const xobjects = out.getPages()[out.getPageCount() - 2].node.Resources()?.lookup(PDFName.of('XObject'));
		expect(xobjects).toBeTruthy();
		// at least one image XObject is still referenced from page 1
		const names = (xobjects as unknown as { keys(): unknown[] }).keys();
		expect(names.length).toBeGreaterThan(0);
	});

	it('stamps a footer on the front notes pages only, labelled "Notes i of N"', async () => {
		const src = await sourcePdfBytes();
		const result = await buildDocumentNotesReport(overlayRequest(src), fontBytesOverride);
		const { front, original } = split(await pageTexts(result.pdfBytes));
		// Original pages are untouched: no footer, no page label.
		for (const page of original) {
			expect(page).not.toContain('SHA-256');
			expect(page).not.toMatch(/Notes \d+ of \d+/);
			expect(page).not.toMatch(/Page \d+ of \d+/);
		}
		// Every front page is labelled with its own position among the notes pages,
		// so the original pages keep the numbers the reader counts them by.
		front.forEach((page, i) => {
			expect(page).toContain('SHA-256');
			expect(page).toContain(`Notes ${i + 1} of ${front.length}`);
			expect(page).not.toMatch(/Page \d+ of \d+/);
		});
	});

	it('inserts the front pages without changing the original pages', async () => {
		const src = await sourcePdfBytes();
		const result = await buildDocumentNotesReport(
			overlayRequest(src, { pageSize: 'A4' }),
			fontBytesOverride
		);
		const { PDFDocument } = await import('pdf-lib');
		const out = await PDFDocument.load(result.pdfBytes);
		// The original pages (612x792 in this fixture) sit at the end, unchanged.
		// The front pages use the REQUESTED page size, not the original's: this
		// request asks for A4, so they differ from the 612-wide originals.
		const pages = out.getPages();
		const tail = pages.slice(pages.length - ORIGINAL_PAGES);
		for (const p of tail) expect(p.getSize()).toEqual({ width: 612, height: 792 });
		expect(pages[0].getSize().width).toBeCloseTo(595.28, 1);
	});

	it('falls back to the text reflow, flagged, when the source PDF can\'t be opened', async () => {
		const junk = new TextEncoder().encode('this is not a pdf').buffer as ArrayBuffer;
		const result = await buildDocumentNotesReport(overlayRequest(junk), fontBytesOverride);
		expect(result.fallback).toBe('reflow');
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Alpha');
		expect(text).toContain('[1]');
		expect(text).toContain('(text only)');
	});
});

describe('buildDocumentNotesReport — images in the full-document flow (DOCX)', () => {
	const DOC = 'Before the picture.\n\n![]()\n\nAfter the picture.';

	function docxRequest(images: { format: 'png' | 'jpg' | null; bytes: Uint8Array | null }[]) {
		const input = [{ offset: 5, body: 'a note', author: 'You', createdAt: 1 }];
		return {
			fileName: 'd.docx',
			title: 'd.docx — Document Notes Report',
			pageSize: 'Letter',
			generatedAtDisplay: '2024-01-01 12:00 PM',
			fileBytes: xlsxFixtureBytes,
			mode: 'full',
			segments: buildDocumentSegments(DOC, input, { imageCount: images.length }),
			noteList: buildNoteListEntries(input),
			images
		} as DocumentNotesBuildRequest;
	}

	it('embeds the image into the generated PDF at its position', async () => {
		const result = await buildDocumentNotesReport(
			docxRequest([{ format: 'png', bytes: TINY_PNG }]),
			fontBytesOverride
		);
		const { PDFDocument, PDFName } = await import('pdf-lib');
		const out = await PDFDocument.load(result.pdfBytes);
		const xobjects = out.getPages()[out.getPageCount() - 2].node.Resources()?.lookup(PDFName.of('XObject'));
		expect(xobjects).toBeTruthy();
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('Before');
		expect(text).toContain('After');
		expect(text).not.toContain('![]()');
	});

	it('draws a placeholder for an image whose format could not be converted', async () => {
		const result = await buildDocumentNotesReport(
			docxRequest([{ format: null, bytes: null }]),
			fontBytesOverride
		);
		const text = await extractAllText(result.pdfBytes);
		expect(text).toContain('[image not supported]');
	});

	it('drops the tokens (no images, no stray markup) when the image count does not match', async () => {
		const result = await buildDocumentNotesReport(docxRequest([]), fontBytesOverride);
		const text = await extractAllText(result.pdfBytes);
		expect(text).not.toContain('![]()');
		expect(text).not.toContain('[image not supported]');
		expect(text).toContain('Before');
	});
});

describe('buildDocumentNotesReport — tag placement on rotated / cropped pages', () => {
	/** One page with the given rotation and optional crop box; returns the source bytes. */
	async function oddPage(rotation: 0 | 90 | 180 | 270, crop?: [number, number, number, number]) {
		const { PDFDocument, StandardFonts, degrees } = await import('pdf-lib');
		const doc = await PDFDocument.create();
		const font = await doc.embedFont(StandardFonts.Helvetica);
		const page = doc.addPage([600, 800]);
		page.drawText('content', { x: 100, y: 400, size: 12, font });
		if (crop) page.setCropBox(...crop);
		page.setRotation(degrees(rotation));
		const out = await doc.save();
		return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
	}

	/** Where pdf.js says the [1] tag text actually is, in DISPLAYED coordinates (0,0 = top-left). */
	async function displayedTagPosition(bytes: Uint8Array) {
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const doc = await pdfjs.getDocument({ data: bytes }).promise;
		const page = await doc.getPage(doc.numPages); // the original page is last: notes pages are in front
		const vp = page.getViewport({ scale: 1 });
		const content = await page.getTextContent();
		const tag = content.items.find((it) => 'str' in it && (it.str as string).includes('[1]')) as
			| { transform: number[]; width: number; height: number }
			| undefined;
		if (!tag) return null;
		// transform maps text space -> viewport via the viewport transform
		// viewport.transform is [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f
		const [a, b, c, d, e, f] = vp.transform as number[];
		const tx = tag.transform[4];
		const ty = tag.transform[5];
		const x = a * tx + c * ty + e;
		const y = b * tx + d * ty + f;
		return { x, y, width: vp.width, height: vp.height };
	}

	const place = (xFrac: number, yFrac: number) =>
		[
			{
				numbers: [1],
				pageNumber: 1,
				x: null,
				y: null,
				size: 0,
				fractions: { xFrac, yFrac, anchor: 'center' as const }
			}
		] as never;

	for (const rotation of [0, 90, 180, 270] as const) {
		it(`puts an exact click at the same displayed spot on a ${rotation} degree page`, async () => {
			const src = await oddPage(rotation);
			const result = await buildDocumentNotesReport(
				overlayRequest(src, { placements: place(0.25, 0.4), tagPlacement: 'exact' }),
				fontBytesOverride
			);
			const pos = await displayedTagPosition(result.pdfBytes);
			expect(pos).not.toBeNull();
			// The tag is centred on the click, so its text sits within ~a tag-width of it.
			expect(Math.abs(pos!.x / pos!.width - 0.25)).toBeLessThan(0.06);
			expect(Math.abs(pos!.y / pos!.height - 0.4)).toBeLessThan(0.06);
		});
	}

	it('places the tag inside the visible area of a cropped page', async () => {
		const src = await oddPage(0, [100, 200, 300, 400]); // visible 300x400 starting at (100,200)
		const result = await buildDocumentNotesReport(
			overlayRequest(src, { placements: place(0.5, 0.5), tagPlacement: 'exact' }),
			fontBytesOverride
		);
		const pos = await displayedTagPosition(result.pdfBytes);
		expect(pos).not.toBeNull();
		expect(pos!.width).toBeCloseTo(300, 0);
		expect(Math.abs(pos!.x / pos!.width - 0.5)).toBeLessThan(0.08);
		expect(Math.abs(pos!.y / pos!.height - 0.5)).toBeLessThan(0.08);
	});
});

describe('buildDocumentNotesReport — margin vs exact tag position (PDF)', () => {
	async function onePage(rotation: 0 | 90 | 180 | 270, crop?: [number, number, number, number]) {
		const { PDFDocument, StandardFonts, degrees } = await import('pdf-lib');
		const doc = await PDFDocument.create();
		const font = await doc.embedFont(StandardFonts.Helvetica);
		const page = doc.addPage([600, 800]);
		page.drawText('content', { x: 100, y: 400, size: 12, font });
		if (crop) page.setCropBox(...crop);
		page.setRotation(degrees(rotation));
		const out = await doc.save();
		return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
	}

	/** Displayed (top-left origin) position of every tag text on page 1, keyed by its label. */
	async function tagPositions(bytes: Uint8Array) {
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const pdf = await pdfjs.getDocument({ data: bytes }).promise;
		const page = await pdf.getPage(pdf.numPages); // the original page is last: notes pages are in front
		const vp = page.getViewport({ scale: 1 });
		const [a, b, c, d, e, f] = vp.transform as number[];
		const out: Record<string, { fx: number; fy: number; w: number }> = {};
		for (const it of (await page.getTextContent()).items) {
			if (!('str' in it) || !/^\[\d+\]/.test(it.str as string)) continue;
			const t = it as unknown as { str: string; transform: number[]; width: number };
			const x = a * t.transform[4] + c * t.transform[5] + e;
			const y = b * t.transform[4] + d * t.transform[5] + f;
			out[t.str] = { fx: x / vp.width, fy: y / vp.height, w: vp.width };
		}
		return out;
	}

	const tag = (n: number, xFrac: number, yFrac: number) => ({
		numbers: [n],
		pageNumber: 1,
		x: null,
		y: null,
		size: 0,
		fractions: { xFrac, yFrac, anchor: 'center' as const }
	});

	for (const rotation of [0, 90, 180, 270] as const) {
		it(`margin mode pins the tag to the left edge at the click's height on a ${rotation} degree page`, async () => {
			const src = await onePage(rotation);
			const result = await buildDocumentNotesReport(
				overlayRequest(src, {
					placements: [tag(1, 0.6, 0.4)] as never,
					tagPlacement: 'margin'
				}),
				fontBytesOverride
			);
			const pos = (await tagPositions(result.pdfBytes))['[1]'];
			expect(pos).toBeDefined();
			// Far left, even though the click was 60% across the page.
			expect(pos.fx).toBeLessThan(0.05);
			// Height is still the click's height.
			expect(Math.abs(pos.fy - 0.4)).toBeLessThan(0.05);
		});
	}

	it('exact is the default when no mode is given: the tag stays on the click', async () => {
		const src = await onePage(0);
		const result = await buildDocumentNotesReport(
			overlayRequest(src, { placements: [tag(1, 0.6, 0.4)] as never }),
			fontBytesOverride
		);
		const pos = (await tagPositions(result.pdfBytes))['[1]'];
		expect(pos).toBeDefined();
		expect(Math.abs(pos.fx - 0.6)).toBeLessThan(0.08);
		expect(Math.abs(pos.fy - 0.4)).toBeLessThan(0.05);
	});

	it('exact mode keeps the tag on the click', async () => {
		const src = await onePage(0);
		const result = await buildDocumentNotesReport(
			overlayRequest(src, { placements: [tag(1, 0.6, 0.4)] as never, tagPlacement: 'exact' }),
			fontBytesOverride
		);
		const pos = (await tagPositions(result.pdfBytes))['[1]'];
		expect(Math.abs(pos.fx - 0.6)).toBeLessThan(0.06);
		expect(Math.abs(pos.fy - 0.4)).toBeLessThan(0.06);
	});

	it('margin mode stays inside the visible area of a cropped page', async () => {
		const src = await onePage(0, [100, 200, 300, 400]);
		const result = await buildDocumentNotesReport(
			overlayRequest(src, { placements: [tag(1, 0.7, 0.5)] as never, tagPlacement: 'margin' }),
			fontBytesOverride
		);
		const pos = (await tagPositions(result.pdfBytes))['[1]'];
		expect(pos.w).toBeCloseTo(300, 0);
		expect(pos.fx).toBeGreaterThanOrEqual(0);
		expect(pos.fx).toBeLessThan(0.05);
		expect(Math.abs(pos.fy - 0.5)).toBeLessThan(0.05);
	});

	it('margin mode nudges tags at nearly the same height apart instead of stacking them', async () => {
		const src = await onePage(0);
		const result = await buildDocumentNotesReport(
			overlayRequest(src, {
				placements: [tag(1, 0.2, 0.4), tag(2, 0.8, 0.401), tag(3, 0.5, 0.4005)] as never,
				tagPlacement: 'margin'
			}),
			fontBytesOverride
		);
		const pos = await tagPositions(result.pdfBytes);
		const ys = [pos['[1]'].fy, pos['[2]'].fy, pos['[3]'].fy].sort((p, q) => p - q);
		// 800pt page: a 7pt tag is ~10pt tall = 0.0125 of the page; each gap must clear that.
		expect(ys[1] - ys[0]).toBeGreaterThan(0.011);
		expect(ys[2] - ys[1]).toBeGreaterThan(0.011);
	});

	it('margin mode leaves tags with no resolvable height in the top margin, as before', async () => {
		const src = await onePage(0);
		const result = await buildDocumentNotesReport(
			overlayRequest(src, {
				placements: [{ numbers: [1], pageNumber: 1, x: null, y: null, size: 0 }] as never,
				tagPlacement: 'margin'
			}),
			fontBytesOverride
		);
		const pos = (await tagPositions(result.pdfBytes))['[1]'];
		expect(pos.fy).toBeLessThan(0.05);
	});
});
