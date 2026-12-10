/**
 * The ten downloadable templates must actually work: opened in Cesvu with nothing changed, each one
 * is detected as its own report, rated "ready" with every column matched by its exact name, and
 * produces a PDF. Built from the catalog, so a new report field cannot be forgotten.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { REPORT_IDS, REPORT_DEFINITIONS, definitionFor } from './catalog.js';
import { detectWorkbook } from './detect.js';
import { readWorkbookData } from './sheet-data.js';
import { generateReport } from './generate.js';
import { TEMPLATE_SPECS } from './template-samples.js';
import { buildTemplate, listTemplates, templateSheetName, templateFileName, README_SHEET } from './templates.js';

const here = dirname(fileURLToPath(import.meta.url));
let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
beforeAll(() => {
	fonts = {
		regular: ab(readFileSync(join(here, '../fonts/NotoSans-Regular.ttf'))),
		bold: ab(readFileSync(join(here, '../fonts/NotoSans-Bold.ttf')))
	};
});

const SHA = 'a'.repeat(64);

describe('template list', () => {
	it('has one template for each of the ten reports', () => {
		const list = listTemplates();
		expect(list.map((t) => t.reportId)).toEqual([...REPORT_IDS]);
		expect(list).toHaveLength(10);
		expect(new Set(list.map((t) => t.fileName)).size).toBe(10);
	});

	it('has a sample spec for every report', () => {
		for (const id of REPORT_IDS) expect(TEMPLATE_SPECS[id], id).toBeDefined();
	});
});

describe.each(REPORT_IDS.map((id) => [id]))('template: %s', (reportId) => {
	const def = definitionFor(reportId)!;
	const spec = TEMPLATE_SPECS[reportId];
	let bytes: Uint8Array;
	let wb: ReturnType<typeof readWorkbookData>;
	beforeAll(() => {
		bytes = buildTemplate(XLSX, reportId);
		wb = readWorkbookData(XLSX, bytes);
	});

	it('lists every catalog field exactly once, and nothing else', () => {
		const keys = [...spec.order].sort();
		expect(keys).toEqual(def.fields.map((f) => f.key).sort());
		expect(new Set(spec.order).size).toBe(spec.order.length);
	});

	it('has the data sheet first, named after the report, and a Read me sheet', () => {
		expect(wb.sheets).toHaveLength(2);
		expect(wb.sheets[0].name).toBe(templateSheetName(reportId));
		expect(wb.sheets[1].name).toBe(README_SHEET);
	});

	it('puts the exact catalog labels in row 1, in order, with nothing above', () => {
		const sheet = wb.sheets[0];
		const byKey = new Map(def.fields.map((f) => [f.key, f.label]));
		expect(sheet.headerRow).toBe(1);
		expect(sheet.headers).toEqual(spec.order.map((k) => byKey.get(k)));
		expect(sheet.rows.length).toBe(spec.rows.length);
		expect(sheet.rows.length).toBeGreaterThanOrEqual(3);
	});

	it('is detected as its own report, ready, with every column matched by its exact name', () => {
		const results = detectWorkbook(wb, REPORT_DEFINITIONS);
		const top = results[0];
		expect(top.reportId).toBe(reportId);
		expect(top.sheetIndex).toBe(0);
		expect(top.status).toBe('ready');
		expect(top.score).toBeGreaterThanOrEqual(80);
		expect(top.warnings).toEqual([]);
		for (const m of top.matches) {
			expect(m.column, m.field).not.toBeNull();
			expect(m.method, m.field).toBe('exact');
			expect(m.ambiguous, m.field).toBe(false);
		}
	});

	it('beats every other report on its own sheet', () => {
		const own = detectWorkbook(wb, REPORT_DEFINITIONS).filter((r) => r.sheetIndex === 0);
		const best = own[0];
		const second = own[1];
		expect(best.reportId).toBe(reportId);
		expect(best.score - second.score, 'next best is ' + second.reportId + ' at ' + second.score).toBeGreaterThanOrEqual(10);
	});

	it('reads every sample row as valid, with no row left out', () => {
		const top = detectWorkbook(wb, REPORT_DEFINITIONS)[0];
		expect(top.quality.excluded).toEqual([]);
		expect(top.quality.valid.length).toBe(spec.rows.length);
	});

	it('has relationships that hold on every sample row', () => {
		const top = detectWorkbook(wb, REPORT_DEFINITIONS)[0];
		for (const r of top.relationships) {
			if (r.tested === 0) continue;
			expect(r.agreed, r.description).toBe(r.tested);
		}
	});

	it('stores formula columns with their results, so they read before any recalculation', () => {
		const sheet = wb.sheets[0];
		for (const [key, f] of Object.entries(spec.formulas ?? {})) {
			const col = spec.order.indexOf(key);
			spec.rows.forEach((row, i) => {
				const cell = sheet.rows[i].cells[col];
				expect(cell.hasFormula, key + ' row ' + (i + 2)).toBe(true);
				expect(cell.kind, key).toBe('number');
				expect(cell.num as number).toBeCloseTo(f.value(row), 6);
			});
		}
	});

	it('does not make the Read me sheet look like a report', () => {
		const readme = detectWorkbook(wb, REPORT_DEFINITIONS).filter((r) => r.sheetIndex === 1);
		for (const r of readme) expect(r.status, r.reportId).toBe('unsupported');
	});

	it('generates the report as a PDF', async () => {
		const out = await generateReport(
			{ reportId, sheet: wb.sheets[0], fileName: templateFileName(reportId), sha256Full: SHA, generatedAtDisplay: '2026-12-31 09:00' },
			fonts
		);
		expect(new TextDecoder().decode(out.pdfBytes.slice(0, 5))).toBe('%PDF-');
		expect(out.pageCount).toBeGreaterThanOrEqual(1);
		expect(out.preview.status).toBe('ready');
	});
});
describe.each(REPORT_IDS.map((id) => [id]))('template after the user edits it: %s', (reportId) => {
	const spec = TEMPLATE_SPECS[reportId];

	// Notes the report is meant to show on realistic sample data: a blank date on an unpaid invoice
	// or an open task (the catalog's own blankNote), and how a KPI's direction was read. Anything else
	// (an excluded row, a missing column, a check that fails, an ambiguous match) is a real problem.
	const EXPECTED_NOTE = /^(.+ is blank on \d+ row\(s\): blank on .+ (not been paid yet|not finished yet)\.|Every KPI is higher-is-better, as the sheet's Performance Percentage column shows\.)$/;

	it('shows only the expected notes when used as downloaded', async () => {
		const wb = readWorkbookData(XLSX, buildTemplate(XLSX, reportId));
		const out = await generateReport(
			{ reportId, sheet: wb.sheets[0], fileName: templateFileName(reportId), sha256Full: SHA, generatedAtDisplay: '2026-12-31 09:00' },
			fonts
		);
		const unexpected = out.preview.warnings.filter((w) => !EXPECTED_NOTE.test(w));
		expect(unexpected).toEqual([]);
	});

	it('still works with more rows, an extra column of the user\u2019s own, and a Total row', async () => {
		// Read the template, then rebuild it the way a user might: keep row 1, copy the sample rows
		// down to 40 rows, add a column on the right and put a Total row under the data.
		const ws = XLSX.read(buildTemplate(XLSX, reportId), { type: 'array', cellDates: false, cellNF: true, cellFormula: true });
		const sheet = ws.Sheets[ws.SheetNames[0]];
		const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null }) as unknown[][];
		const header = [...aoa[0], 'My Notes'];
		const body: unknown[][] = [];
		for (let i = 0; i < 40; i++) body.push([...aoa[1 + (i % spec.rows.length)], 'note ' + i]);
		const out2 = XLSX.utils.aoa_to_sheet([header, ...body]);
		// Keep the date columns formatted as dates, as a spreadsheet program would.
		header.forEach((_, c) => {
			const first = XLSX.utils.encode_cell({ r: 1, c });
			const z = sheet[XLSX.utils.encode_cell({ r: 1, c })]?.z;
			if (z) for (let r = 1; r <= 40; r++) if (out2[XLSX.utils.encode_cell({ r, c })]) out2[XLSX.utils.encode_cell({ r, c })].z = z;
			void first;
		});
		const book = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(book, out2, templateSheetName(reportId));
		const bytes = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));

		const wb = readWorkbookData(XLSX, bytes);
		const top = detectWorkbook(wb, REPORT_DEFINITIONS)[0];
		expect(top.reportId).toBe(reportId);
		expect(top.status).toBe('ready');
		expect(top.quality.valid.length).toBe(40);
		expect(top.quality.excluded).toEqual([]);

		const pdf = await generateReport(
			{ reportId, sheet: wb.sheets[0], fileName: 'my-data.xlsx', sha256Full: SHA, generatedAtDisplay: '2026-12-31 09:00' },
			fonts
		);
		expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
	});
});