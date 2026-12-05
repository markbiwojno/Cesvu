/**
 * src/lib/report/benford-report.ts — pure first-digit (Benford) analysis for
 * the "Benford's Law Analysis" Generate Report option.
 *
 * Same shape as outlier-report.ts: operates on the neutral {@link ParsedRow}
 * rows report-worker.ts already builds, so it is unit-testable without
 * `xlsx` or a Worker.
 *
 * WHAT IT DOES
 *   Compares how often each digit 1–9 appears FIRST in a numeric column with
 *   the frequencies Benford's Law predicts, P(d) = log10(1 + 1/d).
 *
 * WORDING IS DELIBERATELY NEUTRAL
 *   The report describes how CLOSE the column is to the Benford pattern
 *   ("Very close fit" … "Weak fit"). It never says "risk", "suspicious" or
 *   "flag": a difference has many innocent causes and is not evidence of any
 *   particular explanation.
 *
 * FIT SCALE
 *   Headline figure is MAD (mean absolute deviation between observed and
 *   expected digit shares). The cut-offs are Nigrini's published first-digit
 *   bands (Nigrini 2012, "Benford's Law: Applications for Forensic
 *   Accounting, Auditing, and Fraud Detection"): < 0.006 close conformity,
 *   0.006–0.012 acceptable, 0.012–0.015 marginally acceptable, > 0.015
 *   nonconformity. Only the labels are ours.
 *
 * WHEN NO FIT IS REPORTED
 *   A column that can't be tested never gets a fit label (it must not read as
 *   a "good" or "bad" result): too few usable values, or values spanning too
 *   few orders of magnitude for the test to be informative.
 *
 * Designed so second-digit / first-two-digit tests can be added later: the
 * digit extraction and expected distribution are the only digit-specific parts.
 */

import type { ParsedRow } from './summary-report.js';
import type { ReportTableSection, ReportLine, ReportVisuals } from './pdf-writer.js';

export type BenfordFit = 'very-close' | 'close' | 'partial' | 'weak';
export type BenfordStatus = 'ok' | 'not-enough-values' | 'not-suited';
export type BenfordReportDetail = 'summary' | 'summary-and-detail';

/** Minimum usable (non-zero numeric) values for a reliable first-digit test. */
export const MIN_BENFORD_VALUES = 100;
/** Minimum spread, in orders of magnitude (log10(max/min)), for the test to be informative. */
export const MIN_BENFORD_ORDERS = 2;
/** MAD cut-offs (Nigrini 2012, first digit). */
export const MAD_VERY_CLOSE = 0.006;
export const MAD_CLOSE = 0.012;
export const MAD_PARTIAL = 0.015;
/** |z| above which a single digit's difference is considered notable (5%, two-sided). */
export const Z_CRITICAL = 1.96;
/** Sample rows listed per over-represented digit. The true total is always stated. */
export const MAX_SAMPLE_ROWS_PER_DIGIT = 25;
/** Most-repeated values listed per over-represented digit. */
export const TOP_VALUES_PER_DIGIT = 5;
/** How many of the most-over-represented digits get detail per column. */
const DETAIL_DIGITS_PER_COLUMN = 2;

export const FIT_LABEL: Record<BenfordFit, string> = {
	'very-close': 'Very close fit',
	close: 'Close fit',
	partial: 'Partial fit',
	weak: 'Weak fit'
};

/** One warm hue in four strengths (lighter = closer to the pattern). No red/green:
 *  a traffic-light scale would read as a verdict. */
export const FIT_COLOR: Record<BenfordFit, string> = {
	'very-close': '#8a7a6a',
	close: '#b8714a',
	partial: '#c2410c',
	weak: '#7c2d12'
};

export interface BenfordDigitRow {
	digit: number;
	count: number;
	observed: number;
	expected: number;
	/** observed − expected, as a share (0.079 = +7.9 percentage points). */
	difference: number;
	/** Continuity-corrected z-score for this digit (0 when within rounding). */
	z: number;
}

export interface BenfordColumnResult {
	column: string;
	status: BenfordStatus;
	/** Non-zero numeric values used for the test. */
	usable: number;
	excludedZero: number;
	/** Text / error cells in a column being analysed. Blank cells are not counted. */
	excludedNonNumeric: number;
	/** True when the user opted this column in as text (first number in each value). */
	textMode: boolean;
	/** Values whose number was read from text rather than a true numeric cell. */
	readFromText: number;
	/** log10(max/min) of the usable values (0 when fewer than one). */
	orders: number;
	mad: number | null;
	fit: BenfordFit | null;
	digits: BenfordDigitRow[];
	/** Plain-language note for the unavailable states; '' when status is 'ok'. */
	note: string;
}

/** A value that repeats within the rows behind an over-represented digit. */
export interface BenfordValueCount {
	display: string;
	count: number;
}

/**
 * Capped detail for ONE over-represented digit in ONE column. `totalRows` is
 * the true number of rows starting with that digit; `sampleRows` holds at most
 * {@link MAX_SAMPLE_ROWS_PER_DIGIT} of them, in sheet order.
 */
export interface BenfordDigitDetail {
	column: string;
	digit: number;
	totalRows: number;
	observed: number;
	expected: number;
	sampleRows: { rowNumber: number; display: string }[];
	/** Values appearing at least twice, most frequent first (at most {@link TOP_VALUES_PER_DIGIT}). */
	topValues: BenfordValueCount[];
}

export interface BenfordAnalysis {
	columns: BenfordColumnResult[];
	digitDetails: BenfordDigitDetail[];
}

/** Expected first-digit share, P(d) = log10(1 + 1/d). */
export function expectedShare(digit: number): number {
	return Math.log10(1 + 1 / digit);
}

/**
 * Leading significant digit (1–9) of a finite non-zero number, using its
 * absolute value. toExponential() gives the exact decimal mantissa, so there
 * is no log10 rounding error at powers of ten (e.g. 1000, 0.001).
 */
export function leadingDigit(value: number): number | null {
	if (!Number.isFinite(value) || value === 0) return null;
	const d = Number(Math.abs(value).toExponential()[0]);
	return d >= 1 && d <= 9 ? d : null;
}

/** Map a MAD to the fit scale. */
export function fitFromMad(mad: number): BenfordFit {
	if (mad < MAD_VERY_CLOSE) return 'very-close';
	if (mad < MAD_CLOSE) return 'close';
	if (mad <= MAD_PARTIAL) return 'partial';
	return 'weak';
}

/**
 * First number inside free text, as a float: "Room 12" -> 12, "INV-4021" -> 4021,
 * "$1,234.50 USD" -> 1234.5, "(500)" -> 500, "0.45" -> 0.45 (so its leading
 * digit is 4, not 0), "007" -> 7. Returns null when the text has no digit.
 * Used only for columns the user opts into as "text columns".
 */
export function firstNumberInText(text: string): number | null {
	const m = /\d[\d,]*(?:\.\d+)?|\.\d+/.exec(text);
	if (!m) return null;
	const n = parseFloat(m[0].replace(/,/g, ''));
	return Number.isFinite(n) ? n : null;
}

/**
 * A number stored as TEXT in a numeric column, e.g. an Excel text cell
 * "$1,234.50", "(500)", "1 234", "12%" or "99 USD". The WHOLE string must be
 * an amount: "INV-4021", "N/A", "2024-01-05" and "Room 12" are rejected, so an
 * identifier or date is never read as a value. Returns null when it isn't one.
 */
export function amountFromText(text: string): number | null {
	let s = text.trim();
	if (s === '') return null;
	let negative = false;
	if (/^\(.*\)$/.test(s)) {
		negative = true;
		s = s.slice(1, -1);
	}
	if (/-$/.test(s)) {
		negative = true;
		s = s.slice(0, -1);
	}
	s = s
		// A known currency code only, standing apart from the number ("99 USD",
		// "USD 99"). Never an arbitrary 3-letter prefix: "INV-4021" is an ID.
		.replace(/(?:^|(?<=\s))(?:USD|EUR|GBP|JPY|CAD|AUD|CHF|CNY|INR|MXN)(?=\s|$)/gi, '')
		.replace(/[$\u20ac\u00a3\u00a5%]/g, '')
		.replace(/[\s\u00a0'\u2019,]/g, '');
	if (s.startsWith('-')) {
		negative = !negative;
		s = s.slice(1);
	} else if (s.startsWith('+')) {
		s = s.slice(1);
	}
	if (!/^(?:\d+\.?\d*|\.\d+)$/.test(s)) return null;
	const n = parseFloat(s);
	return Number.isFinite(n) ? (negative ? -n : n) : null;
}

/**
 * True when a column is a running number (almost every value unique and almost
 * all consecutive): invoice numbers, row counters, sequential IDs. These are
 * assigned, not measured, so the test is not informative for them.
 */
export function looksSequential(values: number[]): boolean {
	if (values.length < MIN_BENFORD_VALUES) return false;
	const sorted = [...new Set(values)].sort((a, b) => a - b);
	if (sorted.length / values.length < 0.95 || sorted.length < 2) return false;
	let steps = 0;
	for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] === 1) steps++;
	return steps / (sorted.length - 1) > 0.9;
}

function emptyDigits(): BenfordDigitRow[] {
	return Array.from({ length: 9 }, (_, i) => ({
		digit: i + 1,
		count: 0,
		observed: 0,
		expected: expectedShare(i + 1),
		difference: 0,
		z: 0
	}));
}

interface DigitEntry {
	rowNumber: number;
	display: string;
	digit: number;
}

/**
 * Run the first-digit test over `columns` of already re-parsed rows. Pure.
 * Absolute values are used; zeros, blanks, text and errors are excluded and
 * counted. Columns that can't be tested get a status and a note, never a fit.
 *
 * `textColumns` are columns the user opted into as TEXT: the first number in each cell's
 * displayed text is used (see {@link firstNumberInText}). Other columns also accept a whole-cell
 * amount stored as text (see {@link amountFromText}), which is how Excel text cells are read.
 */
export function analyzeBenford(rows: ParsedRow[], columns: string[], textColumns: ReadonlySet<string> = new Set()): BenfordAnalysis {
	const results: BenfordColumnResult[] = [];
	const perColumnEntries = new Map<string, DigitEntry[]>();

	for (const column of columns) {
		const entries: DigitEntry[] = [];
		let excludedZero = 0;
		let excludedNonNumeric = 0;
		let minAbs = Infinity;
		let maxAbs = 0;
		let readFromText = 0;
		const absValues: number[] = [];
		const textMode = textColumns.has(column);

		rows.forEach((row, i) => {
			const cell = row[column];
			if (!cell || cell.isBlank) return;
			if (cell.isError) {
				excludedNonNumeric++;
				return;
			}
			const numeric = cell.numeric !== null && Number.isFinite(cell.numeric) ? cell.numeric : null;
			let value: number | null;
			if (textMode) {
				// Text column: the first number in what the cell DISPLAYS (a date cell's
				// numeric value is an epoch timestamp, which means nothing here).
				value = firstNumberInText(cell.display) ?? numeric;
				if (numeric === null && value !== null) readFromText++;
			} else {
				value = numeric;
				if (value === null) {
					value = amountFromText(cell.display); // e.g. an Excel text cell "$1,234.50"
					if (value !== null) readFromText++;
				}
			}
			if (value === null) {
				excludedNonNumeric++;
				return;
			}
			const digit = leadingDigit(value);
			if (digit === null) {
				excludedZero++;
				return;
			}
			const abs = Math.abs(value);
			if (abs < minAbs) minAbs = abs;
			if (abs > maxAbs) maxAbs = abs;
			absValues.push(abs);
			entries.push({ rowNumber: i + 1, display: cell.display, digit });
		});

		const usable = entries.length;
		const orders = usable > 0 ? Math.log10(maxAbs / minAbs) : 0;
		const digits = emptyDigits();
		for (const e of entries) digits[e.digit - 1].count++;
		for (const d of digits) {
			d.observed = usable > 0 ? d.count / usable : 0;
			d.difference = d.observed - d.expected;
			if (usable > 0) {
				const se = Math.sqrt((d.expected * (1 - d.expected)) / usable);
				const num = Math.abs(d.difference) - 1 / (2 * usable);
				d.z = num > 0 ? Math.sign(d.difference) * (num / se) : 0;
			}
		}

		const base = { column, usable, excludedZero, excludedNonNumeric, orders, digits, textMode, readFromText };
		if (usable < MIN_BENFORD_VALUES) {
			results.push({
				...base,
				status: 'not-enough-values',
				mad: null,
				fit: null,
				note: `Only ${usable.toLocaleString()} usable value${usable === 1 ? '' : 's'}. At least ${MIN_BENFORD_VALUES} are needed for a reliable comparison.`
			});
			continue;
		}
		if (orders < MIN_BENFORD_ORDERS) {
			results.push({
				...base,
				status: 'not-suited',
				mad: null,
				fit: null,
				note: `Values span about ${orders.toFixed(1)} orders of magnitude. This test is not informative below ${MIN_BENFORD_ORDERS}.`
			});
			continue;
		}
		if (looksSequential(absValues)) {
			results.push({
				...base,
				status: 'not-suited',
				mad: null,
				fit: null,
				note: 'Almost every value is unique and consecutive, like a row counter or ID. Assigned numbers are not expected to follow this pattern.'
			});
			continue;
		}
		const mad = digits.reduce((s, d) => s + Math.abs(d.difference), 0) / 9;
		results.push({ ...base, status: 'ok', mad, fit: fitFromMad(mad), note: '' });
		perColumnEntries.set(column, entries);
	}

	// Row-level detail: for each testable column, the digits that are most
	// over-represented (and statistically notable). Output is deliberately
	// CAPPED: a few sample rows plus the most repeated values, with the true
	// row total kept. Listing every row made a 50K-row sheet an 872-page report.
	const digitDetails: BenfordDigitDetail[] = [];
	for (const r of results) {
		const entries = perColumnEntries.get(r.column);
		if (r.status !== 'ok' || !entries) continue;
		const chosen = r.digits
			.filter((d) => d.difference > 0 && d.z > Z_CRITICAL)
			.sort((a, b) => b.difference - a.difference)
			.slice(0, DETAIL_DIGITS_PER_COLUMN);
		for (const d of chosen) {
			const rows = entries.filter((e) => e.digit === d.digit); // already in row order
			const counts = new Map<string, number>();
			for (const e of rows) {
				const key = e.display.trim();
				counts.set(key, (counts.get(key) ?? 0) + 1);
			}
			const topValues = [...counts.entries()]
				.filter(([, count]) => count >= 2)
				.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
				.slice(0, TOP_VALUES_PER_DIGIT)
				.map(([display, count]) => ({ display, count }));
			digitDetails.push({
				column: r.column,
				digit: d.digit,
				totalRows: rows.length,
				observed: d.observed,
				expected: d.expected,
				sampleRows: rows
					.slice(0, MAX_SAMPLE_ROWS_PER_DIGIT)
					.map((e) => ({ rowNumber: e.rowNumber, display: e.display })),
				topValues
			});
		}
	}

	return { columns: results, digitDetails };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const signedPoints = (n: number) => `${n >= 0 ? '+' : '\u2212'}${Math.abs(n * 100).toFixed(1)} pts`;

/** One-line plain description of a fit, used beside the label in the PDF. */
export function fitDescription(fit: BenfordFit): string {
	switch (fit) {
		case 'very-close':
			return 'Leading digits follow the Benford pattern very closely.';
		case 'close':
			return 'Leading digits follow the Benford pattern, with small differences.';
		case 'partial':
			return 'Leading digits differ noticeably from the Benford pattern.';
		case 'weak':
			return 'Leading digits differ substantially from the Benford pattern.';
	}
}

/** Fixed method text shown at the top of the report. */
export const BENFORD_METHOD_LINES: string[] = [
	"This report compares how often each digit 1\u20139 appears first in a column with the frequencies Benford's Law predicts (30.1% start with 1, falling to 4.6% for 9).",
	'Fit is based on the mean absolute difference (MAD) between observed and expected shares: under 0.006 very close, 0.006\u20130.012 close, 0.012\u20130.015 partial, over 0.015 weak (Nigrini, 2012).',
	'Differences have many possible causes and are not evidence of any particular explanation. Absolute values are used; zeros, blanks and text are excluded.'
];

/** Printed under the method lines when any column was read as text. */
export const BENFORD_TEXT_CAUTION =
	'Text columns use the first number found in each value. Identifier and code columns (zip codes, phone numbers, account numbers) are assigned rather than measured and are not expected to follow this pattern.';

/** How a column's numbers were obtained, for the "Column" cell. */
export function columnModeLabel(c: BenfordColumnResult): string {
	if (c.textMode) return `${c.column} (first number in text)`;
	if (c.readFromText > 0) return `${c.column} (numeric, ${c.readFromText.toLocaleString()} read from text)`;
	return `${c.column} (numeric values)`;
}

function resultText(c: BenfordColumnResult): string {
	const skipped =
		c.excludedNonNumeric > 0
			? ` ${c.excludedNonNumeric.toLocaleString()} value${c.excludedNonNumeric === 1 ? ' had' : 's had'} no number and ${c.excludedNonNumeric === 1 ? 'was' : 'were'} left out.`
			: '';
	if (c.fit) return `${FIT_LABEL[c.fit]}. ${fitDescription(c.fit)}${skipped}`;
	if (c.status === 'not-enough-values') return `Not enough values. ${c.note}${skipped}`;
	return `Not suited to this test. ${c.note}${skipped}`;
}

function samples(lines: ReportLine[], cols: string[], max: number): string[][] {
	return cols.map((_, i) =>
		lines.slice(0, max).map((l) => (l.kind === 'group-header' ? l.label : (l.cells[i] ?? '')))
	);
}

/** One warm hue in four strengths for the gauge bands (lighter = closer to the pattern). */
const GAUGE_BAND_COLORS = ['#ece4da', '#e6c3a4', '#d9895a', '#b3502a'];
/** Where the gauge track ends; a MAD beyond this sits at the right edge. */
export const GAUGE_MAX_MAD = 0.03;

/** Short status text for a gauge row (kept narrow: it is drawn beside the track). */
function gaugeResult(c: BenfordColumnResult): string {
	if (c.fit) return FIT_LABEL[c.fit];
	return c.status === 'not-enough-values' ? 'Not enough values' : 'Not suited';
}

/**
 * The report's charts, as plain specs pdf-writer.ts draws with vector shapes:
 *   - a gauge: one row per column, a dot where its MAD falls on a track banded at
 *     the fit cut-offs (untested columns get an empty track and their reason);
 *   - one digit chart per TESTED column: observed bars with the Benford curve on top.
 * Returns undefined when there is nothing to draw.
 */
export function buildBenfordVisuals(analysis: BenfordAnalysis): ReportVisuals | undefined {
	if (analysis.columns.length === 0) return undefined;
	const bounds = [0, MAD_VERY_CLOSE, MAD_CLOSE, MAD_PARTIAL, GAUGE_MAX_MAD];
	const gauge = {
		heading: 'Fit at a glance',
		max: GAUGE_MAX_MAD,
		marks: [MAD_VERY_CLOSE, MAD_CLOSE, MAD_PARTIAL].map((at) => ({ at, label: at.toFixed(3) })),
		bands: GAUGE_BAND_COLORS.map((color, i) => ({ from: bounds[i], to: bounds[i + 1], color })),
		rows: analysis.columns.map((c) => ({
			label: columnModeLabel(c),
			value: c.mad,
			result: gaugeResult(c),
			color: c.fit ? FIT_COLOR[c.fit] : null
		}))
	};
	const charts = analysis.columns
		.filter((c) => c.status === 'ok')
		.map((c) => ({
			title: columnModeLabel(c),
			subtitle: `${FIT_LABEL[c.fit!]}, MAD ${c.mad!.toFixed(4)}, ${c.usable.toLocaleString()} values`,
			accentColor: FIT_COLOR.partial,
			digits: c.digits.map((d) => ({
				label: String(d.digit),
				observed: d.observed,
				expected: d.expected,
				notable: Math.abs(d.z) > Z_CRITICAL
			}))
		}));
	return { gauge, charts };
}

/**
 * Build the sections pdf-writer.ts draws:
 *   Benford fit by column — usable values, MAD and the fit label (one warm hue
 *   in four strengths, no red/green), or the reason no fit is reported.
 *   Digit comparison — per testable column, observed vs expected share for
 *   digits 1–9 with the difference and z-score (shown only when notable).
 *   Rows behind over-represented digits — summary-and-detail only.
 */
export function buildBenfordSections(
	analysis: BenfordAnalysis,
	detail: BenfordReportDetail
): ReportTableSection[] {
	const sections: ReportTableSection[] = [];

	const sumCols = ['Column', 'Usable values', 'MAD', 'Result'];
	const sumLines: ReportLine[] = analysis.columns.map((c) => ({
		kind: 'data',
		cells: [columnModeLabel(c), c.usable.toLocaleString(), c.mad === null ? '\u2014' : c.mad.toFixed(4), resultText(c)],
		cellColors: [null, null, null, c.fit ? FIT_COLOR[c.fit] : null]
	}));
	sections.push({
		heading: 'Benford fit by column',
		columns: sumCols,
		columnSamples: samples(sumLines, sumCols, 20),
		lines: sumLines
	});

	// The digit charts already show observed vs expected per digit, so the exact
	// counts and z-scores are only added in the detail mode.
	const tested = analysis.columns.filter((c) => c.status === 'ok');
	if (detail === 'summary-and-detail' && tested.length > 0) {
		const cols = ['Digit', 'Count', 'Observed', 'Expected', 'Difference', 'z-score'];
		const lines: ReportLine[] = [];
		for (const c of tested) {
			lines.push({
				kind: 'group-header',
				label: `${columnModeLabel(c)}: ${FIT_LABEL[c.fit!]} (MAD ${c.mad!.toFixed(4)}, ${c.usable.toLocaleString()} values)`
			});
			for (const d of c.digits) {
				lines.push({
					kind: 'data',
					cells: [
						String(d.digit),
						d.count.toLocaleString(),
						pct(d.observed),
						pct(d.expected),
						signedPoints(d.difference),
						Math.abs(d.z) > Z_CRITICAL ? d.z.toFixed(1) : '\u2014'
					]
				});
			}
		}
		sections.push({ heading: 'Digit comparison', columns: cols, columnSamples: samples(lines, cols, 40), lines });
	}

	if (detail === 'summary-and-detail' && analysis.digitDetails.length > 0) {
		// 1) Most repeated values: usually the whole story in a few lines.
		const repCols = ['Value', 'Rows with this value', 'Share of this digit'];
		const repLines: ReportLine[] = [];
		for (const d of analysis.digitDetails) {
			if (d.topValues.length === 0) continue;
			repLines.push({
				kind: 'group-header',
				label: `${d.column}: values starting with ${d.digit} (${d.totalRows.toLocaleString()} rows, ${pct(d.observed)} of values vs ${pct(d.expected)} expected)`
			});
			for (const v of d.topValues) {
				repLines.push({
					kind: 'data',
					cells: [v.display, v.count.toLocaleString(), pct(v.count / d.totalRows)]
				});
			}
		}
		if (repLines.length > 0) {
			sections.push({
				heading: 'Most repeated values behind over-represented digits',
				columns: repCols,
				columnSamples: samples(repLines, repCols, 30),
				lines: repLines
			});
		}

		// 2) A short sample of rows per digit, so a reviewer can jump to the sheet.
		const rowCols = ['Row #', 'Value'];
		const rowLines: ReportLine[] = [];
		for (const d of analysis.digitDetails) {
			const shown = d.sampleRows.length;
			rowLines.push({
				kind: 'group-header',
				label:
					shown < d.totalRows
						? `${d.column}: first ${shown.toLocaleString()} of ${d.totalRows.toLocaleString()} rows starting with ${d.digit}`
						: `${d.column}: all ${d.totalRows.toLocaleString()} rows starting with ${d.digit}`
			});
			for (const r of d.sampleRows) rowLines.push({ kind: 'data', cells: [String(r.rowNumber), r.display] });
		}
		sections.push({
			heading: 'Sample rows',
			columns: rowCols,
			columnSamples: samples(rowLines, rowCols, 50),
			lines: rowLines
		});
	}

	return sections;
}

