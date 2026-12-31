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
import { DEFAULT_PALETTE, explicitPalette, type NoteColor } from '$lib/stores/note-colors.js';
import fontkit from '@pdf-lib/fontkit';
import { CREDIT_TEXT } from './disclaimer.js';
import { drawCredit, creditWidth as creditLineWidth } from './pdf-link.js';
import { drawReportHeader, type ReportHeader } from './report-header.js';
import { buildCoverageSet, sanitizeForFont } from './font-coverage.js';
import { layoutWordCloud } from './word-cloud.js';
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
/** Side length in PDF points of the colour square in the compact list's Color column. */
const SWATCH_SIZE = 8;
/** Width in PDF points of one colour band in a cell that has notes of several colours. */
const STRIPE_WIDTH = 11;

/** A small colour square drawn inside one cell of a data line (the compact list's Color column). */
export interface RowSwatch {
	/** Index of the cell the square is drawn in. */
	column: number;
	/** Fill colour of the square. */
	hex: string;
	/** Border colour of the square, a darker shade so pale fills stay visible on paper. */
	edge: string;
}

export type ReportLine =
	| { kind: 'group-header'; label: string }
	| { kind: 'data'; cells: string[]; cellColors?: (string | null)[]; swatch?: RowSwatch }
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
	/**
		* Cell Commentary "row context" layout: when present the section is drawn as these blocks
		* (columns and lines are then ignored; pass empty arrays).
		*/
	commentBlocks?: CommentBlock[];
}

/**
 * Colours for a drawn tag or highlight: `bg` fills it, `fg` is its text colour, and `edge` (optional)
 * outlines it. Hex strings, e.g. from a note's colour palette.
 */
export interface TagStyle {
	bg: string;
	fg: string;
	edge?: string;
}

/** One comment under a commented row. */
export interface BlockComment {
	/** Bold first line, e.g. "Comment on Amount - 2026-11-03 09:15 UTC". */
	label: string;
	text: string;
	/** Author to show after the label as "By: name", the name in red. Omitted = no author line. */
	by?: string;
	/** True for a second or later note on the same cell: its box is set in from the left so the group reads together. */
	indent?: boolean;
	/** Background for this comment, from its note's colour. Omitted = the default blue comment box. */
	fill?: TagStyle;
}

/** One drawn line of a comment: bold or plain text, optionally followed by "By: " and a red name. */
interface CommentLine {
	text: string;
	bold: boolean;
	pre?: string;
	red?: string;
	/** Extra indent for a continuation line of a long name, so it lines up under the first. */
	hang?: number;
}

/**
* A whole spreadsheet row with its commented cell(s) filled yellow and each comment in a
* contrasting row beneath. Wide rows are drawn in bands (as many columns per line as fit).
*/
export interface CommentBlock {
	heading: string;
	headers: string[];
	values: string[];
	/** Indexes into headers/values that are filled yellow. */
	highlighted: number[];
	/**
	 * Per-column fill for highlighted cells, aligned with headers (null = default yellow). Set from the
	 * colour of the note that commented on the cell; a cell with no colour keeps the default yellow.
 * A list gives one vertical stripe per colour, left to right, each an equal share of the cell width.
	 */
	highlightFills?: (TagStyle | TagStyle[] | null)[];
	/** Indexes filled a pale yellow (a whole-row note); cells in highlighted stay full yellow on top. */
	tinted?: number[];
	comments: BlockComment[];
}

/** One row of a {@link GaugeSpec}: a marker on a banded track. */
export interface GaugeRowSpec {
	label: string;
	/** Position on the track; null = not measured (drawn as an empty track). */
	value: number | null;
	/** Short text at the right, e.g. the fit label. */
	result: string;
	/** Hex colour for the result text; null = grey. */
	color: string | null;
}

/** A horizontal banded gauge, one marker per row: "where does each column fall?" */
export interface GaugeSpec {
	heading: string;
	/** Track runs 0..max; values above max sit at the right end. */
	max: number;
	/** Tick labels drawn once above the track. */
	marks: { at: number; label: string }[];
	bands: { from: number; to: number; color: string }[];
	rows: GaugeRowSpec[];
}

/** A 9-bar chart (observed) with an expected curve drawn over it. */
export interface DigitChartSpec {
	title: string;
	subtitle: string;
	/** Hex colour for bars whose `notable` flag is set. */
	accentColor: string;
	digits: { label: string; observed: number; expected: number; notable: boolean }[];
}

/** One word cloud: the words, sized by weight, drawn in a box. Layout happens in the writer, where the font is known. */
export interface WordCloudSpec {
	title: string;
	subtitle: string;
	words: { text: string; weight: number; color: string }[];
}
/** A horizontal bar chart: one labelled bar per row, with the value written at the end of the bar. */
export interface BarChartSpec {
	title: string;
	subtitle: string;
	/**
	 * One bar per row. A row with `segments` is a stacked bar: the segments are drawn left to right,
	 * each as wide as its share of the row's value (zero-sized ones are skipped), and `value` is the
	 * total written at the end. Without segments the bar is one block in `color`.
	 */
	rows: { label: string; value: number; /** Hex colour of the bar. */ color: string; segments?: { value: number; color: string }[] }[];
	/** Colour key drawn under the subtitle, for stacked bars. */
	legend?: { label: string; color: string }[];
}

/**
 * A scatter plot with a fitted line and two fence lines (linked-column outliers). Coordinates are
 * in plot space: already log10-ed when the axes are logarithmic, with `xTicks`/`yTicks` carrying
 * the labels to print. Points flagged as unusual are drawn larger, in `flaggedColor`.
 */
export interface ScatterChartSpec {
	title: string;
	subtitle: string;
	xLabel: string;
	yLabel: string;
	xRange: [number, number];
	yRange: [number, number];
	xTicks: { pos: number; label: string }[];
	yTicks: { pos: number; label: string }[];
	points: { x: number; y: number; flagged: boolean }[];
	/** The typical relationship y = intercept + slope·x, and the fence offsets either side of it. */
	intercept: number;
	slope: number;
	fenceLo: number;
	fenceHi: number;
	flaggedColor: string;
}

/** Vector charts drawn between the summary block and the tables (no images, no canvas). */
export interface ReportVisuals {
	gauge?: GaugeSpec;
	charts?: DigitChartSpec[];
	clouds?: WordCloudSpec[];
	bars?: BarChartSpec[];
	scatters?: ScatterChartSpec[];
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
	/** Header block (logo, report name, rule) at the top of page 1. Omitted = none. */
	header?: ReportHeader;
	/** Optional charts, drawn after the summary block and before the tables. */
	visuals?: ReportVisuals;
	/** Let a table section continue on the same page when it fits (default: every section starts a fresh page). */
	flowSections?: boolean;
	/** Disclaimer: full text under the title on page 1, short text in every footer. Omitted = none. */
	disclaimer?: { full: string; short: string };
	/** Print the small "Generated with Cesvu" credit in every footer. Omitted = on. */
	branding?: boolean;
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
		disclaimer: input.disclaimer ? { full: s(input.disclaimer.full), short: s(input.disclaimer.short) } : undefined,
		visuals: input.visuals ? sanitizeVisuals(input.visuals, s) : undefined,
		sections: input.sections.map((section) => ({
			heading: section.heading !== undefined ? s(section.heading) : undefined,
			commentBlocks: section.commentBlocks?.map((b) => ({
				heading: s(b.heading),
				headers: sArr(b.headers),
				values: sArr(b.values),
				highlighted: b.highlighted,
				highlightFills: b.highlightFills,
				tinted: b.tinted,
				comments: b.comments.map((c) => ({ label: s(c.label), text: s(c.text), by: c.by !== undefined ? s(c.by) : undefined, ...(c.fill ? { fill: c.fill } : {}), ...(c.indent ? { indent: true } : {}) }))
			})),
			columns: sArr(section.columns),
			columnSamples: section.columnSamples.map(sArr),
			lines: section.lines.map((line) =>
				line.kind === 'group-header'
					? { kind: 'group-header' as const, label: s(line.label) }
					: line.kind === 'data'
						? { kind: 'data' as const, cells: sArr(line.cells), cellColors: line.cellColors, swatch: line.swatch }
						: { kind: line.kind, cells: sArr(line.cells) }
			)
		}))
	};
	return { input: sanitized, replacedCount };
}

/** Sanitize every string in the chart specs so the embedded font can draw them. */
function sanitizeVisuals(v: ReportVisuals, s: (text: string) => string): ReportVisuals {
	return {
		gauge: v.gauge
			? {
					...v.gauge,
					heading: s(v.gauge.heading),
					marks: v.gauge.marks.map((m) => ({ ...m, label: s(m.label) })),
					rows: v.gauge.rows.map((r) => ({ ...r, label: s(r.label), result: s(r.result) }))
				}
			: undefined,
			clouds: v.clouds?.map((c) => ({
				...c,
				title: s(c.title),
				subtitle: s(c.subtitle),
				words: c.words.map((w) => ({ ...w, text: s(w.text) }))
			})),
		bars: v.bars?.map((b) => ({
			...b,
			title: s(b.title),
			subtitle: s(b.subtitle),
			rows: b.rows.map((r) => ({ ...r, label: s(r.label) })),
			legend: b.legend?.map((l) => ({ ...l, label: s(l.label) }))
		})),
		scatters: v.scatters?.map((c) => ({
			...c,
			title: s(c.title),
			subtitle: s(c.subtitle),
			xLabel: s(c.xLabel),
			yLabel: s(c.yLabel),
			xTicks: c.xTicks.map((k) => ({ ...k, label: s(k.label) })),
			yTicks: c.yTicks.map((k) => ({ ...k, label: s(k.label) }))
		})),
		charts: v.charts?.map((c) => ({
			...c,
			title: s(c.title),
			subtitle: s(c.subtitle),
			digits: c.digits.map((d) => ({ ...d, label: s(d.label) }))
		}))
	};
}

const WORD_CLOUD_HEIGHT = 190;
/** Title + subtitle + box + note, so the caller can start a fresh page when it won't fit. */
const WORD_CLOUD_BLOCK = SECTION_SIZE + 18 + WORD_CLOUD_HEIGHT + 4 + 14;

/**
* Word cloud: words sized by weight, laid out by layoutWordCloud() with the
* embedded bold font's real widths, drawn from vector text (no image).
*/
function drawWordCloud(
	cursor: PageCursor,
	spec: WordCloudSpec,
	bold: PDFFont,
	regular: PDFFont,
	contentWidth: number
): void {
	const page = cursor.page;
	drawTextLine(
		page,
		truncateToWidth(spec.title, bold, SECTION_SIZE, contentWidth),
		cursor.left,
		cursor.y - SECTION_SIZE,
		SECTION_SIZE,
		bold
	);
	drawTextLine(
		page,
		truncateToWidth(spec.subtitle, regular, FOOTER_SIZE + 1, contentWidth),
		cursor.left,
		cursor.y - SECTION_SIZE - 10,
		FOOTER_SIZE + 1,
		regular,
		rgb(0.35, 0.35, 0.35)
	);
	cursor.y -= SECTION_SIZE + 18;
	const top = cursor.y;
	page.drawRectangle({
		x: cursor.left,
		y: top - WORD_CLOUD_HEIGHT,
		width: contentWidth,
		height: WORD_CLOUD_HEIGHT,
		color: rgb(1, 1, 1),
		borderColor: rgb(0.85, 0.85, 0.85),
		borderWidth: 0.6
	});
	const layout = layoutWordCloud(
		spec.words,
		(text, size) => bold.widthOfTextAtSize(text, size),
		{ width: contentWidth, height: WORD_CLOUD_HEIGHT, minSize: 8, maxSize: 30, padding: 2.5 }
	);
	for (const w of layout.words) {
		const color = parseHexColor(w.color) ?? rgb(0.3, 0.3, 0.3);
		drawTextLine(page, w.text, cursor.left + w.x, top - w.baseline, w.size, bold, color);
	}
	cursor.y = top - WORD_CLOUD_HEIGHT - 4;
	if (layout.omitted > 0) {
		drawTextLine(
			page,
			`${layout.omitted.toLocaleString()} more term${layout.omitted === 1 ? '' : 's'} did not fit in the cloud (see the key terms table).`,
			cursor.left,
			cursor.y - FOOTER_SIZE,
			FOOTER_SIZE,
			regular,
			rgb(0.4, 0.4, 0.4)
		);
	}
	cursor.y -= 14;
}
const BAR_ROW_HEIGHT = 16;
const BAR_VALUE_WIDTH = 46;

const LEGEND_LINE_HEIGHT = 13;
const LEGEND_SWATCH = 7;
const LEGEND_GAP = 14;

/** Where each legend item goes: items run left to right and wrap to a new line before overflowing. */
function legendLayout(legend: BarChartSpec['legend'], regular: PDFFont, contentWidth: number) {
	const items: { label: string; color: string; x: number; line: number }[] = [];
	let x = 0;
	let line = 0;
	for (const l of legend ?? []) {
		const w = LEGEND_SWATCH + 4 + regular.widthOfTextAtSize(l.label, FOOTER_SIZE + 1);
		if (x > 0 && x + w > contentWidth) {
			x = 0;
			line++;
		}
		items.push({ ...l, x, line });
		x += w + LEGEND_GAP;
	}
	return { items, lines: items.length === 0 ? 0 : line + 1 };
}

/** Height a bar chart needs, so the caller can start a fresh page when it won't fit. */
function barChartHeight(b: BarChartSpec, regular: PDFFont, contentWidth: number): number {
	return SECTION_SIZE + 18 + legendLayout(b.legend, regular, contentWidth).lines * LEGEND_LINE_HEIGHT + b.rows.length * BAR_ROW_HEIGHT + 10;
}

/**
 * Horizontal bar chart, drawn from vector shapes: the label at the left (cut to fit, never
 * overflowing), a bar whose length is the row's share of the largest value, and the value written
 * just past the bar. A zero is shown as "0" with no bar; a positive value always gets a visible bar.
 */
function drawBarChart(cursor: PageCursor, b: BarChartSpec, regular: PDFFont, bold: PDFFont, contentWidth: number, scaleMax?: number): void {
	const page = cursor.page;
	drawTextLine(page, truncateToWidth(b.title, bold, SECTION_SIZE, contentWidth), cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
	drawTextLine(
		page,
		truncateToWidth(b.subtitle, regular, FOOTER_SIZE + 1, contentWidth),
		cursor.left,
		cursor.y - SECTION_SIZE - 10,
		FOOTER_SIZE + 1,
		regular,
		rgb(0.35, 0.35, 0.35)
	);
	cursor.y -= SECTION_SIZE + 18;

	const key = legendLayout(b.legend, regular, contentWidth);
	for (const item of key.items) {
		const base = cursor.y - item.line * LEGEND_LINE_HEIGHT - LEGEND_SWATCH - 1;
		page.drawRectangle({ x: cursor.left + item.x, y: base, width: LEGEND_SWATCH, height: LEGEND_SWATCH, color: parseHexColor(item.color) ?? rgb(0.76, 0.25, 0.05) });
		drawTextLine(page, item.label, cursor.left + item.x + LEGEND_SWATCH + 4, base, FOOTER_SIZE + 1, regular, rgb(0.25, 0.25, 0.25));
	}
	cursor.y -= key.lines * LEGEND_LINE_HEIGHT;

	const labelW = Math.min(170, Math.round(contentWidth * 0.34));
	const plotX = cursor.left + labelW + 6;
	const plotW = Math.max(40, contentWidth - labelW - 6 - BAR_VALUE_WIDTH);
	// A chart drawn in parts passes the largest value of the whole chart, so a bar is the same length on every page.
	const max = Math.max(1, scaleMax ?? 0, ...b.rows.map((r) => r.value));
	const barH = BAR_ROW_HEIGHT - 5;

	page.drawLine({
		start: { x: plotX, y: cursor.y },
		end: { x: plotX, y: cursor.y - b.rows.length * BAR_ROW_HEIGHT },
		thickness: 0.8,
		color: rgb(0.8, 0.8, 0.8)
	});
	b.rows.forEach((row, i) => {
		const top = cursor.y - i * BAR_ROW_HEIGHT;
		const base = top - BAR_ROW_HEIGHT + 3;
		drawTextLine(page, truncateToWidth(row.label, regular, BODY_SIZE, labelW), cursor.left, base + 1, BODY_SIZE, regular, rgb(0.2, 0.2, 0.2));
		const w = row.value > 0 ? Math.max(2, (row.value / max) * plotW) : 0;
		const segs = row.segments?.filter((sg) => sg.value > 0);
		if (w > 0 && segs && segs.length > 0) {
			const sum = segs.reduce((t, sg) => t + sg.value, 0);
			let x = plotX;
			for (const sg of segs) {
				const sw = (sg.value / sum) * w;
				// A thin white edge keeps neighbouring colours apart, even in a greyscale print.
				page.drawRectangle({ x, y: base - 1, width: sw, height: barH, color: parseHexColor(sg.color) ?? rgb(0.76, 0.25, 0.05), borderColor: rgb(1, 1, 1), borderWidth: 0.4 });
				x += sw;
			}
		} else if (w > 0) {
			page.drawRectangle({ x: plotX, y: base - 1, width: w, height: barH, color: parseHexColor(row.color) ?? rgb(0.76, 0.25, 0.05) });
		}
		drawTextLine(page, row.value.toLocaleString(), plotX + w + 4, base + 1, BODY_SIZE, bold, rgb(0.25, 0.25, 0.25));
	});
	cursor.y -= b.rows.length * BAR_ROW_HEIGHT + 10;
}

const SCATTER_PLOT_HEIGHT = 190;
const SCATTER_LEFT = 50;
const SCATTER_BOTTOM = 30;

/** Part of the line y = a + b·x inside [x0, x1] whose y stays within [y0, y1], or null if none. */
function clipLine(a: number, b: number, x0: number, x1: number, y0: number, y1: number): [number, number] | null {
	let lo = x0;
	let hi = x1;
	if (b === 0) return a >= y0 && a <= y1 ? [lo, hi] : null;
	const xa = (y0 - a) / b;
	const xb = (y1 - a) / b;
	lo = Math.max(lo, Math.min(xa, xb));
	hi = Math.min(hi, Math.max(xa, xb));
	return lo < hi ? [lo, hi] : null;
}

function scatterSubtitleLines(c: ScatterChartSpec, regular: PDFFont, contentWidth: number): string[] {
	return wrapTitle(c.subtitle, regular, FOOTER_SIZE + 1, contentWidth, 3);
}

/** Height a scatter chart needs, so the caller can start a fresh page when it won't fit. */
function scatterChartHeight(c: ScatterChartSpec, regular: PDFFont, contentWidth: number): number {
	return SECTION_SIZE + 8 + scatterSubtitleLines(c, regular, contentWidth).length * 10 + 4 + SCATTER_PLOT_HEIGHT + SCATTER_BOTTOM + 14;
}

/**
 * Scatter plot drawn from vector shapes: light axes and ticks, grey dots for ordinary rows, larger
 * coloured dots for the unusual ones, a solid line for the typical relationship and dashed lines at
 * the fences. Lines are clipped to the plot box so nothing spills over the labels.
 */
function drawScatterChart(cursor: PageCursor, c: ScatterChartSpec, regular: PDFFont, bold: PDFFont, contentWidth: number): void {
	const page = cursor.page;
	const dark = rgb(0.2, 0.2, 0.2);
	const grey = rgb(0.35, 0.35, 0.35);
	drawTextLine(page, truncateToWidth(c.title, bold, SECTION_SIZE, contentWidth), cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
	cursor.y -= SECTION_SIZE + 8;
	for (const line of scatterSubtitleLines(c, regular, contentWidth)) {
		drawTextLine(page, line, cursor.left, cursor.y - 8, FOOTER_SIZE + 1, regular, grey);
		cursor.y -= 10;
	}
	cursor.y -= 4;

	const plotX = cursor.left + SCATTER_LEFT;
	const plotW = Math.max(60, contentWidth - SCATTER_LEFT - 8);
	const plotTop = cursor.y;
	const plotBottom = plotTop - SCATTER_PLOT_HEIGHT;
	const [x0, x1] = c.xRange;
	const [y0, y1] = c.yRange;
	const sx = (v: number) => plotX + ((v - x0) / (x1 - x0 || 1)) * plotW;
	const sy = (v: number) => plotBottom + ((v - y0) / (y1 - y0 || 1)) * SCATTER_PLOT_HEIGHT;
	const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;

	// Light gridlines and tick labels.
	for (const k of c.yTicks) {
		if (k.pos < y0 || k.pos > y1) continue;
		page.drawLine({ start: { x: plotX, y: sy(k.pos) }, end: { x: plotX + plotW, y: sy(k.pos) }, thickness: 0.3, color: rgb(0.9, 0.9, 0.9) });
		const w = regular.widthOfTextAtSize(k.label, FOOTER_SIZE);
		drawTextLine(page, k.label, plotX - 4 - w, sy(k.pos) - 2.5, FOOTER_SIZE, regular, grey);
	}
	for (const k of c.xTicks) {
		if (k.pos < x0 || k.pos > x1) continue;
		page.drawLine({ start: { x: sx(k.pos), y: plotBottom }, end: { x: sx(k.pos), y: plotTop }, thickness: 0.3, color: rgb(0.9, 0.9, 0.9) });
		const w = regular.widthOfTextAtSize(k.label, FOOTER_SIZE);
		drawTextLine(page, k.label, sx(k.pos) - w / 2, plotBottom - 11, FOOTER_SIZE, regular, grey);
	}
	page.drawLine({ start: { x: plotX, y: plotBottom }, end: { x: plotX + plotW, y: plotBottom }, thickness: 0.8, color: rgb(0.6, 0.6, 0.6) });
	page.drawLine({ start: { x: plotX, y: plotBottom }, end: { x: plotX, y: plotTop }, thickness: 0.8, color: rgb(0.6, 0.6, 0.6) });

	// Ordinary rows first so the unusual ones sit on top.
	const flaggedColor = parseHexColor(c.flaggedColor) ?? rgb(0.76, 0.25, 0.05);
	for (const pt of c.points) {
		if (!pt.flagged && inside(pt.x, pt.y)) page.drawCircle({ x: sx(pt.x), y: sy(pt.y), size: 1.3, color: rgb(0.62, 0.64, 0.68), opacity: 0.75 });
	}

	const drawLineAt = (offset: number, dashed: boolean, color: ReturnType<typeof rgb>, thickness: number) => {
		const seg = clipLine(c.intercept + offset, c.slope, x0, x1, y0, y1);
		if (!seg) return;
		page.drawLine({
			start: { x: sx(seg[0]), y: sy(c.intercept + offset + c.slope * seg[0]) },
			end: { x: sx(seg[1]), y: sy(c.intercept + offset + c.slope * seg[1]) },
			thickness,
			color,
			dashArray: dashed ? [4, 3] : undefined
		});
	};
	drawLineAt(c.fenceLo, true, flaggedColor, 0.8);
	drawLineAt(c.fenceHi, true, flaggedColor, 0.8);
	drawLineAt(0, false, rgb(0.1, 0.1, 0.1), 1.1);

	for (const pt of c.points) {
		if (pt.flagged && inside(pt.x, pt.y)) page.drawCircle({ x: sx(pt.x), y: sy(pt.y), size: 2.6, color: flaggedColor, borderColor: rgb(1, 1, 1), borderWidth: 0.4 });
	}

	// Axis titles: X centred under the ticks, Y turned to read upward at the left edge.
	const xl = truncateToWidth(c.xLabel, regular, BODY_SIZE, plotW);
	drawTextLine(page, xl, plotX + (plotW - regular.widthOfTextAtSize(xl, BODY_SIZE)) / 2, plotBottom - 24, BODY_SIZE, regular, dark);
	const yl = truncateToWidth(c.yLabel, regular, BODY_SIZE, SCATTER_PLOT_HEIGHT);
	const ylW = regular.widthOfTextAtSize(yl, BODY_SIZE);
	page.drawText(yl, { x: cursor.left + 8, y: plotBottom + (SCATTER_PLOT_HEIGHT - ylW) / 2, size: BODY_SIZE, font: regular, color: dark, rotate: degrees(90) });

	// Key: what the line, the dashes and the large dots mean.
	const keyY = plotBottom - SCATTER_BOTTOM - 4;
	const keySize = FOOTER_SIZE + 1;
	page.drawLine({ start: { x: plotX, y: keyY + 3 }, end: { x: plotX + 16, y: keyY + 3 }, thickness: 1.1, color: rgb(0.1, 0.1, 0.1) });
	drawTextLine(page, 'Typical relationship', plotX + 20, keyY, keySize, regular, grey);
	const k2 = plotX + 20 + regular.widthOfTextAtSize('Typical relationship', keySize) + 14;
	page.drawLine({ start: { x: k2, y: keyY + 3 }, end: { x: k2 + 16, y: keyY + 3 }, thickness: 0.8, color: flaggedColor, dashArray: [4, 3] });
	drawTextLine(page, 'Outlier fence', k2 + 20, keyY, keySize, regular, grey);
	const k3 = k2 + 20 + regular.widthOfTextAtSize('Outlier fence', keySize) + 14;
	page.drawCircle({ x: k3 + 3, y: keyY + 3, size: 2.6, color: flaggedColor });
	drawTextLine(page, 'Unusual row', k3 + 10, keyY, keySize, regular, grey);
	cursor.y = keyY - 10;
}

const GAUGE_ROW_HEIGHT = 20;
const GAUGE_LABEL_WIDTH = 150;
const GAUGE_RESULT_WIDTH = 96;
const DIGIT_CHART_HEIGHT = 128;

/** Height the gauge needs, so the caller can start a fresh page when it won't fit. */
function gaugeHeight(g: GaugeSpec): number {
	return SECTION_SIZE + 6 + 14 + g.rows.length * GAUGE_ROW_HEIGHT + 10;
}

/**
 * Banded gauge: one row per item, a track coloured in bands (one warm hue, light
 * to dark) with a dot where the item's value falls. Drawn from vector shapes.
 * Text is truncated, never overflowed.
 */
function drawGauge(
	cursor: PageCursor,
	g: GaugeSpec,
	regular: PDFFont,
	bold: PDFFont,
	contentWidth: number
): void {
	const page = cursor.page;
	drawTextLine(page, g.heading, cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
	cursor.y -= SECTION_SIZE + 6;

	const trackX = cursor.left + GAUGE_LABEL_WIDTH;
	const trackW = Math.max(60, contentWidth - GAUGE_LABEL_WIDTH - GAUGE_RESULT_WIDTH - 8);
	const xAt = (v: number) => trackX + (Math.min(Math.max(v, 0), g.max) / g.max) * trackW;

	for (const m of g.marks) {
		const w = regular.widthOfTextAtSize(m.label, FOOTER_SIZE);
		const x = Math.min(Math.max(xAt(m.at) - w / 2, trackX - 4), trackX + trackW - w + 4);
		drawTextLine(page, m.label, x, cursor.y - FOOTER_SIZE - 1, FOOTER_SIZE, regular, rgb(0.4, 0.4, 0.4));
	}
	cursor.y -= 14;

	for (const row of g.rows) {
		const mid = cursor.y - GAUGE_ROW_HEIGHT / 2;
		drawTextLine(
			page,
			truncateToWidth(row.label, regular, BODY_SIZE, GAUGE_LABEL_WIDTH - 8),
			cursor.left,
			mid - BODY_SIZE / 2 + 1,
			BODY_SIZE,
			regular
		);
		for (const b of g.bands) {
			const bandColor = parseHexColor(b.color);
			if (!bandColor) continue;
			page.drawRectangle({
				x: xAt(b.from),
				y: mid - 4,
				width: Math.max(0, xAt(b.to) - xAt(b.from)),
				height: 8,
				color: bandColor,
				opacity: row.value === null ? 0.25 : 0.85
			});
		}
		if (row.value !== null) {
			const cx = xAt(row.value);
			page.drawCircle({ x: cx, y: mid, size: 4.6, color: rgb(1, 1, 1) });
			page.drawCircle({ x: cx, y: mid, size: 3.4, color: rgb(0.1, 0.1, 0.1) });
		}
		const resColor = (row.color ? parseHexColor(row.color) : null) ?? rgb(0.45, 0.45, 0.45);
		drawTextLine(
			page,
			truncateToWidth(row.result, bold, BODY_SIZE, GAUGE_RESULT_WIDTH),
			trackX + trackW + 8,
			mid - BODY_SIZE / 2 + 1,
			BODY_SIZE,
			bold,
			resColor
		);
		cursor.y -= GAUGE_ROW_HEIGHT;
	}
	cursor.y -= 10;
}

/**
 * One digit chart: nine bars (observed share) with the expected Benford curve
 * drawn over them as a line with markers. Bars whose difference is notable use
 * the accent colour; the rest are neutral grey. Every bar carries its value, so
 * it reads in a greyscale print too.
 */
function drawDigitChart(
	cursor: PageCursor,
	c: DigitChartSpec,
	regular: PDFFont,
	bold: PDFFont,
	contentWidth: number
): void {
	const page = cursor.page;
	drawTextLine(
		page,
		truncateToWidth(c.title, bold, SECTION_SIZE, contentWidth),
		cursor.left,
		cursor.y - SECTION_SIZE,
		SECTION_SIZE,
		bold
	);
	drawTextLine(
		page,
		truncateToWidth(c.subtitle, regular, FOOTER_SIZE + 1, contentWidth),
		cursor.left,
		cursor.y - SECTION_SIZE - 10,
		FOOTER_SIZE + 1,
		regular,
		rgb(0.35, 0.35, 0.35)
	);
	cursor.y -= SECTION_SIZE + 18;

	const axisW = 30; // room for the % labels
	const plotX = cursor.left + axisW;
	const plotW = contentWidth - axisW;
	const labelH = 12;
	const plotH = DIGIT_CHART_HEIGHT - labelH - 12; // top padding for the value labels
	const plotBottom = cursor.y - DIGIT_CHART_HEIGHT + labelH;
	const peak = Math.max(0.05, ...c.digits.flatMap((d) => [d.observed, d.expected]));
	const yMax = Math.min(1, Math.ceil((peak + 0.02) * 10) / 10);
	const yAt = (share: number) => plotBottom + (Math.min(share, yMax) / yMax) * plotH;

	const steps = 4;
	for (let i = 0; i <= steps; i++) {
		const v = (yMax / steps) * i;
		const y = yAt(v);
		page.drawLine({
			start: { x: plotX, y },
			end: { x: plotX + plotW, y },
			thickness: i === 0 ? 0.8 : 0.4,
			color: rgb(0.8, 0.8, 0.8)
		});
		const label = `${Math.round(v * 100)}%`;
		const lw = regular.widthOfTextAtSize(label, FOOTER_SIZE);
		drawTextLine(page, label, plotX - 4 - lw, y - FOOTER_SIZE / 2 + 1, FOOTER_SIZE, regular, rgb(0.45, 0.45, 0.45));
	}

	const slot = plotW / c.digits.length;
	const barW = slot * 0.56;
	const accent = parseHexColor(c.accentColor) ?? rgb(0.76, 0.25, 0.05);
	const neutral = rgb(0.72, 0.7, 0.67);
	// expected-curve points, computed up front so each value label can clear the curve
	const centers = c.digits.map((d, i) => ({ x: plotX + slot * i + slot / 2, y: yAt(d.expected) }));
	c.digits.forEach((d, i) => {
		const cx = plotX + slot * i + slot / 2;
		const top = yAt(d.observed);
		page.drawRectangle({
			x: cx - barW / 2,
			y: plotBottom,
			width: barW,
			height: Math.max(0, top - plotBottom),
			color: d.notable ? accent : neutral
		});
		const vl = `${(d.observed * 100).toFixed(1)}%`;
		const vw = regular.widthOfTextAtSize(vl, FOOTER_SIZE);
		// above whichever is higher, the bar or the expected-curve marker, so the
		// curve never runs through the number
		let clear = Math.max(top, centers[i].y);
		for (const j of [i - 1, i + 1]) {
			const nb = centers[j];
			if (!nb) continue;
			// height of the curve segment toward that neighbour at this label's edge
			const edgeX = j < i ? cx - vw / 2 : cx + vw / 2;
			const t = (edgeX - cx) / (nb.x - cx);
			clear = Math.max(clear, centers[i].y + t * (nb.y - centers[i].y));
		}
		const labelY = clear + 4;
		drawTextLine(page, vl, cx - vw / 2, labelY, FOOTER_SIZE, regular, rgb(0.25, 0.25, 0.25));
		const dw = bold.widthOfTextAtSize(d.label, BODY_SIZE);
		drawTextLine(page, d.label, cx - dw / 2, plotBottom - labelH + 2, BODY_SIZE, bold, rgb(0.2, 0.2, 0.2));

	});

	// expected curve on top: polyline + markers
	const ink = rgb(0.1, 0.1, 0.1);
	for (let i = 1; i < centers.length; i++) {
		page.drawLine({ start: centers[i - 1], end: centers[i], thickness: 1.4, color: ink });
	}
	for (const p of centers) page.drawCircle({ x: p.x, y: p.y, size: 2.2, color: ink });

	cursor.y -= DIGIT_CHART_HEIGHT + 4;
}

/** One-line key under the charts' heading: what the bars and the curve mean. */
function drawChartLegend(cursor: PageCursor, regular: PDFFont, accentColor: string): void {
	const page = cursor.page;
	const y = cursor.y - FOOTER_SIZE - 2;
	const neutral = rgb(0.72, 0.7, 0.67);
	const accent = parseHexColor(accentColor) ?? rgb(0.76, 0.25, 0.05);
	const ink = rgb(0.1, 0.1, 0.1);
	let x = cursor.left;
	const keyText = (text: string) => {
		drawTextLine(page, text, x, y, FOOTER_SIZE + 1, regular, rgb(0.3, 0.3, 0.3));
		x += regular.widthOfTextAtSize(text, FOOTER_SIZE + 1) + 14;
	};
	page.drawRectangle({ x, y, width: 9, height: 7, color: neutral });
	x += 13;
	keyText('Observed share');
	page.drawRectangle({ x, y, width: 9, height: 7, color: accent });
	x += 13;
	keyText('Observed, notably different from expected');
	page.drawLine({ start: { x, y: y + 3 }, end: { x: x + 14, y: y + 3 }, thickness: 1.4, color: ink });
	page.drawCircle({ x: x + 7, y: y + 3, size: 2.2, color: ink });
	x += 18;
	keyText('Benford expected');
	cursor.y -= FOOTER_SIZE + 12;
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
	/** Colour squares drawn in one cell, beside its text. */
	swatch?: RowSwatch;
}

/** Build the per-column wrapped-line representation for one ReportLine. */
function layoutRow(
	cells: string[],
	colWidths: number[],
	font: PDFFont,
	boldFont: PDFFont,
	bold: boolean,
	ruleAbove: boolean,
	cellColors?: (string | null)[],
	swatch?: RowSwatch
): RowDraw {
	const useFont = bold ? boldFont : font;
	const cellLines = cells.map((text, i) =>
		wrapText(text, useFont, BODY_SIZE, colWidths[i] - CELL_PADDING * 2)
	);
	return { cellLines, bold, ruleAbove, cellColors, swatch };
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
	font: PDFFont,
	/** Optional second footer line (the short disclaimer), drawn under the file details. */
	note?: string,
	/** Optional credit, right-aligned on the second line. The note is cut short to leave room for it. */
	credit?: string,
	/** Full SHA-256 of the original file, drawn on its own footer line. Never shortened. */
	hash?: string
): void {
	const footerY = MARGIN;
	const labelWidth = font.widthOfTextAtSize(label, FOOTER_SIZE);
	const maxLeft = page.getWidth() - MARGIN * 2 - labelWidth - 12; // 12pt gap before the label
	// Only the FILENAME is shortened, to whatever room the hash/timestamp leave;
	// those identify the file and the run, so they always stay in full.
	const room = maxLeft - font.widthOfTextAtSize(detail, FOOTER_SIZE);
	const left = `${truncateToWidth(fileName, font, FOOTER_SIZE, Math.max(room, 0))}${detail}`;
	const gray = rgb(0.4, 0.4, 0.4);
	// With a hash the footer has three lines: file details and page label on top, the full SHA-256
	// under them, then the disclaimer and credit.
	const topY = hash ? footerY + 21 : footerY + 12;
	drawTextLine(page, left, MARGIN, topY, FOOTER_SIZE, font, gray);
	drawTextLine(page, label, page.getWidth() - MARGIN - labelWidth, topY, FOOTER_SIZE, font, gray);
	const lineWidth = page.getWidth() - MARGIN * 2;
	if (hash) {
		// Never cut: if the full hash would not fit the line, the type is made smaller instead.
		const hashText = `SHA-256 ${hash}`;
		const natural = font.widthOfTextAtSize(hashText, FOOTER_SIZE);
		const size = natural > lineWidth ? (FOOTER_SIZE * lineWidth) / natural : FOOTER_SIZE;
		drawTextLine(page, hashText, MARGIN, footerY + 12, size, font, gray);
	}
	const creditW = credit ? creditLineWidth(font, FOOTER_SIZE) : 0;
	if (note) {
		const room = credit ? lineWidth - creditW - 12 : lineWidth;
		drawTextLine(page, truncateToWidth(note, font, FOOTER_SIZE, Math.max(room, 0)), MARGIN, footerY + 3, FOOTER_SIZE, font, rgb(0.5, 0.5, 0.5));
	}
	if (credit) {
		drawCredit(page, font, FOOTER_SIZE, page.getWidth() - MARGIN, footerY + 3, rgb(0.5, 0.5, 0.5));
	}
}

/** The credit for a footer: the text when branding is on (or not specified), nothing when it is off. */
function creditFor(branding: boolean | undefined): string | undefined {
	return branding === false ? undefined : CREDIT_TEXT;
}

/** The full disclaimer under the title on page 1, small and grey; moves the cursor below it. */
function drawDisclaimerBlock(cursor: PageCursor, font: PDFFont, contentWidth: number, text: string | undefined): void {
	if (!text) return;
	const size = FOOTER_SIZE + 0.5;
	for (const line of wrapText(text, font, size, contentWidth)) {
		drawTextLine(cursor.page, line, cursor.left, cursor.y - size, size, font, rgb(0.45, 0.45, 0.45));
		cursor.y -= size + 2;
	}
	cursor.y -= 8;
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
	if (row.swatch) {
		// The square starts at the top of the cell, on the same line as the first line of text.
		const sx = left + colWidths.slice(0, row.swatch.column).reduce((a, b) => a + b, 0) + CELL_PADDING;
		page.drawRectangle({
			x: sx,
			y: y - CELL_PADDING - SWATCH_SIZE,
			width: SWATCH_SIZE,
			height: SWATCH_SIZE,
			color: parseHexColor(row.swatch.hex) ?? undefined,
			borderColor: parseHexColor(row.swatch.edge) ?? undefined,
			borderWidth: 0.8
		});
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

	// ── Page 1: header + title + compact settings block + KPI header + warnings ──────
	await drawReportHeader(doc, cursor, input.header, input.title, regular, contentWidth);
	drawTitle(cursor, input.title, bold, contentWidth);
	drawDisclaimerBlock(cursor, regular, contentWidth, input.disclaimer?.full);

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

	// ── Optional vector charts: gauge summary, then one digit chart per column ──
	let visualsDrawn = false;
	if (input.visuals?.gauge) {
		const g = input.visuals.gauge;
		if (!cursor.hasRoom(gaugeHeight(g))) cursor = newPage();
		drawGauge(cursor, g, regular, bold, contentWidth);
		visualsDrawn = true;
	}
	const charts = input.visuals?.charts ?? [];
	if (charts.length > 0) {
		const chartBlock = SECTION_SIZE + 18 + DIGIT_CHART_HEIGHT + 4 + 14;
		const startCharts = () => {
			drawTextLine(cursor.page, 'Digit charts', cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
			cursor.y -= SECTION_SIZE + 6;
			drawChartLegend(cursor, regular, charts[0].accentColor);
			cursor.y -= 6;
		};
		// heading + legend + one chart must fit, or the charts start on a fresh page
		if (!cursor.hasRoom(SECTION_SIZE + 6 + FOOTER_SIZE + 18 + chartBlock)) cursor = newPage();
		startCharts();
		for (const chart of charts) {
			if (!cursor.hasRoom(chartBlock)) {
				cursor = newPage();
				startCharts();
			}
			drawDigitChart(cursor, chart, regular, bold, contentWidth);
			cursor.y -= 14;
		}
		visualsDrawn = true;
	}

	const clouds = input.visuals?.clouds ?? [];
	for (const cloud of clouds) {
		if (!cursor.hasRoom(WORD_CLOUD_BLOCK)) cursor = newPage();
		drawWordCloud(cursor, cloud, bold, regular, contentWidth);
		cursor.y -= 6;
		visualsDrawn = true;
	}
	for (const bars of input.visuals?.bars ?? []) {
		// A chart that fits goes on this page, else a fresh one. One taller than a whole page is
		// drawn in parts, each on its own page and repeating the title, so no row is ever lost.
		let rest = bars.rows;
		let part = 0;
		const scaleMax = Math.max(1, ...bars.rows.map((r) => r.value));
		while (rest.length > 0) {
			const header = barChartHeight({ ...bars, rows: [] }, regular, contentWidth);
			if (!cursor.hasRoom(header + BAR_ROW_HEIGHT * Math.min(rest.length, 3))) cursor = newPage();
			const fit = Math.max(1, Math.min(rest.length, Math.floor((cursor.y - cursor.bottom - header) / BAR_ROW_HEIGHT)));
			const title = part === 0 ? bars.title : `${bars.title} (continued)`;
			drawBarChart(cursor, { ...bars, title, rows: rest.slice(0, fit) }, regular, bold, contentWidth, scaleMax);
			rest = rest.slice(fit);
			part++;
			if (rest.length > 0) cursor = newPage();
		}
		visualsDrawn = true;
	}
	for (const sc of input.visuals?.scatters ?? []) {
		// One chart per block: it goes on this page when it fits, else on a fresh one.
		if (!cursor.hasRoom(scatterChartHeight(sc, regular, contentWidth))) cursor = newPage();
		drawScatterChart(cursor, sc, regular, bold, contentWidth);
		visualsDrawn = true;
	}
	// ── One or more table sections (e.g. "Group summary" then "Detail") ────
	// Each section starts on a FRESH page (except the very first, which
	// continues straight on from the settings/KPI block above, unless charts
	// were drawn first) and owns its own column set + repeating header.
	const BAND_HEADER_SIZE = 7.5;
	const BLOCK_YELLOW = rgb(1, 0.92, 0.3);
	const BLOCK_YELLOW_EDGE = rgb(0.72, 0.55, 0);
	const BLOCK_TINT = BLOCK_YELLOW;
	const BLOCK_TINT_EDGE = BLOCK_YELLOW_EDGE;
	const COMMENT_FILL = BLOCK_YELLOW;
	const COMMENT_BAR = rgb(0.72, 0.55, 0);
	const COMMENT_INDENT = 6; // points; how far a repeat note on the same cell is set in
	const stripeColor = (s: TagStyle) => (s.bg.toLowerCase() === DEFAULT_PALETTE.bg ? BLOCK_YELLOW : (parseHexColor(s.bg) ?? BLOCK_YELLOW));
	const AUTHOR_INK = rgb(0, 0, 0); // #000000: author name, readable on the white backing

	/**
		* Draw one commented row: heading, the whole row in bands with the commented cell(s) yellow,
		* then each comment in a contrasting row. Kept together on a page when it fits; otherwise it
		* continues on the next page at a band or comment-line boundary, never dropping anything.
		*/
	const drawCommentBlock = (block: CommentBlock): void => {
		const pad = CELL_PADDING;
		const natural = block.headers.map((h, i) => {
			const w = Math.max(bold.widthOfTextAtSize(h, BAND_HEADER_SIZE), bold.widthOfTextAtSize(block.values[i] ?? '', BODY_SIZE));
			return Math.min(170, Math.max(60, w + pad * 2 + 2));
		});
		const bands: Array<{ cols: number[]; widths: number[] }> = [];
		let band = { cols: [] as number[], widths: [] as number[] };
		let used = 0;
		natural.forEach((w, i) => {
			const wi = Math.min(w, contentWidth);
			if (band.cols.length > 0 && used + wi > contentWidth) {
				bands.push(band);
				band = { cols: [], widths: [] };
				used = 0;
			}
			band.cols.push(i);
			band.widths.push(wi);
			used += wi;
		});
		if (band.cols.length > 0) bands.push(band);
		const planned = bands.map((b) => {
			const headerLines = b.cols.map((c, k) => wrapText(block.headers[c], bold, BAND_HEADER_SIZE, b.widths[k] - pad * 2));
			const valueLines = b.cols.map((c, k) => wrapText(block.values[c] ?? '', regular, BODY_SIZE, b.widths[k] - pad * 2));
			const headerH = Math.max(1, ...headerLines.map((l) => l.length)) * (BAND_HEADER_SIZE + 2) + 3;
			const valueH = Math.max(1, ...valueLines.map((l) => l.length)) * (BODY_SIZE + LINE_GAP) + pad * 2;
			return { ...b, headerLines, valueLines, headerH, valueH };
		});
		const lineH = BODY_SIZE + LINE_GAP;
		const inner = contentWidth - 16;
		const comments = block.comments.map((c): CommentLine[] => {
			const out: CommentLine[] = [{ text: c.label, bold: true }];
			if (c.by) {
				const pre = '   By: ';
				if (bold.widthOfTextAtSize(c.label + pre + c.by, BODY_SIZE) <= inner) {
					out[0] = { text: c.label, bold: true, pre, red: c.by };
				} else {
					// Too long for the label line: the author goes on its own line(s), wrapped, never cut.
					const lead = bold.widthOfTextAtSize('By: ', BODY_SIZE);
					wrapText(c.by, bold, BODY_SIZE, inner - lead).forEach((part, i) => {
						out.push(i === 0 ? { text: '', bold: true, pre: 'By: ', red: part } : { text: '', bold: true, red: part, hang: lead });
					});
				}
			}
			for (const t of wrapText(c.text, regular, BODY_SIZE, inner)) out.push({ text: t, bold: false });
			return out;
		});
		const headingH = 15;
		const first = planned[0];
		const need = headingH + (first ? first.headerH + first.valueH : 0) + lineH * 2 + 8;
		if (!cursor.hasRoom(need)) cursor = newPage();
		const drawHeading = (continued: boolean) => {
			drawTextLine(cursor.page, block.heading + (continued ? ' (continued)' : ''), cursor.left, cursor.y - 9.5, 9.5, bold, rgb(0.1, 0.1, 0.1));
			cursor.y -= headingH;
		};
		drawHeading(false);
		for (const b of planned) {
			const h = b.headerH + b.valueH;
			if (!cursor.hasRoom(h)) {
				cursor = newPage();
				drawHeading(true);
			}
			let x = cursor.left;
			b.cols.forEach((c, k) => {
				const w = b.widths[k];
				let hy = cursor.y - BAND_HEADER_SIZE - 1;
				for (const ln of b.headerLines[k]) {
					drawTextLine(cursor.page, ln, x + pad, hy, BAND_HEADER_SIZE, bold, rgb(0.4, 0.4, 0.4));
					hy -= BAND_HEADER_SIZE + 2;
				}
				const top = cursor.y - b.headerH;
				const hi = block.highlighted.includes(c);
					const tint = !hi && (block.tinted?.includes(c) ?? false);
				const fill = block.highlightFills?.[c] ?? null;
				const single = Array.isArray(fill) ? null : fill;
				const stripes = Array.isArray(fill) ? fill : null;
				const fillColor = single ? parseHexColor(single.bg) : null;
				const edgeSrc = single ?? stripes?.[0] ?? null;
				const edgeColor = edgeSrc?.edge ? parseHexColor(edgeSrc.edge) : null;
				if (stripes) {
					for (let off = 0, si = 0; off < w; off += STRIPE_WIDTH, si++) {
						const sw = Math.min(STRIPE_WIDTH, w - off);
						const s = stripes[si % stripes.length];
						cursor.page.drawRectangle({ x: x + off, y: top - b.valueH, width: sw, height: b.valueH, color: stripeColor(s) });
					}
				}
				cursor.page.drawRectangle({
					x,
					y: top - b.valueH,
					width: w,
					height: b.valueH,
					color: stripes ? undefined : (fillColor ?? (hi ? BLOCK_YELLOW : tint ? BLOCK_TINT : rgb(1, 1, 1))),
					borderColor: edgeColor ?? (hi ? BLOCK_YELLOW_EDGE : tint ? BLOCK_TINT_EDGE : rgb(0.82, 0.82, 0.82)),
					borderWidth: hi ? 1 : tint ? 0.6 : 0.4
				});
				let vy = top - pad - BODY_SIZE;
				for (const ln of b.valueLines[k]) {
					drawTextLine(cursor.page, ln, x + pad, vy, BODY_SIZE, hi ? bold : regular, rgb(0.1, 0.1, 0.1));
					vy -= lineH;
				}
				x += w;
			});
			cursor.y -= h + 3;
		}
		for (const [ci, lines] of comments.entries()) {
			const fill = block.comments[ci]?.fill;
			const inset = block.comments[ci]?.indent ? COMMENT_INDENT : 0;
			const boxLeft = cursor.left + inset;
			let i = 0;
			while (i < lines.length) {
				if (!cursor.hasRoom(lineH * 3 + 8)) cursor = newPage();
				const continued = i > 0;
				const room = Math.floor((cursor.y - cursor.bottom - 8) / lineH) - (continued ? 1 : 0);
				const take = Math.max(1, Math.min(lines.length - i, room));
				const shown = [...(continued ? [{ text: '(comment continued)', bold: true }] : []), ...lines.slice(i, i + take)];
				const h = shown.length * lineH + 8;
				cursor.page.drawRectangle({ x: boxLeft, y: cursor.y - h, width: contentWidth - inset, height: h, color: (fill && parseHexColor(fill.bg)) || COMMENT_FILL });
				cursor.page.drawRectangle({ x: boxLeft, y: cursor.y - h, width: 3, height: h, color: (fill?.edge && parseHexColor(fill.edge)) || COMMENT_BAR });
				let ty = cursor.y - 4 - BODY_SIZE;
				const ink = rgb(0.08, 0.1, 0.16);
				for (const l of shown) {
					let lx = boxLeft + 10;
					drawTextLine(cursor.page, l.text, lx, ty, BODY_SIZE, l.bold ? bold : regular, ink);
					if (l.text) lx += bold.widthOfTextAtSize(l.text, BODY_SIZE);
					if (l.pre) {
						drawTextLine(cursor.page, l.pre, lx, ty, BODY_SIZE, bold, ink);
						lx += bold.widthOfTextAtSize(l.pre, BODY_SIZE);
					} else if (l.hang) {
						lx += l.hang;
					}
					if (l.red) {
						// White backing so the red name stays readable on any note colour.
						const nameW = bold.widthOfTextAtSize(l.red, BODY_SIZE);
						cursor.page.drawRectangle({ x: lx - 2, y: ty - 2.5, width: nameW + 4, height: BODY_SIZE + 3.5, color: rgb(1, 1, 1) });
						drawTextLine(cursor.page, l.red, lx, ty, BODY_SIZE, bold, AUTHOR_INK);
					}
					ty -= lineH;
				}
				cursor.y -= h + 2;
				i += take;
			}
		}
		cursor.y -= 10;
	};

	const totalLines = input.sections.reduce((sum, s) => sum + s.lines.length + (s.commentBlocks?.length ?? 0), 0);
	let linesDrawn = 0;

	for (let sectionIdx = 0; sectionIdx < input.sections.length; sectionIdx++) {
		const section = input.sections[sectionIdx];
		const colWidths = perSectionColWidths[sectionIdx];
		// After charts, the first table continues on the same page when a heading,
		// its header row and a couple of rows fit; otherwise it starts a fresh page.
		const flowing = input.flowSections === true && sectionIdx > 0;
		const needsPage = flowing ? !cursor.hasRoom(120) : sectionIdx > 0 || (visualsDrawn && !cursor.hasRoom(120));
		if (needsPage) {
			cursor = newPage();
		} else if (flowing) {
			cursor.y -= 14;
		}
		if (section.heading) {
			drawTextLine(cursor.page, section.heading, cursor.left, cursor.y - SECTION_SIZE, SECTION_SIZE, bold);
			cursor.y -= SECTION_SIZE + 10;
		}
		if (section.commentBlocks) {
			for (const block of section.commentBlocks) {
				drawCommentBlock(block);
				linesDrawn++;
				if (linesDrawn % 50 === 0) {
					onProgress?.(linesDrawn, totalLines);
					await yieldToEventLoop();
				}
			}
			continue;
		}
		cursor.y = drawColumnHeader(cursor.page, section.columns, colWidths, cursor.left, cursor.y, bold);

		for (const line of section.lines) {
			const bold_ = line.kind === 'grand-total' || line.kind === 'subtotal';
			const ruleAbove = bold_;
			const cells = line.kind === 'group-header' ? [line.label] : line.cells;
			const widths = line.kind === 'group-header' ? [contentWidth] : colWidths;
			const cellColors = line.kind === 'data' ? line.cellColors : undefined;
			const swatch = line.kind === 'data' ? line.swatch : undefined;
			const row = layoutRow(cells, widths, regular, bold, bold_ || line.kind === 'group-header', ruleAbove, cellColors, swatch);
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
	const total = pages.length;
	pages.forEach((p, idx) => {
		drawFooterOnPage(
			p.page,
			input.fileName,
			` · Generated ${input.generatedAtDisplay}`,
			`Page ${idx + 1} of ${total}`,
			regular,
			input.disclaimer?.short,
			creditFor(input.branding),
			input.sha256Full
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
	/** Header block (logo, report name, rule) at the top of page 1. Omitted = none. */
	header?: ReportHeader;
	disclaimer?: { full: string; short: string };
	/** Print the small "Generated with Cesvu" credit in every footer. Omitted = on. */
	branding?: boolean;
	/** Short paragraphs under the title (e.g. which rows were charted). Omitted = none. */
	notes?: string[];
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
	await drawReportHeader(doc, cursor, input.header, input.title, regular, contentWidth);
	drawTitle(cursor, input.title, bold, contentWidth);
	for (const note of input.notes ?? []) {
		for (const line of wrapText(note, regular, BODY_SIZE, contentWidth)) {
			drawTextLine(cursor.page, line, cursor.left, cursor.y - BODY_SIZE, BODY_SIZE, regular, rgb(0.2, 0.2, 0.2));
			cursor.y -= BODY_SIZE + 3;
		}
		cursor.y -= 3;
	}
	drawDisclaimerBlock(cursor, regular, contentWidth, input.disclaimer?.full);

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

	const total = pages.length;
	pages.forEach((p, idx) => {
		drawFooterOnPage(
			p.page,
			input.fileName,
			` · Generated ${input.generatedAtDisplay}`,
			`Page ${idx + 1} of ${total}`,
			regular,
			input.disclaimer?.short,
			creditFor(input.branding),
			input.sha256Full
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
			disclaimer: input.disclaimer ? { full: s(input.disclaimer.full), short: s(input.disclaimer.short) } : undefined,
			notes: input.notes?.map(s),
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
	| { kind: 'marker'; numbers: number[]; color?: NoteColor }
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
	/** Shared pin colour of the notes on this tag; absent = default yellow. */
	color?: NoteColor;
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
	/** The note's pin colour; absent = default yellow. */
	color?: NoteColor;
	body: string;
	/** Secondary line, e.g. "You · 1/2/2026, 3:04 PM". */
	meta: string;
	/** Replies in this note's thread, printed beneath the note in order. */
	replies?: Array<{ body: string; meta: string }>;
}

export interface DocumentNotesPdfInput {
	title: string;
	fileName: string;
	generatedAtDisplay: string;
	sha256Full: string;
	settingsLines: string[];
	/** Print the small "Generated with Cesvu" credit in every footer. Omitted = on. */
	branding?: boolean;
	/** Header block (logo, report name, rule) at the top of page 1. Omitted = none. */
	header?: ReportHeader;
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

/** Fill for a [n] tag: its note colour when it has one, otherwise the default yellow. */
function markerFill(color: NoteColor | undefined) {
	const hex = color ? explicitPalette(color)?.bg : undefined;
	return (hex && parseHexColor(hex)) || MARKER_COLOR;
}

/** Draw a yellow-highlighted bold tag (e.g. "[3]") at (x, top-of-line y); returns its width. */
function drawMarkerTag(
	page: PDFPage,
	label: string,
	x: number,
	lineTop: number,
	bold: PDFFont,
	color?: NoteColor
): number {
	const w = bold.widthOfTextAtSize(label, MARKER_SIZE) + 4;
	page.drawRectangle({
		x,
		y: lineTop - BODY_SIZE - 2,
		width: w,
		height: BODY_SIZE + 4,
		color: markerFill(color)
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

		const w = drawMarkerTag(cursor.page, `[${note.number}]`, MARGIN, cursor.y, bold, note.color);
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
		// Replies sit beneath the note, indented further, each with its own author and time.
		for (const reply of note.replies ?? []) {
			const replyLines = wrapText(s(reply.body), regular, BODY_SIZE, contentWidth - 48);
			if (!cursor.hasRoom(DOC_LINE_HEIGHT * 2)) cursor = newPage();
			drawTextLine(cursor.page, s(`Reply: ${reply.meta}`), MARGIN + 24, cursor.y - BODY_SIZE, BODY_SIZE, regular, rgb(0.4, 0.4, 0.4));
			cursor.y -= DOC_LINE_HEIGHT;
			for (const line of replyLines) {
				if (!cursor.hasRoom(DOC_LINE_HEIGHT)) cursor = newPage();
				drawTextLine(cursor.page, line, MARGIN + 36, cursor.y - BODY_SIZE, BODY_SIZE, regular);
				cursor.y -= DOC_LINE_HEIGHT;
			}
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
	regular: PDFFont,
	branding?: boolean,
	hash?: string
): void {
	pages.forEach((p, idx) => {
		drawFooterOnPage(p.page, fileName, detail, `Page ${idx + 1} of ${pages.length}`, regular, undefined, creditFor(branding), hash);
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
	await drawReportHeader(doc, cursor, input.header, title, regular, contentWidth);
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
			drawMarkerTag(cursor.page, label, x, cursor.y, bold, seg.color);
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
		s(` · Generated ${input.generatedAtDisplay}`),
		regular,
		input.branding,
		input.sha256Full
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
	/** Horizontal tag position: the exact spot (default) or the left page margin. */
	tagPlacement?: PdfTagPlacementMode;
	/** Print the small "Generated with Cesvu.com" credit in the footer of the inserted notes pages (never on the user's own pages). Omitted = on. */
	branding?: boolean;
	/** Header block on the first inserted notes page (never on the user's own pages). Omitted = none. */
	header?: ReportHeader;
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
 *    the content.
 *  - 'exact' (the default): on the spot the note was dropped / the word it follows. A note with no saved spot is placed as near as the app can tell, which can be the left edge of the page.
 */
export type PdfTagPlacementMode = 'margin' | 'exact';

/** Text size of a margin-mode tag; small so it covers little of a narrow page margin. */
const MARGIN_TAG_SIZE = 7;

/**
 * The viewer's note pin (PdfViewer.svelte): a 16×20 teardrop whose round head
 * is on top and whose tip is at bottom-centre. The tip is what marks the spot.
 */
const PIN_VIEW_W = 16;
const PIN_VIEW_H = 20;
const PIN_PATH =
	'M8 0 C3.6 0 0 3.6 0 8 C0 13 8 20 8 20 C8 20 16 13 16 8 C16 3.6 12.4 0 8 0 Z';

/** A tag with its geometry resolved, in the page's DISPLAY space. */
interface LaidOutTag {
	page: PDFPage;
	pageNumber: number;
	label: string;
	/** Pin colour of the notes on this tag; absent = default yellow. */
	color?: NoteColor;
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
		laid.push({ page, pageNumber: p.pageNumber, label, fontSize, w, h, dx, dy, pinned, box, rot, dispW, dispH, color: p.color });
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
		// The pin's tip marks the spot: the centre of the tag box, in display
		// space. Everything below is laid out in the pin's own upright frame
		// (offsets from the tip, y up) and rotated to the page's rotation.
		const tipPt = pdfPointFromFractions((t.dx + t.w / 2) / t.dispW, (t.dy - t.h / 2) / t.dispH, t.box);
		const rad = (t.rot * Math.PI) / 180;
		const cos = Math.cos(rad);
		const sin = Math.sin(rad);
		const at = (ox: number, oy: number) => ({
			x: tipPt.x + ox * cos - oy * sin,
			y: tipPt.y + ox * sin + oy * cos
		});
		// Pin scale: wide enough that the number fits inside the round head.
		const textW = bold.widthOfTextAtSize(t.label, t.fontSize);
		const s = Math.max(0.7, (textW + 4) / PIN_VIEW_W);
		const angle = degrees(t.rot);
		const edgeHex = (t.color ? explicitPalette(t.color)?.edge : undefined) ?? '#78350f';
		// Path origin is the path's top-left; the tip is at (8s, -20s) relative to it.
		const pinOrigin = at(-(PIN_VIEW_W / 2) * s, PIN_VIEW_H * s);
		t.page.drawSvgPath(PIN_PATH, {
			x: pinOrigin.x,
			y: pinOrigin.y,
			scale: s,
			rotate: angle,
			color: markerFill(t.color),
			borderColor: parseHexColor(edgeHex) ?? rgb(0.47, 0.2, 0.06),
			borderWidth: 0.8
		});
		// Label centred in the round head, which sits 12s above the tip.
		const headCentre = { x: 0, y: 12 * s };
		const labelAt = at(headCentre.x - textW / 2, headCentre.y - t.fontSize * 0.35);
		t.page.drawText(t.label, {
			x: labelAt.x,
			y: labelAt.y,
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

	await drawPdfTags(originalPages, input.placements, bold, input.tagPlacement ?? 'exact', onProgress);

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

	// The header goes on the first inserted notes page only, so the user's own pages stay untouched.
	await drawReportHeader(doc, cursor, input.header, s(input.title), regular, contentWidth);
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
	const footerDetail = s(` · Generated ${input.generatedAtDisplay}`);
	front.forEach((p, idx) => {
		drawFooterOnPage(p.page, footerName, footerDetail, `Notes ${idx + 1} of ${front.length}`, regular, undefined, creditFor(input.branding), input.sha256Full);
	});

	const bytes = await doc.save();
	return {
		bytes,
		replacedCharacterCount: replacedCount,
		originalPageCount,
		frontPageCount: front.length
	};
}

