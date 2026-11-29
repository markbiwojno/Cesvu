/**
 * src/lib/report/pdf-writer.ts — renders a {@link ReportPdfInput} into real,
 * selectable-text PDF bytes using pdf-lib + a bundled Noto Sans font.
 *
 * Deliberately knows NOTHING about xlsx, SheetJS cell formats, or the
 * Summary-report grouping math — report-worker.ts does all of that and
 * hands this module plain strings to lay out. This keeps pdf-writer.ts
 * reusable for the future Batch/Data-Review report types (req. #8).
 *
 * FONT: embeds Noto Sans (Latin/Greek/Cyrillic/Vietnamese coverage; NOT
 * CJK/Arabic — see font-coverage.ts) with `subset: false` and a fixed
 * `customName`, per the "never use StandardFonts, no subset:true" decision —
 * pdf-lib does not subset by default, and `subset: true` has known silent
 * glyph-loss bugs in some versions. Any character the font can't render is
 * replaced with '?' via sanitizeForFont() rather than letting pdf-lib throw.
 *
 * DETERMINISM: PDF metadata (creation/modification dates) are pinned to a
 * fixed constant, not `new Date()`, so two runs over the same input produce
 * metadata-identical PDFs even though the visible footer timestamp (which
 * IS real, per requirement) differs run to run.
 */

import { PDFDocument, rgb, degrees, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { buildCoverageSet, sanitizeForFont } from './font-coverage.js';
import {
	wrapText,
	wrapTitle,
	truncateToWidth,
	computeColumnWidths,
	shrinkColumnsToFit
} from './pdf-layout.js';
import {
	pdfPointFromFractions,
	userToDisplayFractions,
	type PageBox
} from './pdf-viewer-geometry.js';

// Fixed PDF metadata dates (deterministic across runs). Arbitrary fixed
// instant — NOT "now" — chosen as the app's own epoch-ish reference point.
const FIXED_METADATA_DATE = new Date('2024-01-01T00:00:00.000Z');

export const PAGE_SIZES = {
	Letter: [612, 792] as [number, number],
	A4: [595.28, 841.89] as [number, number]
};

const MARGIN = 36; // 0.5in
const TITLE_SIZE = 16;
const SECTION_SIZE = 10;
const BODY_SIZE = 9;
const FOOTER_SIZE = 7;
const LINE_GAP = 3;
const CELL_PADDING = 4;
const MIN_COL_WIDTH = 40;
const MAX_COL_WIDTH = 220;

export type ReportLine =
	| { kind: 'group-header'; label: string }
	| { kind: 'data'; cells: string[]; cellColors?: (string | null)[] }
	| { kind: 'subtotal'; cells: string[] }
	| { kind: 'grand-total'; cells: string[] };

/**
 * One table within the report, with its own repeating column header. The
 * Summary report ships up to two: a "Group summary" table (one row per
 * group, per req. #7) and a "Detail" table (every row) — "Summary only"
 * mode omits the second. Starts on a fresh page from the previous section.
 */
export interface ReportTableSection {
	/** Drawn as a bold heading above the table, e.g. "Group summary". */
	heading?: string;
	columns: string[];
	/** Sample display values per column, used only to size columns. */
	columnSamples: string[][];
	lines: ReportLine[];
}

export interface ReportPdfInput {
	title: string;
	fileName: string;
	generatedAtDisplay: string;
	/** Full lowercase hex SHA-256 of the ORIGINAL file bytes. */
	sha256Full: string;
	settingsLines: string[];
	kpiLines: string[];
	warnings: string[];
	pageSize: 'Letter' | 'A4';
	sections: ReportTableSection[];
}

export interface ReportPdfResult {
	bytes: Uint8Array;
	/** Count of characters the embedded font couldn't render (req. #2). */
	replacedCharacterCount: number;
	/** True if auto-landscape kicked in because columns were too wide. */
	landscape: boolean;
}

interface EmbeddedFonts {
	regular: PDFFont;
	bold: PDFFont;
	coverage: Set<number>;
}

async function embedReportFonts(
	doc: PDFDocument,
	regularBytes: ArrayBuffer | Uint8Array,
	boldBytes: ArrayBuffer | Uint8Array
): Promise<EmbeddedFonts> {
	doc.registerFontkit(fontkit);
	const regular = await doc.embedFont(regularBytes, { subset: false, customName: 'NotoSans' });
	const bold = await doc.embedFont(boldBytes, { subset: false, customName: 'NotoSans-Bold' });
	const coverage = buildCoverageSet({ characterSet: regular.getCharacterSet() });
	return { regular, bold, coverage };
}

/** Sanitize + count replacements across every string this input carries. */
function sanitizeInput(
	input: ReportPdfInput,
	coverage: Set<number>
): { input: ReportPdfInput; replacedCount: number } {
	let replacedCount = 0;
	const s = (text: string): string => {
		const r = sanitizeForFont(text, coverage);
		replacedCount += r.replacedCount;
		return r.text;
	};
	const sArr = (arr: string[]): string[] => arr.map(s);
	const sanitized: ReportPdfInput = {
		...input,
		title: s(input.title),
		fileName: s(input.fileName),
		generatedAtDisplay: s(input.generatedAtDisplay),
		settingsLines: sArr(input.settingsLines),
		kpiLines: sArr(input.kpiLines),
		warnings: sArr(input.warnings),
		sections: input.sections.map((section) => ({
			heading: section.heading !== undefined ? s(section.heading) : undefined,
			columns: sArr(section.columns),
			columnSamples: section.columnSamples.map(sArr),
			lines: section.lines.map((line) =>
				line.kind === 'group-header'
					? { kind: 'group-header' as const, label: s(line.label) }
					: line.kind === 'data'
						? { kind: 'data' as const, cells: sArr(line.cells), cellColors: line.cellColors }
						: { kind: line.kind, cells: sArr(line.cells) }
			)
		}))
	};
	return { input: sanitized, replacedCount };
}

/** Decide portrait vs. landscape from the natural (pre-shrink) column widths. */
function decideOrientation(
	naturalWidths: number[],
	pageSize: [number, number]
): { landscape: boolean; contentWidth: number; pageWidth: number; pageHeight: number } {
	const [pw, ph] = pageSize;
	const portraitContentWidth = pw - MARGIN * 2;
	const total = naturalWidths.reduce((a, b) => a + b, 0);
	if (total <= portraitContentWidth) {
		return { landscape: false, contentWidth: portraitContentWidth, pageWidth: pw, pageHeight: ph };
	}
	// Landscape: swap dimensions.
	const landscapeContentWidth = ph - MARGIN * 2;
	return { landscape: true, contentWidth: landscapeContentWidth, pageWidth: ph, pageHeight: pw };
}

interface RowDraw {
	cellLines: string[][]; // per column, wrapped lines
	bold: boolean;
	/** Thin top rule — used above subtotal/grand-total rows. */
	ruleAbove: boolean;
	/** Per-column text color override (e.g. risk-tinted cells). Null/absent = default. */
	cellColors?: (string | null)[];
}

/** Build the per-column wrapped-line representation for one ReportLine. */
function layoutRow(
	cells: string[],
	colWidths: number[],
	font: PDFFont,
	boldFont: PDFFont,
	bold: boolean,
	ruleAbove: boolean,
	cellColors?: (string | null)[]
): RowDraw {
	const useFont = bold ? boldFont : font;
	const cellLines = cells.map((text, i) =>
		wrapText(text, useFont, BODY_SIZE, colWidths[i] - CELL_PADDING * 2)
	);
	return { cellLines, bold, ruleAbove, cellColors };
}

function rowHeight(row: RowDraw): number {
	const maxLines = Math.max(1, ...row.cellLines.map((l) => l.length));
	return maxLines * (BODY_SIZE + LINE_GAP) + CELL_PADDING * 2;
}

/** A page under construction — tracks the pdf-lib page + the next free Y. */
class PageCursor {
	page: PDFPage;
	y: number;
	readonly top: number;
	readonly bottom: number;
	readonly left: number;

	constructor(page: PDFPage, pageHeight: number) {
		this.page = page;
		this.top = pageHeight - MARGIN;
		this.bottom = MARGIN + 40; // reserve space for the footer
		this.left = MARGIN;
		this.y = this.top;
	}

	hasRoom(height: number): boolean {
		return this.y - height >= this.bottom;
	}
}

/** Most lines a title may wrap onto before it is cut with an ellipsis. */
const TITLE_MAX_LINES = 3;

/**
 * Draw a report title at the cursor, wrapped to `contentWidth`, and move the
 * cursor below it. A long filename (no spaces to break on) wraps after '-',
 * '_', '.' so it breaks at a natural point instead of running off the page;
 * the content that follows starts below however many lines the title took.
 * A short title takes one line and leaves the cursor exactly where the old
 * single-line code did.
 */
function drawTitle(
	cursor: PageCursor,
	title: string,
	boldFont: PDFFont,
	contentWidth: number
): void {
	const lines = wrapTitle(title, boldFont, TITLE_SIZE, contentWidth, TITLE_MAX_LINES);
	lines.forEach((line, i) => {
		drawTextLine(
			cursor.page,
			line,
			cursor.left,
			cursor.y - TITLE_SIZE - i * (TITLE_SIZE + 3),
			TITLE_SIZE,
			boldFont,
			rgb(0, 0, 0)
		);
	});
	cursor.y -= TITLE_SIZE + (lines.length - 1) * (TITLE_SIZE + 3) + 14;
}

/**
 * Draw one page's footer: the left-hand identifying text and a right-aligned
 * label ("Page 2 of 5", "Notes 1 of 2"). The left text is shortened with an
 * ellipsis if it would run past the label, so a very long filename can neither
 * overflow the page nor collide with the label.
 */
function drawFooterOnPage(
	page: PDFPage,
	fileName: string,
	/** Everything after the filename: " · SHA-256 abc… · Generated …". Never shortened. */
	detail: string,
	label: string,
	font: PDFFont
): void {
	const footerY = MARGIN;
	const labelWidth = font.widthOfTextAtSize(label, FOOTER_SIZE);
	const maxLeft = page.getWidth() - MARGIN * 2 - labelWidth - 12; // 12pt gap before the label
	// Only the FILENAME is shortened, to whatever room the hash/timestamp leave;
	// those identify the file and the run, so they always stay in full.
	const room = maxLeft - font.widthOfTextAtSize(detail, FOOTER_SIZE);
	const left = `${truncateToWidth(fileName, font, FOOTER_SIZE, Math.max(room, 0))}${detail}`;
	const gray = rgb(0.4, 0.4, 0.4);
	drawTextLine(page, left, MARGIN, footerY + 12, FOOTER_SIZE, font, gray);
	drawTextLine(page, label, page.getWidth() - MARGIN - labelWidth, footerY + 12, FOOTER_SIZE, font, gray);
}

function drawTextLine(
	page: PDFPage,
	text: string,
	x: number,
	y: number,
	size: number,
	font: PDFFont,
	color = rgb(0.1, 0.1, 0.1)
) {
	if (text === '') return;
	page.drawText(text, { x, y, size, font, color });
}

/**
 * Draw the repeating column-header row at `y`; returns the new y (below it).
 *
 * Headers are wrapped to their column's width (same `wrapText()` used for
 * data-row cells) instead of drawn as one unbroken line — with many narrow
 * columns (e.g. a 13-column Detail table) `shrinkColumnsToFit()` can squeeze
 * a column narrower than its own header label, and an unwrapped header then
 * overflows past the column boundary and visually runs into the next
 * header's text (the "RegistrationNBusinessName" mangling reported).
 */
function drawColumnHeader(
	page: PDFPage,
	columns: string[],
	colWidths: number[],
	left: number,
	y: number,
	boldFont: PDFFont
): number {
	const perColumnLines = columns.map((header, i) =>
		wrapText(header, boldFont, SECTION_SIZE, colWidths[i] - CELL_PADDING * 2)
	);
	const maxLines = Math.max(1, ...perColumnLines.map((lines) => lines.length));

	let x = left;
	for (let i = 0; i < columns.length; i++) {
		let ly = y - SECTION_SIZE;
		for (const line of perColumnLines[i]) {
			drawTextLine(page, line, x + CELL_PADDING, ly, SECTION_SIZE, boldFont, rgb(0, 0, 0));
			ly -= SECTION_SIZE + LINE_GAP;
		}
		x += colWidths[i];
	}
	const headerBottom = y - (SECTION_SIZE + LINE_GAP) * maxLines - 4 + LINE_GAP;
	page.drawLine({
		start: { x: left, y: headerBottom },
		end: { x: left + colWidths.reduce((a, b) => a + b, 0), y: headerBottom },
		thickness: 0.75,
		color: rgb(0.3, 0.3, 0.3)
	});
	return headerBottom - 8;
}

/**
 * Parse a '#rrggbb' hex string into a pdf-lib rgb() color. Returns null (so
 * the caller falls back to the row's default color) for anything that
 * isn't a clean 6-digit hex string — never throws on malformed input.
 */
function parseHexColor(hex: string): ReturnType<typeof rgb> | null {
	const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
	if (!m) return null;
	const n = parseInt(m[1], 16);
	return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function drawRow(
	page: PDFPage,
	row: RowDraw,
	colWidths: number[],
	left: number,
	y: number,
	font: PDFFont,
	boldFont: PDFFont
): number {
	const h = rowHeight(row);
	if (row.ruleAbove) {
		page.drawLine({
			start: { x: left, y: y + 2 },
			end: { x: left + colWidths.reduce((a, b) => a + b, 0), y: y + 2 },
			thickness: 0.5,
			color: rgb(0.6, 0.6, 0.6)
		});
	}
	let x = left;
	const useFont = row.bold ? boldFont : font;
	for (let i = 0; i < row.cellLines.length; i++) {
		const override = row.cellColors?.[i] ? parseHexColor(row.cellColors[i]!) : null;
		let ly = y - CELL_PADDING - BODY_SIZE;
		for (const line of row.cellLines[i]) {
			drawTextLine(page, line, x + CELL_PADDING, ly, BODY_SIZE, useFont, override ?? undefined);
			ly -= BODY_SIZE + LINE_GAP;
		}
		x += colWidths[i] ?? 0;
	}
	return y - h;
}

/** Number of lines drawn between progress reports / yield points. */
const DRAW_YIELD_INTERVAL = 500;

/** Yield to the event loop so queued postMessage calls actually flush. */
function yieldToEventLoop(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Render a complete report PDF.
 *
 * On a large sheet (tens of thousands of rows) the row-drawing loop below is
 * the dominant cost — ~8-10s for 50K rows in testing — and is otherwise a
 * single uninterrupted synchronous loop. When running inside a Worker that
 * still blocks the worker's own message queue, so without a yield point no
 * `progress` postMessage can flush until the WHOLE loop finishes, making a
 * long build look frozen even off the main thread. `onProgress` is called
 * and the loop yields via `yieldToEventLoop()` every DRAW_YIELD_INTERVAL
 * lines so report-worker.ts can report real progress as it happens.
 */
export async function buildReportPdf(
	rawInput: ReportPdfInput,
	fontBytes: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array },
	onProgress?: (drawn: number, total: number) => void
): Promise<ReportPdfResult> {
	const doc = await PDFDocument.create();
	const { regular, bold, coverage } = await embedReportFonts(doc, fontBytes.regular, fontBytes.bold);
	const { input, replacedCount } = sanitizeInput(rawInput, coverage);

	doc.setTitle(input.title);
	doc.setAuthor('Cesvu');
	doc.setCreator('Cesvu');
	doc.setProducer('Cesvu Report Generator');
	doc.setCreationDate(FIXED_METADATA_DATE);
	doc.setModificationDate(FIXED_METADATA_DATE);

	const measureOpts = {
		minWidth: MIN_COL_WIDTH,
		maxWidth: MAX_COL_WIDTH,
		headerFont: bold,
		headerSize: SECTION_SIZE,
		cellFont: regular,
		cellSize: BODY_SIZE,
		padding: CELL_PADDING
	};
	// Each section gets its OWN column widths (different sections can have
	// entirely different column sets — e.g. the group-summary table vs. the
	// detail table). Orientation is decided from the WIDEST section so the
	// whole document uses one consistent page size.
	const perSectionNaturalWidths = input.sections.map((section) =>
		computeColumnWidths(
			section.columns.map((header, i) => ({ header, sampleValues: section.columnSamples[i] ?? [] })),
			measureOpts
		)
	);
	const widestSectionTotal = Math.max(
		0,
		...perSectionNaturalWidths.map((w) => w.reduce((a, b) => a + b, 0))
	);
	const basePageSize = PAGE_SIZES[input.pageSize];
	const { landscape, contentWidth, pageWidth, pageHeight } = decideOrientation(
		[widestSectionTotal],
		basePageSize
	);
	const perSectionColWidths = perSectionNaturalWidths.map((widths) =>
		shrinkColumnsToFit(widths, contentWidth, MIN_COL_WIDTH)
	);

	const pages: PageCursor[] = [];
	const newPage = (): PageCursor => {
		const p = doc.addPage([pageWidth, pageHeight]);
		const cursor = new PageCursor(p, pageHeight);
		pages.push(cursor);
		return cursor;
	};

	let cursor = newPage();

	// ── Page 1: title + compact settings block + KPI header + warnings ──────
	drawTitle(cursor, input.title, bold, contentWidth);

	const drawParagraphBlock = (heading: string, lines: string[], size = BODY_SIZE) => {
		if (lines.length === 0) return;
		drawTextLine(cursor.page, heading, cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
		cursor.y -= SECTION_SIZE + 4;
		for (const line of lines) {
			for (const wrapped of wrapText(line, regular, size, contentWidth)) {
				drawTextLine(cursor.page, wrapped, cursor.left, cursor.y - size, size, regular);
				cursor.y -= size + LINE_GAP;
			}
		}
		cursor.y -= 8;
	};

	drawParagraphBlock('Settings', input.settingsLines);
	drawParagraphBlock('Summary', input.kpiLines);
	if (input.warnings.length > 0) {
		drawParagraphBlock('Warnings', input.warnings.map((w) => `⚠ ${w}`));
	}

	// ── One or more table sections (e.g. "Group summary" then "Detail") ────
	// Each section starts on a FRESH page (except the very first, which
	// continues straight on from the settings/KPI block above) and owns its
	// own column set + repeating header.
	const totalLines = input.sections.reduce((sum, s) => sum + s.lines.length, 0);
	let linesDrawn = 0;

	for (let sectionIdx = 0; sectionIdx < input.sections.length; sectionIdx++) {
		const section = input.sections[sectionIdx];
		const colWidths = perSectionColWidths[sectionIdx];
		if (sectionIdx > 0) {
			cursor = newPage();
		}
		if (section.heading) {
			drawTextLine(cursor.page, section.heading, cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
			cursor.y -= SECTION_SIZE + 10;
		}
		cursor.y = drawColumnHeader(cursor.page, section.columns, colWidths, cursor.left, cursor.y, bold);

		for (const line of section.lines) {
			const bold_ = line.kind === 'grand-total' || line.kind === 'subtotal';
			const ruleAbove = bold_;
			const cells = line.kind === 'group-header' ? [line.label] : line.cells;
			const widths = line.kind === 'group-header' ? [contentWidth] : colWidths;
			const cellColors = line.kind === 'data' ? line.cellColors : undefined;
			const row = layoutRow(cells, widths, regular, bold, bold_ || line.kind === 'group-header', ruleAbove, cellColors);
			const h = rowHeight(row);

			if (!cursor.hasRoom(h)) {
				cursor = newPage();
				cursor.y = drawColumnHeader(cursor.page, section.columns, colWidths, cursor.left, cursor.y, bold);
			}
			cursor.y = drawRow(cursor.page, row, widths, cursor.left, cursor.y, regular, bold);

			linesDrawn++;
			// Every DRAW_YIELD_INTERVAL lines: report progress AND actually
			// yield to the event loop (not just call a callback) — a
			// Worker's message queue only flushes between synchronous turns,
			// so without the `await` below, every progress message queued by
			// a long draw loop would still arrive in one burst at the end.
			if (linesDrawn % DRAW_YIELD_INTERVAL === 0) {
				onProgress?.(linesDrawn, totalLines);
				await yieldToEventLoop();
			}
		}
	}
	onProgress?.(linesDrawn, totalLines);

	// ── Footer + "Page X of Y" on every page ─────────────────────────────
	const shortHash = input.sha256Full.slice(0, 12);
	const total = pages.length;
	pages.forEach((p, idx) => {
		drawFooterOnPage(
			p.page,
			input.fileName,
			` · SHA-256 ${shortHash} · Generated ${input.generatedAtDisplay}`,
			`Page ${idx + 1} of ${total}`,
			regular
		);
	});

	const bytes = await doc.save();
	return { bytes, replacedCharacterCount: replacedCount, landscape };
}

// ============================================================
// "Column Visual Analysis" report — a compact image grid, 3 charts/page
// ============================================================

/** One column's ready-to-draw entry for the visual-analysis report. */
export interface ColumnVisualInput {
	column: string;
	title: string;
	/** PNG bytes from column-chart-renderer.ts, or null if nothing was plottable. */
	chartPng: Uint8Array | null;
	/** Native pixel dimensions of chartPng (ignored when chartPng is null). */
	chartWidth: number;
	chartHeight: number;
	statSummary: string;
}

export interface ColumnVisualPdfInput {
	title: string;
	fileName: string;
	generatedAtDisplay: string;
	sha256Full: string;
	pageSize: 'Letter' | 'A4';
	columns: ColumnVisualInput[];
}

/** Charts packed per page — "most compact design possible" per requirement. */
const CHARTS_PER_PAGE = 3;

/**
 * Render the "Column Visual Analysis" report: a title, then every
 * configured column's chart image + one-line stat summary, packed 3-per-page
 * in a single-column stack (the most compact layout that still keeps each
 * chart legibly sized on a Letter/A4 page). Page 1 reserves room for the
 * report title above its 3 bands; later pages use the full content height.
 */
export async function buildColumnVisualPdf(
	rawInput: ColumnVisualPdfInput,
	fontBytes: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array },
	onProgress?: (drawn: number, total: number) => void
): Promise<ReportPdfResult> {
	const doc = await PDFDocument.create();
	const { regular, bold, coverage } = await embedReportFonts(doc, fontBytes.regular, fontBytes.bold);
	const { input, replacedCount } = sanitizeVisualInput(rawInput, coverage);

	doc.setTitle(input.title);
	doc.setAuthor('Cesvu');
	doc.setCreator('Cesvu');
	doc.setProducer('Cesvu Report Generator');
	doc.setCreationDate(FIXED_METADATA_DATE);
	doc.setModificationDate(FIXED_METADATA_DATE);

	const [pageWidth, pageHeight] = PAGE_SIZES[input.pageSize];
	const contentWidth = pageWidth - MARGIN * 2;

	const pages: PageCursor[] = [];
	const newPage = (): PageCursor => {
		const p = doc.addPage([pageWidth, pageHeight]);
		const cursor = new PageCursor(p, pageHeight);
		pages.push(cursor);
		return cursor;
	};

	let cursor = newPage();
	drawTitle(cursor, input.title, bold, contentWidth);

	const embeddedImages = await Promise.all(
		input.columns.map((c) => (c.chartPng ? doc.embedPng(c.chartPng) : null))
	);

	const bandGap = 10;
	const headerSize = 10;
	const headerBlock = headerSize + 11 + 6; // title line + stat line + gap before chart

	let drawnOnPage = 0;
	let pageBandCount = Math.min(CHARTS_PER_PAGE, input.columns.length);
	let pageUsableHeight = cursor.y - cursor.bottom;
	let bandHeight = (pageUsableHeight - bandGap * (pageBandCount - 1)) / pageBandCount;

	for (let i = 0; i < input.columns.length; i++) {
		const col = input.columns[i];
		const img = embeddedImages[i];

		if (drawnOnPage === CHARTS_PER_PAGE) {
			cursor = newPage();
			drawnOnPage = 0;
			pageBandCount = Math.min(CHARTS_PER_PAGE, input.columns.length - i);
			pageUsableHeight = cursor.y - cursor.bottom;
			bandHeight = (pageUsableHeight - bandGap * (pageBandCount - 1)) / pageBandCount;
		}

		drawTextLine(cursor.page, col.title, cursor.left, cursor.y - headerSize, headerSize, bold, rgb(0, 0, 0));
		const statY = cursor.y - headerSize - 11;
		drawTextLine(cursor.page, col.statSummary, cursor.left, statY, FOOTER_SIZE + 1, regular, rgb(0.35, 0.35, 0.35));

		const chartTop = statY - 6;
		const chartMaxHeight = bandHeight - headerBlock;
		if (img) {
			const scale = Math.min(contentWidth / col.chartWidth, chartMaxHeight / col.chartHeight);
			const w = col.chartWidth * scale;
			const h = col.chartHeight * scale;
			cursor.page.drawImage(img, {
				x: cursor.left + (contentWidth - w) / 2,
				y: chartTop - h,
				width: w,
				height: h
			});
		} else {
			drawTextLine(
				cursor.page,
				'No chart available for this column.',
				cursor.left,
				chartTop - chartMaxHeight / 2,
				BODY_SIZE,
				regular,
				rgb(0.5, 0.5, 0.5)
			);
		}

		cursor.y -= bandHeight + bandGap;
		drawnOnPage++;
		onProgress?.(i + 1, input.columns.length);
	}

	const shortHash = input.sha256Full.slice(0, 12);
	const total = pages.length;
	pages.forEach((p, idx) => {
		drawFooterOnPage(
			p.page,
			input.fileName,
			` · SHA-256 ${shortHash} · Generated ${input.generatedAtDisplay}`,
			`Page ${idx + 1} of ${total}`,
			regular
		);
	});

	const bytes = await doc.save();
	return { bytes, replacedCharacterCount: replacedCount, landscape: false };
}

/** Sanitize every string this input carries (title/stat summaries/etc.). */
function sanitizeVisualInput(
	input: ColumnVisualPdfInput,
	coverage: Set<number>
): { input: ColumnVisualPdfInput; replacedCount: number } {
	let replacedCount = 0;
	const s = (text: string): string => {
		const r = sanitizeForFont(text, coverage);
		replacedCount += r.replacedCount;
		return r.text;
	};
	return {
		input: {
			...input,
			title: s(input.title),
			fileName: s(input.fileName),
			generatedAtDisplay: s(input.generatedAtDisplay),
			columns: input.columns.map((c) => ({ ...c, title: s(c.title), statSummary: s(c.statSummary) }))
		},
		replacedCount
	};
}

// ============================================================
// "Document Notes Report" (full-document mode) — the whole document
// reflowed as plain text, with a yellow [n] tag at each note's pin position
// and the full note texts listed after the body.
// ============================================================

/**
 * One run of the document: plain text, a marker tag for one or more notes,
 * or an embedded image (`index` into DocumentNotesPdfInput.images).
 */
export type DocumentSegment =
	| { kind: 'text'; text: string }
	| { kind: 'marker'; numbers: number[] }
	| { kind: 'image'; index: number };

/**
 * An image to place in the flow. `bytes` is PNG or JPEG data; null means the
 * source format couldn't be converted (e.g. EMF/WMF) and a placeholder line
 * is drawn instead.
 */
export interface DocumentImage {
	format: 'png' | 'jpg' | null;
	bytes: Uint8Array | null;
}

/**
 * Where one note tag goes on a page of an ORIGINAL PDF (PDF user space,
 * origin bottom-left). `x`/`y` are null when the exact spot couldn't be
 * resolved — the tag is then stacked in the top margin of that page.
 */
export interface PdfTagPlacement {
	numbers: number[];
	/** 1-based page number. */
	pageNumber: number;
	x: number | null;
	y: number | null;
	/** Font size of the text the tag follows (0 when unknown). */
	size: number;
	/**
	 * Position as fractions of the DISPLAYED page (from its top-left), used
	 * instead of `x`/`y` when present. Resolved to PDF coordinates in the
	 * writer, where the real page's rotation and crop box are known.
	 * `anchor` says how the tag sits relative to that point: 'center' for an
	 * exact click, 'left-margin' for a position derived from a note's offset
	 * (no x was ever saved — drawn at the page's left edge, like the viewer pin).
	 */
	fractions?: { xFrac: number; yFrac: number; anchor: 'center' | 'left-margin' };
}

/** One entry in the end-of-document notes list. */
export interface NoteListEntry {
	number: number;
	body: string;
	/** Secondary line, e.g. "You · 1/2/2026, 3:04 PM". */
	meta: string;
}

export interface DocumentNotesPdfInput {
	title: string;
	fileName: string;
	generatedAtDisplay: string;
	sha256Full: string;
	settingsLines: string[];
	pageSize: 'Letter' | 'A4';
	segments: DocumentSegment[];
	notes: NoteListEntry[];
	/** Images referenced by `image` segments, in order. */
	images?: DocumentImage[];
}

export interface DocumentNotesPdfResult {
	bytes: Uint8Array;
	replacedCharacterCount: number;
	pageCount: number;
}

const DOC_LINE_HEIGHT = BODY_SIZE + 5;
const MARKER_SIZE = BODY_SIZE - 1;
const MARKER_COLOR = rgb(1, 0.9, 0.2);
/** Document lines drawn between progress reports / yield points. */
const DOC_YIELD_INTERVAL = 200;

/** Draw a yellow-highlighted bold tag (e.g. "[3]") at (x, top-of-line y); returns its width. */
function drawMarkerTag(page: PDFPage, label: string, x: number, lineTop: number, bold: PDFFont): number {
	const w = bold.widthOfTextAtSize(label, MARKER_SIZE) + 4;
	page.drawRectangle({
		x,
		y: lineTop - BODY_SIZE - 2,
		width: w,
		height: BODY_SIZE + 4,
		color: MARKER_COLOR
	});
	drawTextLine(page, label, x + 2, lineTop - BODY_SIZE, MARKER_SIZE, bold, rgb(0, 0, 0));
	return w;
}

/**
 * Draw the numbered "Notes" list (heading, then each note's yellow [n] tag,
 * author/date line and wrapped body) starting at `cursor`, adding pages as it
 * needs them. Returns the cursor to continue from. Shared by the text-reflow
 * report and the PDF-overlay report so the two lists look identical.
 */
function drawNotesSection(
	startCursor: PageCursor,
	notes: NoteListEntry[],
	newPage: () => PageCursor,
	fonts: { regular: PDFFont; bold: PDFFont },
	contentWidth: number,
	s: (text: string) => string
): PageCursor {
	const { regular, bold } = fonts;
	let cursor = startCursor;
	drawTextLine(cursor.page, 'Notes', cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
	cursor.y -= SECTION_SIZE + 10;
	for (const note of notes) {
		const bodyLines = wrapText(s(note.body), regular, BODY_SIZE, contentWidth - 24);
		// Keep the tag + at least the first body line together.
		if (!cursor.hasRoom(DOC_LINE_HEIGHT * 2 + 6)) cursor = newPage();

		const w = drawMarkerTag(cursor.page, `[${note.number}]`, MARGIN, cursor.y, bold);
		drawTextLine(
			cursor.page,
			s(note.meta),
			MARGIN + w + 8,
			cursor.y - BODY_SIZE,
			BODY_SIZE,
			regular,
			rgb(0.4, 0.4, 0.4)
		);
		cursor.y -= DOC_LINE_HEIGHT;
		for (const line of bodyLines) {
			if (!cursor.hasRoom(DOC_LINE_HEIGHT)) cursor = newPage();
			drawTextLine(cursor.page, line, MARGIN + 24, cursor.y - BODY_SIZE, BODY_SIZE, regular);
			cursor.y -= DOC_LINE_HEIGHT;
		}
		cursor.y -= 6;
	}
	return cursor;
}

/** Footer + "Page X of Y" on every page (same layout as the table reports). */
function drawDocumentFooters(
	pages: PageCursor[],
	fileName: string,
	detail: string,
	regular: PDFFont
): void {
	pages.forEach((p, idx) => {
		drawFooterOnPage(p.page, fileName, detail, `Page ${idx + 1} of ${pages.length}`, regular);
	});
}


/**
 * Render the full-document variant of the Document Notes Report.
 *
 * Text is wrapped word by word into a flowing layout; each marker segment is
 * drawn as bold `[n]` text over a yellow highlight at the current position.
 * Each text segment is sanitized for the font on its own (the segments were
 * cut from the ORIGINAL text, so a replaced character can never shift a
 * marker's position). Progress is reported as characters laid out vs. total;
 * a final callback with drawn >= total signals the save stage.
 */
export async function buildDocumentNotesPdf(
	input: DocumentNotesPdfInput,
	fontBytes: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array },
	onProgress?: (drawn: number, total: number) => void
): Promise<DocumentNotesPdfResult> {
	const doc = await PDFDocument.create();
	const { regular, bold, coverage } = await embedReportFonts(doc, fontBytes.regular, fontBytes.bold);

	let replacedCount = 0;
	const s = (text: string): string => {
		const r = sanitizeForFont(text.replace(/\r/g, '').replace(/\t/g, '    '), coverage);
		replacedCount += r.replacedCount;
		return r.text;
	};

	const title = s(input.title);
	doc.setTitle(title);
	doc.setAuthor('Cesvu');
	doc.setCreator('Cesvu');
	doc.setProducer('Cesvu Report Generator');
	doc.setCreationDate(FIXED_METADATA_DATE);
	doc.setModificationDate(FIXED_METADATA_DATE);

	const [pageWidth, pageHeight] = PAGE_SIZES[input.pageSize];
	const contentWidth = pageWidth - MARGIN * 2;
	const right = MARGIN + contentWidth;

	const pages: PageCursor[] = [];
	const newPage = (): PageCursor => {
		const c = new PageCursor(doc.addPage([pageWidth, pageHeight]), pageHeight);
		pages.push(c);
		return c;
	};
	let cursor = newPage();

	// ── Title + settings ───────────────────────────────────────────────
	drawTitle(cursor, title, bold, contentWidth);
	const settings = input.settingsLines.map(s);
	if (settings.length > 0) {
		drawTextLine(cursor.page, 'Settings', cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
		cursor.y -= SECTION_SIZE + 4;
		for (const line of settings) {
			for (const wrapped of wrapText(line, regular, BODY_SIZE, contentWidth)) {
				drawTextLine(cursor.page, wrapped, cursor.left, cursor.y - BODY_SIZE, BODY_SIZE, regular);
				cursor.y -= BODY_SIZE + LINE_GAP;
			}
		}
		cursor.y -= 8;
	}

	// ── Notes list FIRST, so the reader sees every note before the document ──
	// The document then starts on a fresh page, so it reads as its own section.
	if (input.notes.length > 0) {
		cursor = drawNotesSection(cursor, input.notes, newPage, { regular, bold }, contentWidth, s);
		cursor = newPage();
	}
	drawTextLine(cursor.page, 'Document', cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
	cursor.y -= SECTION_SIZE + 8;

	// ── Flowing body ──────────────────────────────────────────────────
	const spaceWidth = regular.widthOfTextAtSize(' ', BODY_SIZE);
	let x = MARGIN;
	let linesDrawn = 0;
	let charsDone = 0;
	const totalChars = input.segments.reduce(
		(sum, seg) => sum + (seg.kind === 'text' ? seg.text.length : 0),
		0
	);

	/** Start a new line (new page when the current one is full). */
	const lineBreak = async () => {
		x = MARGIN;
		cursor.y -= DOC_LINE_HEIGHT;
		linesDrawn++;
		if (!cursor.hasRoom(DOC_LINE_HEIGHT)) cursor = newPage();
		if (linesDrawn % DOC_YIELD_INTERVAL === 0) {
			onProgress?.(Math.min(charsDone, Math.max(0, totalChars - 1)), totalChars);
			await yieldToEventLoop();
		}
	};

	/** Draw `text` at the current position and advance x. */
	const put = (text: string) => {
		drawTextLine(cursor.page, text, x, cursor.y - BODY_SIZE, BODY_SIZE, regular);
		x += regular.widthOfTextAtSize(text, BODY_SIZE);
	};

	const drawWord = async (word: string) => {
		const w = regular.widthOfTextAtSize(word, BODY_SIZE);
		if (x > MARGIN && x + w > right) await lineBreak();
		if (w <= right - MARGIN) {
			put(word);
			return;
		}
		// A single token wider than a whole line: hard-split by character.
		let chunk = '';
		for (const ch of word) {
			if (chunk !== '' && x + regular.widthOfTextAtSize(chunk + ch, BODY_SIZE) > right) {
				put(chunk);
				await lineBreak();
				chunk = ch;
			} else {
				chunk += ch;
			}
		}
		if (chunk !== '') put(chunk);
	};


	/** Embed + draw one image on its own line(s), scaled to fit the page. */
	const drawImageSegment = async (index: number) => {
		if (x > MARGIN) await lineBreak();
		const img = input.images?.[index];
		let embedded: Awaited<ReturnType<PDFDocument['embedPng']>> | null = null;
		if (img?.bytes && img.format) {
			try {
				embedded =
					img.format === 'png' ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes);
			} catch {
				embedded = null; // corrupt/unsupported data — fall through to the placeholder
			}
		}
		if (!embedded) {
			drawTextLine(
				cursor.page,
				'[image not supported]',
				MARGIN,
				cursor.y - BODY_SIZE,
				BODY_SIZE,
				regular,
				rgb(0.5, 0.5, 0.5)
			);
			await lineBreak();
			return;
		}
		const maxW = contentWidth;
		const maxH = cursor.top - cursor.bottom;
		const scale = Math.min(1, maxW / embedded.width, maxH / embedded.height);
		const w = embedded.width * scale;
		const h = embedded.height * scale;
		if (!cursor.hasRoom(h)) cursor = newPage();
		cursor.page.drawImage(embedded, { x: MARGIN, y: cursor.y - h, width: w, height: h });
		cursor.y -= h;
		x = MARGIN;
		await lineBreak();
	};

	for (const seg of input.segments) {
		if (seg.kind === 'image') {
			await drawImageSegment(seg.index);
			continue;
		}
		if (seg.kind === 'marker') {
			const label = seg.numbers.map((n) => `[${n}]`).join('');
			const w = bold.widthOfTextAtSize(label, MARKER_SIZE) + 4;
			if (x > MARGIN && x + w > right) await lineBreak();
			drawMarkerTag(cursor.page, label, x, cursor.y, bold);
			x += w + 1;
			continue;
		}

		const paragraphs = s(seg.text).split('\n');
		for (let p = 0; p < paragraphs.length; p++) {
			if (p > 0) await lineBreak();
			const tokens = paragraphs[p].split(' ');
			for (let k = 0; k < tokens.length; k++) {
				// Every token after the first was preceded by a space; the
				// first one continues straight on from the previous segment.
				if (k > 0 && x > MARGIN) x += spaceWidth;
				if (tokens[k] !== '') await drawWord(tokens[k]);
			}
		}
		charsDone += seg.text.length;
	}
	onProgress?.(Math.max(0, totalChars - 1), totalChars);

	// Final callback (drawn >= total) tells report-worker.ts we're saving.
	onProgress?.(totalChars, totalChars);

	drawDocumentFooters(
		pages,
		s(input.fileName),
		s(` · SHA-256 ${input.sha256Full.slice(0, 12)} · Generated ${input.generatedAtDisplay}`),
		regular
	);

	const bytes = await doc.save();
	return { bytes, replacedCharacterCount: replacedCount, pageCount: pages.length };
}


// ============================================================
// "Document Notes Report", PDF variant — the ORIGINAL pages, untouched,
// with a yellow [n] tag drawn over each note's position, followed by
// appended pages carrying the settings block and the notes list.
// ============================================================

export interface PdfNotesOverlayInput {
	title: string;
	fileName: string;
	generatedAtDisplay: string;
	sha256Full: string;
	settingsLines: string[];
	pageSize: 'Letter' | 'A4';
	/** The original PDF bytes to annotate. */
	sourceBytes: ArrayBuffer | Uint8Array;
	placements: PdfTagPlacement[];
	notes: NoteListEntry[];
	/** Horizontal tag position: left page margin (default) or the exact spot. */
	tagPlacement?: PdfTagPlacementMode;
}

export interface PdfNotesOverlayResult {
	bytes: Uint8Array;
	replacedCharacterCount: number;
	/** Pages in the original PDF (the notes pages are inserted BEFORE these). */
	originalPageCount: number;
	/** Pages added at the front for the settings block and notes list. */
	frontPageCount: number;
}

/**
 * Where a tag sits horizontally on a page of the original PDF:
 *  - 'margin': pinned to the page's left edge at the note's height, clear of
 *    the content (the default; matches the pin the viewer shows).
 *  - 'exact': on the spot the note was dropped / the word it follows.
 */
export type PdfTagPlacementMode = 'margin' | 'exact';

/** Text size of a margin-mode tag; small so it covers little of a narrow page margin. */
const MARGIN_TAG_SIZE = 7;

/** A tag with its geometry resolved, in the page's DISPLAY space. */
interface LaidOutTag {
	page: PDFPage;
	pageNumber: number;
	label: string;
	fontSize: number;
	w: number;
	h: number;
	/** Left edge, measured from the displayed page's left. */
	dx: number;
	/** Distance from the TOP of the displayed page to the tag's bottom edge. */
	dy: number;
	/** False for tags with no resolvable height (stacked along the top margin). */
	pinned: boolean;
	box: PageBox;
	rot: number;
	dispW: number;
	dispH: number;
}

/** Draw every tag over its original page; returns once all are drawn. */
async function drawPdfTags(
	originalPages: PDFPage[],
	placements: PdfTagPlacement[],
	bold: PDFFont,
	mode: PdfTagPlacementMode,
	onProgress?: (drawn: number, total: number) => void
): Promise<void> {
	const margin = mode === 'margin';
	const topStack = new Map<number, number>(); // page: tags already stacked in its top margin
	const laid: LaidOutTag[] = [];

	// Pass 1: work out where each tag goes. Everything is placed and clamped
	// in DISPLAY space (measured from the displayed page's top-left, y growing
	// downward) so a rotated page behaves like an upright one; it is converted
	// to user space once, when drawing.
	for (const p of placements) {
		const page = originalPages[p.pageNumber - 1];
		if (!page) continue;
		const label = p.numbers.map((n) => `[${n}]`).join('');
		const fontSize = margin
			? MARGIN_TAG_SIZE
			: Math.min(14, Math.max(6, (p.size || 10) * 0.8));
		const w = bold.widthOfTextAtSize(label, fontSize) + 4;
		const h = fontSize + 3;

		// The page's real visible box (crop box, falling back to the media box)
		// and rotation. Clamps use THIS box, not 0,0,getWidth,getHeight, or tags
		// on cropped pages would land outside the visible area.
		const crop = page.getCropBox();
		const box: PageBox = {
			x: crop.x,
			y: crop.y,
			width: crop.width,
			height: crop.height,
			rotation: page.getRotation().angle
		};
		const rot = (((Math.round(box.rotation / 90) * 90) % 360) + 360) % 360;
		const sideways = rot === 90 || rot === 270;
		const dispW = sideways ? box.height : box.width;
		const dispH = sideways ? box.width : box.height;

		let dx: number;
		let dy: number;
		let pinned = true;
		if (p.fractions) {
			const cy = p.fractions.yFrac * dispH;
			dy = cy + h / 2;
			// A position derived from a note's offset has no x at all, so it is
			// always a margin tag; an exact click only uses its x in 'exact' mode.
			dx =
				margin || p.fractions.anchor === 'left-margin'
					? 2
					: p.fractions.xFrac * dispW - w / 2;
		} else if (p.x !== null && p.y !== null) {
			// Text-based: (x, y) are USER-space coordinates of the word's end.
			// Place just above-right of it, then express that in display space.
			const ux = p.x + 1 - box.x;
			const uy = p.y + (p.size || 10) * 0.55 - box.y;
			const frac = userToDisplayFractions(ux / box.width, uy / box.height, rot);
			dx = margin ? 2 : frac.fx * dispW;
			dy = frac.fy * dispH;
		} else {
			const slot = topStack.get(p.pageNumber) ?? 0;
			topStack.set(p.pageNumber, slot + 1);
			dx = MARGIN / 2 + slot * (w + 2);
			dy = h + 4;
			pinned = false;
		}
		dx = Math.max(2, Math.min(dx, dispW - w - 2));
		dy = Math.max(h + 2, Math.min(dy, dispH - 2));
		laid.push({ page, pageNumber: p.pageNumber, label, fontSize, w, h, dx, dy, pinned, box, rot, dispW, dispH });
	}

	// Margin tags all share one column, so two notes at nearly the same height
	// would sit on top of each other. Per page, walk them top to bottom and
	// push each one just below the previous.
	if (margin) {
		const byPage = new Map<number, LaidOutTag[]>();
		for (const t of laid) {
			if (!t.pinned) continue;
			const list = byPage.get(t.pageNumber);
			if (list) list.push(t);
			else byPage.set(t.pageNumber, [t]);
		}
		for (const list of byPage.values()) {
			list.sort((a, b) => a.dy - b.dy);
			let prev = -Infinity;
			for (const t of list) {
				if (t.dy < prev + t.h + 1) t.dy = prev + t.h + 1;
				t.dy = Math.min(t.dy, t.dispH - 2);
				prev = t.dy;
			}
		}
	}

	// Pass 2: draw.
	const total = laid.length;
	let done = 0;
	for (const t of laid) {
		// Display-space bottom-left to user space, drawn rotated so the tag
		// reads upright on the displayed page.
		const origin = pdfPointFromFractions(t.dx / t.dispW, t.dy / t.dispH, t.box);
		const angle = degrees(t.rot);
		t.page.drawRectangle({
			x: origin.x,
			y: origin.y,
			width: t.w,
			height: t.h,
			rotate: angle,
			color: MARKER_COLOR,
			opacity: 0.92
		});
		// Text sits 2pt in from the tag's left and bottom edges, in its own
		// rotated frame.
		const rad = (t.rot * Math.PI) / 180;
		const inset = 2;
		t.page.drawText(t.label, {
			x: origin.x + inset * Math.cos(rad) - inset * Math.sin(rad),
			y: origin.y + inset * Math.sin(rad) + inset * Math.cos(rad),
			size: t.fontSize,
			font: bold,
			rotate: angle,
			color: rgb(0, 0, 0)
		});
		done++;
		if (done % 200 === 0) {
			onProgress?.(done, total + 1);
			await yieldToEventLoop();
		}
	}
	onProgress?.(total, total + 1);
}


/**
 * Draw the notes over the original PDF's pages and put the notes list in
 * FRONT of them.
 *
 * Original pages are never re-rendered or footer-stamped, so images, fonts
 * and layout stay exactly as authored. The front pages are labelled
 * "Notes i of N", so the original pages keep the numbers a reader counts
 * them by (original page 1 is still page 1). A tag
 * with a resolved position sits just above-right of the word it follows;
 * one without (placement fell back to page level) is stacked along the top
 * margin of its page instead. Throws if pdf-lib can't open the source (e.g.
 * encrypted) — the caller falls back to the text reflow.
 */
export async function buildPdfNotesOverlay(
	input: PdfNotesOverlayInput,
	fontBytes: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array },
	onProgress?: (drawn: number, total: number) => void
): Promise<PdfNotesOverlayResult> {
	const doc = await PDFDocument.load(input.sourceBytes);
	const originalPages = doc.getPages();
	const originalPageCount = originalPages.length;
	const { regular, bold, coverage } = await embedReportFonts(doc, fontBytes.regular, fontBytes.bold);

	let replacedCount = 0;
	const s = (text: string): string => {
		const r = sanitizeForFont(text.replace(/\r/g, '').replace(/\t/g, '    '), coverage);
		replacedCount += r.replacedCount;
		return r.text;
	};

	await drawPdfTags(originalPages, input.placements, bold, input.tagPlacement ?? 'margin', onProgress);

	// ── Front pages: settings + notes list ───────────────────────────────
	// Inserted BEFORE the original pages so the reader sees every note first.
	// `originalPages` (captured above) still points at the original page
	// objects, so the tags already drawn on them are unaffected.
	const [pageWidth, pageHeight] = PAGE_SIZES[input.pageSize];
	const contentWidth = pageWidth - MARGIN * 2;
	const front: PageCursor[] = [];
	const newPage = (): PageCursor => {
		const c = new PageCursor(doc.insertPage(front.length, [pageWidth, pageHeight]), pageHeight);
		front.push(c);
		return c;
	};
	let cursor = newPage();

	drawTitle(cursor, s(input.title), bold, contentWidth);
	const settings = input.settingsLines.map(s);
	if (settings.length > 0) {
		drawTextLine(cursor.page, 'Settings', cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
		cursor.y -= SECTION_SIZE + 4;
		for (const line of settings) {
			for (const wrapped of wrapText(line, regular, BODY_SIZE, contentWidth)) {
				drawTextLine(cursor.page, wrapped, cursor.left, cursor.y - BODY_SIZE, BODY_SIZE, regular);
				cursor.y -= BODY_SIZE + LINE_GAP;
			}
		}
		cursor.y -= 8;
	}
	cursor = drawNotesSection(cursor, input.notes, newPage, { regular, bold }, contentWidth, s);
	onProgress?.(input.placements.length + 1, input.placements.length + 1);

	// Footer on the FRONT pages only. They are labelled "Notes i of N" rather
	// than "Page X of Y" so the original pages keep the numbers the reader
	// counts them by (original page 1 is still page 1).
	const footerName = s(input.fileName);
	const footerDetail = s(
		` · SHA-256 ${input.sha256Full.slice(0, 12)} · Generated ${input.generatedAtDisplay}`
	);
	front.forEach((p, idx) => {
		drawFooterOnPage(p.page, footerName, footerDetail, `Notes ${idx + 1} of ${front.length}`, regular);
	});

	const bytes = await doc.save();
	return {
		bytes,
		replacedCharacterCount: replacedCount,
		originalPageCount,
		frontPageCount: front.length
	};
}

