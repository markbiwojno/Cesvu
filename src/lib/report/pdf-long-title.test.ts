/**
 * A long filename in a report title (no spaces to wrap on) used to run off the
 * right edge of the page, and the same name in the footer could run into the
 * "Page X of Y" label. These tests render real PDFs with a very long filename
 * through every report type that draws a title, then check the POSITION of
 * every drawn text item. Extracting the text isn't enough, because text drawn
 * off the page is still extracted.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	buildReportPdf,
	buildColumnVisualPdf,
	buildDocumentNotesPdf,
	buildPdfNotesOverlay,
	type ReportPdfInput,
	type ColumnVisualPdfInput
} from './pdf-writer.js';

const here = dirname(fileURLToPath(import.meta.url));
let fonts: { regular: Uint8Array; bold: Uint8Array };

beforeAll(() => {
	fonts = {
		regular: new Uint8Array(readFileSync(join(here, 'fonts/NotoSans-Regular.ttf'))),
		bold: new Uint8Array(readFileSync(join(here, 'fonts/NotoSans-Bold.ttf')))
	};
});

const LONG_NAME = 'Employment-Sample-Agreement-for-Home-Care-Workers.flat.docx';
const VERY_LONG_NAME = `${'Quarterly-Workforce-Compliance-Review-'.repeat(6)}final.docx`;
const MARGIN = 36;
const TINY_PNG = Uint8Array.from(
	atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='),
	(c) => c.charCodeAt(0)
);

interface DrawnItem {
	str: string;
	left: number;
	right: number;
	baseline: number;
	page: number;
	pageWidth: number;
}

/** Every drawn text item with its horizontal extent and baseline (PDF coordinates). */
async function drawnItems(bytes: Uint8Array): Promise<DrawnItem[]> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes }).promise;
	const out: DrawnItem[] = [];
	for (let p = 1; p <= doc.numPages; p++) {
		const page = await doc.getPage(p);
		const pageWidth = page.getViewport({ scale: 1 }).width;
		for (const it of (await page.getTextContent()).items) {
			if (!('str' in it) || (it.str as string).trim() === '') continue;
			const t = it as unknown as { str: string; transform: number[]; width: number };
			out.push({
				str: t.str,
				left: t.transform[4],
				right: t.transform[4] + t.width,
				baseline: t.transform[5],
				page: p,
				pageWidth
			});
		}
	}
	return out;
}

/** Fails if any drawn text sits outside the page's left/right margins. */
function expectInsideMargins(items: DrawnItem[]) {
	expect(items.length).toBeGreaterThan(0);
	for (const it of items) {
		expect(it.left, `"${it.str}" starts left of the margin`).toBeGreaterThanOrEqual(MARGIN - 1);
		expect(it.right, `"${it.str}" runs past the right margin`).toBeLessThanOrEqual(
			it.pageWidth - MARGIN + 1
		);
	}
}

function tableInput(fileName: string): ReportPdfInput {
	return {
		title: `${fileName} \u2014 Summary Report`,
		fileName,
		generatedAtDisplay: '2024-01-01 12:00 UTC',
		sha256Full: 'a'.repeat(64),
		settingsLines: ['Group by: Region'],
		kpiLines: ['Groups: 2'],
		warnings: [],
		pageSize: 'A4',
		sections: [
			{
				heading: 'Detail',
				columns: ['Region', 'Amount'],
				columnSamples: [['East'], ['100']],
				lines: [{ kind: 'data', cells: ['East', '100'] }]
			}
		]
	};
}

describe('long filename: table reports', () => {
	it('keeps a wrapped title and the footer inside the margins', async () => {
		const { bytes } = await buildReportPdf(tableInput(LONG_NAME), fonts);
		expectInsideMargins(await drawnItems(bytes));
	});

	it('wraps the title over several lines instead of one overflowing line', async () => {
		const { bytes } = await buildReportPdf(tableInput(LONG_NAME), fonts);
		const items = (await drawnItems(bytes)).filter((i) => i.page === 1 && i.baseline > 700);
		expect(new Set(items.map((i) => Math.round(i.baseline))).size).toBeGreaterThan(1);
	});

	it('starts the settings block below the last title line (no overlap)', async () => {
		const { bytes } = await buildReportPdf(tableInput(LONG_NAME), fonts);
		const items = (await drawnItems(bytes)).filter((i) => i.page === 1);
		const settings = items.find((i) => i.str.startsWith('Settings'))!;
		const above = items.filter((i) => i.baseline > settings.baseline);
		const lowestTitle = Math.min(...above.map((i) => i.baseline));
		// "Settings" is 10pt; its baseline must clear the lowest 16pt title line.
		expect(settings.baseline).toBeLessThan(lowestTitle - 10);
	});

	it('copes with a pathologically long name (capped, still inside the margins)', async () => {
		const { bytes } = await buildReportPdf(tableInput(VERY_LONG_NAME), fonts);
		expectInsideMargins(await drawnItems(bytes));
	});

	it('draws a short title on one line, as before', async () => {
		const { bytes } = await buildReportPdf(
			{ ...tableInput('data.xlsx'), title: 'data.xlsx \u2014 Summary Report' },
			fonts
		);
		const items = (await drawnItems(bytes)).filter((i) => i.page === 1 && i.baseline > 780);
		expect(new Set(items.map((i) => Math.round(i.baseline))).size).toBe(1);
	});
});

describe('long filename: footer never collides with the page label', () => {
	it('shortens the filename so it ends before "Page 1 of 1"', async () => {
		const { bytes } = await buildReportPdf(tableInput(VERY_LONG_NAME), fonts);
		const items = (await drawnItems(bytes)).filter((i) => i.page === 1 && i.baseline < MARGIN + 30);
		const label = items.find((i) => /^Page \d+ of \d+$/.test(i.str))!;
		expect(label).toBeDefined();
		// Only the label's own line matters: the credit and disclaimer sit on the line below it.
		for (const piece of items.filter((i) => i !== label && Math.abs(i.baseline - label.baseline) < 2)) expect(piece.right).toBeLessThan(label.left);
	});

	it('keeps the credit on its own line, below the label and inside the margin', async () => {
		const { bytes } = await buildReportPdf(tableInput(VERY_LONG_NAME), fonts);
		const items = (await drawnItems(bytes)).filter((i) => i.page === 1 && i.baseline < MARGIN + 30);
		const label = items.find((i) => /^Page \d+ of \d+$/.test(i.str))!;
		const credit = items.find((i) => i.str.includes('Generated with Cesvu'))!;
		expect(credit).toBeDefined();
		expect(credit.baseline).toBeLessThan(label.baseline - 5);
		expect(credit.right).toBeLessThanOrEqual(label.right + 0.5);
	});

	it('still shows the hash and timestamp in full when the filename is shortened', async () => {
		const { bytes } = await buildReportPdf(tableInput(VERY_LONG_NAME), fonts);
		const footer = (await drawnItems(bytes))
			.filter((i) => i.page === 1 && i.baseline < MARGIN + 30)
			.map((i) => i.str)
			.join('');
		expect(footer).toContain('SHA-256 ' + 'a'.repeat(64));
		expect(footer).toContain('Generated 2024-01-01 12:00 UTC');
		expect(footer).toContain('\u2026');
	});
});

describe('long filename: Column Visual report', () => {
	const input = (fileName: string): ColumnVisualPdfInput => ({
		title: `${fileName} \u2014 Column Visual Analysis`,
		fileName,
		generatedAtDisplay: '2024-01-01 12:00 UTC',
		sha256Full: 'b'.repeat(64),
		pageSize: 'A4',
		columns: [
			{
				column: 'A',
				title: 'A',
				chartPng: TINY_PNG,
				chartWidth: 640,
				chartHeight: 300,
				statSummary: 'stats for A'
			}
		]
	});

	it('keeps the title and footer inside the margins', async () => {
		const { bytes } = await buildColumnVisualPdf(input(LONG_NAME), fonts);
		expectInsideMargins(await drawnItems(bytes));
	});

	it('survives a pathologically long name too', async () => {
		const { bytes } = await buildColumnVisualPdf(input(VERY_LONG_NAME), fonts);
		expectInsideMargins(await drawnItems(bytes));
	});
});

describe('long filename: Document Notes reports', () => {
	const notes = [{ number: 1, body: 'A note.', meta: 'You \u00b7 now' }];

	it('text-reflow report: title and footer stay inside the margins', async () => {
		const { bytes } = await buildDocumentNotesPdf(
			{
				title: `${LONG_NAME} \u2014 Document Notes Report`,
				fileName: LONG_NAME,
				generatedAtDisplay: '2024-01-01 12:00 UTC',
				sha256Full: 'c'.repeat(64),
				settingsLines: ['Notes: 1', 'Content: Full document, notes marked in place'],
				pageSize: 'A4',
				segments: [{ kind: 'text', text: 'Some document text.' }],
				notes
			},
			fonts
		);
		const items = await drawnItems(bytes);
		expectInsideMargins(items);
		// The Notes list starts below the wrapped title (no overlap).
		const heading = items.find((i) => i.str === 'Notes' && i.page === 1)!;
		const title = items.filter((i) => i.page === 1 && i.baseline > heading.baseline && i.baseline > 700);
		expect(new Set(title.map((i) => Math.round(i.baseline))).size).toBeGreaterThan(1);
	});

	it('PDF-overlay report: the front notes pages keep title and footer inside the margins', async () => {
		const { PDFDocument } = await import('pdf-lib');
		const src = await PDFDocument.create();
		src.addPage([612, 792]);
		const sourceBytes = await src.save();
		const { bytes, frontPageCount } = await buildPdfNotesOverlay(
			{
				title: `${LONG_NAME} \u2014 Document Notes Report`,
				fileName: LONG_NAME,
				generatedAtDisplay: '2024-01-01 12:00 UTC',
				sha256Full: 'd'.repeat(64),
				settingsLines: ['Notes: 1'],
				pageSize: 'A4',
				sourceBytes,
				placements: [],
				notes
			},
			fonts
		);
		const front = (await drawnItems(bytes)).filter((i) => i.page <= frontPageCount);
		expectInsideMargins(front);
		// Footer label is the "Notes i of N" one, and the filename ends before it.
		const foot = front.filter((i) => i.baseline < MARGIN + 30);
		const label = foot.find((i) => /^Notes \d+ of \d+$/.test(i.str))!;
		expect(label).toBeDefined();
		for (const piece of foot.filter((i) => i !== label && Math.abs(i.baseline - label.baseline) < 2)) expect(piece.right).toBeLessThan(label.left);
	});
});
