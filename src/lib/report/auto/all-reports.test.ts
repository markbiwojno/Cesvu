/**
* Every report, from the supplied workbooks (skipped with a message when the sample folder
* is missing): each file is detected as its own report and no other, every report builds a
* PDF, the locked content survives with every optional section off, and orientation,
* currency and the as-of date behave. Nothing here imports a per-report calculation.
*/

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { detectWorkbook } from './detect.js';
import { REPORT_DEFINITIONS, REPORT_IDS, REPORT_TITLES, type ReportId } from './catalog.js';
import { generateReport } from './generate.js';
import { REPORT_MODULES } from './modules.js';
import { analyzeSheet } from './analyze.js';

// Each test builds up to ten real PDFs; the 5 s default is too tight when the machine is busy.
vi.setConfig({ testTimeout: 60000 });

const DIR = process.env.CESVU_SAMPLE_WORKBOOKS ?? 'C:/Users/mark/Desktop/excel templates';
const HAVE = existsSync(DIR);
const suite = HAVE ? describe : describe.skip;
if (!HAVE) console.warn('[auto-report] Sample workbook folder not found (' + DIR + '): the all-reports tests are skipped.');

const here = dirname(fileURLToPath(import.meta.url));
const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

const FILES: Record<ReportId, string> = {
	financial: 'financial report.xlsx',
	'sales-performance': 'sales performance.xlsx',
	inventory: 'inventory report.xlsx',
	payroll: 'employee payroll.xlsx',
	'project-status': 'project status.xlsx',
	'business-kpi': 'business kpi.xlsx',
	'accounts-receivable': 'accounts recieveable.xlsx',
	'accounts-payable': 'accounts payable.xlsx',
	production: 'production report.xlsx',
	customer: 'customer report.xlsx'
};

async function pdfText(bytes: Uint8Array): Promise<string> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	let out = '';
	for (let p = 1; p <= doc.numPages; p++) out += (await (await doc.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ') + ' ';
	return out.replace(/\s+/g, ' ');
}

const OFF = { executiveSummary: false, charts: false, tables: false, observations: false, dataQuality: false };

describe('the registry', () => {
	it('has a definition and a module for each of the ten categories', () => {
		expect(REPORT_IDS).toHaveLength(10);
		expect(REPORT_DEFINITIONS.map((d) => d.id).sort()).toEqual([...REPORT_IDS].sort());
		expect(Object.keys(REPORT_MODULES).sort()).toEqual([...REPORT_IDS].sort());
		for (const id of REPORT_IDS) expect(REPORT_MODULES[id].id).toBe(id);
	});
});

suite('all ten supplied workbooks', () => {
	let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };
	beforeAll(() => {
		fonts = { regular: ab(readFileSync(join(here, '../fonts/NotoSans-Regular.ttf'))), bold: ab(readFileSync(join(here, '../fonts/NotoSans-Bold.ttf'))) };
	});
	const sheetOf = (id: ReportId) => readWorkbookData(XLSX, new Uint8Array(readFileSync(join(DIR, FILES[id])))).sheets[0];

	it('detects each file as its own report at Ready, and as no other report', () => {
		for (const id of REPORT_IDS) {
			const wb = readWorkbookData(XLSX, new Uint8Array(readFileSync(join(DIR, FILES[id]))));
			const res = detectWorkbook(wb, REPORT_DEFINITIONS);
			const ready = res.filter((r) => r.status === 'ready').map((r) => r.reportId);
			expect(ready, FILES[id]).toEqual([id]);
			const others = res.filter((r) => r.reportId !== id);
			expect(Math.max(...others.map((r) => r.score)), FILES[id] + ': best other score').toBeLessThan(60);
		}
	});

	for (const id of REPORT_IDS) {
		it('builds the ' + REPORT_TITLES[id] + ', and keeps the locked content with every optional section off', async () => {
			const full = await generateReport({ reportId: id, sheet: sheetOf(id), fileName: FILES[id], sha256Full: 'c'.repeat(64), generatedAtDisplay: '2026-12-31 09:00', settings: {} }, fonts);
			expect(full.pageCount).toBeGreaterThanOrEqual(2);
			expect(full.replacedCharacterCount).toBe(0);
			const bare = await generateReport({ reportId: id, sheet: sheetOf(id), fileName: FILES[id], sha256Full: 'c'.repeat(64), generatedAtDisplay: '2026-12-31 09:00', settings: { sections: OFF } }, fonts);
			const t = await pdfText(bare.pdfBytes);
			for (const s of [REPORT_TITLES[id], 'Source file', FILES[id], 'Worksheet', 'Sheet1', 'Reporting period', 'Currency', 'USD', 'Generated', 'File SHA-256', 'c'.repeat(64), 'Key figures', 'Page 1 of ' + bare.pageCount]) expect(t, id + ' / ' + s).toContain(s);
			for (const s of ['Executive summary', 'Observations and insights', 'Data quality assessment']) expect(t, id + ' should drop ' + s).not.toContain(s);
			expect(bare.pageCount).toBeLessThanOrEqual(full.pageCount);
		});
	}

	it('puts the as-of date on the cover of every report that uses one', async () => {
		for (const id of ['accounts-receivable', 'accounts-payable', 'project-status'] as const) {
			const r = await generateReport({ reportId: id, sheet: sheetOf(id), fileName: FILES[id], sha256Full: 'c'.repeat(64), generatedAtDisplay: 'now', settings: { sections: OFF } }, fonts);
			const t = await pdfText(r.pdfBytes);
			expect(t, id).toContain('As-of date');
			expect(t, id).toContain('default: latest');
			const chosen = await generateReport({ reportId: id, sheet: sheetOf(id), fileName: FILES[id], sha256Full: 'c'.repeat(64), generatedAtDisplay: 'now', settings: { sections: OFF, asOf: Date.UTC(2026, 10, 15) } }, fonts);
			const t2 = await pdfText(chosen.pdfBytes);
			expect(t2, id).toContain('As-of date 2026-11-15 (chosen by the user)');
		}
	});

	it('changes the figures when the as-of date changes (aging and overdue use due dates)', () => {
		const early = analyzeSheet(sheetOf('accounts-payable'), 'accounts-payable', { settings: { currency: 'USD', asOf: Date.UTC(2026, 9, 1) } });
		const late = analyzeSheet(sheetOf('accounts-payable'), 'accounts-payable', { settings: { currency: 'USD', asOf: Date.UTC(2026, 11, 31) } });
		const overdue = (p: typeof early) => p.figures.find((f) => f.label.startsWith('Overdue'))!.value;
		expect(overdue(early)).not.toBe(overdue(late));
	});

	it('draws landscape pages and another currency for every report', async () => {
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		for (const id of REPORT_IDS) {
			const r = await generateReport({ reportId: id, sheet: sheetOf(id), fileName: FILES[id], sha256Full: 'c'.repeat(64), generatedAtDisplay: 'now', settings: { orientation: 'landscape', currency: 'EUR' } }, fonts);
			const v = (await (await pdfjs.getDocument({ data: r.pdfBytes.slice() }).promise).getPage(1)).getViewport({ scale: 1 });
			expect(v.width, id).toBeGreaterThan(v.height);
			const t = await pdfText(r.pdfBytes);
			expect(t, id).toContain('EUR');
			expect(t, id).not.toContain('$');
		}
	});

	it('is repeatable: the same input gives the same PDF bytes for every report', async () => {
		for (const id of REPORT_IDS) {
			const make = () => generateReport({ reportId: id, sheet: sheetOf(id), fileName: FILES[id], sha256Full: 'c'.repeat(64), generatedAtDisplay: 'now', settings: {} }, fonts);
			const [a, b] = [await make(), await make()];
			expect(Buffer.from(a.pdfBytes).equals(Buffer.from(b.pdfBytes)), id).toBe(true);
		}
	}, 60000);
});
