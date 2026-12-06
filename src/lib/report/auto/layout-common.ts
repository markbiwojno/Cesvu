/**
* src/lib/report/auto/layout-common.ts - settings and the data quality section
* shared by every specialised layout.
*
* LOCKED content (always in the PDF, whatever the user switches off): the cover
* block (title, file, worksheet, reporting period, currency, as-of date,
* generation date, SHA-256), the headline figures with their calculation basis,
* any caveat that changes a headline figure, and the footer with page numbers.
* The user can only toggle the five optional sections in SectionToggles.
*/

import { formatCount, formatMoney, NOT_AVAILABLE } from './format.js';
import { MONEY_TOLERANCE, type QualityResult } from './data-quality.js';
import { heading, paragraph, noteBox, SIZES, COLORS, text, hasRoom, newPage, type Brand, type Cursor } from './brand.js';
import { table, keyFigures, type TableRowSpec } from './blocks.js';
export { ALL_SECTIONS, DEFAULT_SETTINGS, SECTION_LABELS, resolveSettings } from './settings.js';
export type { SectionToggles, ReportSettings, BrandLogo, Orientation, PageSize } from './settings.js';

export const LISTED_EXCLUDED_ROWS = 40;
export const LISTED_ISSUES = 25;

/** A small heading kept together with the table or list under it (never stranded at the bottom of a page). */
export function subheading(brand: Brand, c: Cursor, str: string): Cursor {
	const cur = hasRoom(brand, c, SIZES.h2 + 3 + 70) ? c : newPage(brand);
	return paragraph(brand, cur, str, { bold: true, size: SIZES.h2, gapAfter: 3 });
}

/** Plain bullet lines for a list of strings. */
export function bullets(brand: Brand, c: Cursor, lines: string[]): Cursor {
	let cur = c;
	for (const line of lines) cur = paragraph(brand, cur, '\u2022 ' + line, { indent: 8, gapAfter: 2 });
	return cur;
}

/** The caveats that must stay beside the headline figures even when the data quality section is off. */
export function headlineCaveats(quality: QualityResult, extra: string[] = [], currency = 'USD'): string[] {
	const out = [...extra];
	if (quality.excluded.length > 0) {
		out.push(quality.excluded.length + ' row(s) were left out of every figure (rows ' + quality.excluded.slice(0, 8).map((e) => e.rowNumber).join(', ') + (quality.excluded.length > 8 ? ', ...' : '') + ').');
	}
	const shifted = [...new Set(quality.totalsShifts.map((x) => x.rowNumber))];
	for (const row of shifted) {
		out.push("The sheet's Total row (row " + row + ') appears shifted by one column: its figures sit under the wrong headings, so it cannot be used as a cross-check.');
	}
	for (const t of quality.totalsChecks) {
		if (!t.matches && !t.equalsSumOf) out.push("The sheet's Total row (row " + t.rowNumber + ') states ' + (t.field === 'net' ? 'a Net Profit total' : 'a ' + t.label + ' total') + ' that differs from the valid rows by ' + formatMoney(Math.abs(t.difference), currency) + '.');
	}
	return out;
}

/** The data quality assessment section. */
export function drawQualitySection(brand: Brand, c: Cursor, quality: QualityResult, currency: string, extraDiscrepancies: string[] = []): Cursor {
	let cur = heading(brand, c, 'Data quality assessment');
	cur = keyFigures(
		brand,
		cur,
		[
			{ label: 'Rows read', value: formatCount(quality.scannedRows) },
			{ label: 'Valid rows used', value: formatCount(quality.valid.length) },
			{ label: 'Rows excluded', value: formatCount(quality.excluded.length), tone: quality.excluded.length > 0 ? 'warn' : 'normal' },
			{ label: 'Totals rows (cross-check)', value: formatCount(quality.totals.length) }
		],
		4
	);
	const notes: string[] = [];
	if (quality.numbersFromText > 0) notes.push(formatCount(quality.numbersFromText) + ' value(s) were stored as text and read as numbers or dates.');
	if (quality.unmappedFields.length > 0) notes.push('No column is mapped for: ' + quality.unmappedFields.join(', ') + '. Figures that need them are shown as n/a.');
	cur = bullets(brand, cur, notes);

	if (quality.excluded.length > 0) {
		cur = subheading(brand, cur, 'Excluded rows (original spreadsheet row numbers)');
		const shown = quality.excluded.slice(0, LISTED_EXCLUDED_ROWS);
		const rows: TableRowSpec[] = shown.map((e) => ({ cells: [String(e.rowNumber), e.reasons.join('; ')] }));
		if (quality.excluded.length > shown.length) rows.push({ cells: ['...', 'and ' + (quality.excluded.length - shown.length) + ' more excluded row(s)'], shade: true });
		cur = table(brand, cur, [{ header: 'Row', weight: 1 }, { header: 'Reason', weight: 7 }], rows);
	} else {
		cur = paragraph(brand, cur, 'No rows were excluded.', { color: COLORS.muted });
	}

	if (quality.missing.length > 0) {
		cur = subheading(brand, cur, 'Missing values (rows kept; the value is unavailable, not zero)');
		cur = table(
			brand,
			cur,
			[{ header: 'Field', weight: 2 }, { header: 'Blank cells', weight: 1.7, align: 'right' }, { header: 'Rows', weight: 4 }, { header: 'Note', weight: 4 }],
			quality.missing.map((m) => ({
				cells: [m.label, formatCount(m.count), m.rows.slice(0, 12).join(', ') + (m.count > 12 ? ', ...' : ''), m.note ?? '']
			}))
		);
	}

	if (quality.fieldIssues.length > 0) {
		cur = subheading(brand, cur, 'Values that could not be read (the row is kept, the value is unavailable)');
		const shown = quality.fieldIssues.slice(0, LISTED_ISSUES);
		const rows: TableRowSpec[] = shown.map((f) => ({ cells: [String(f.rowNumber), f.problem] }));
		if (quality.fieldIssues.length > shown.length) rows.push({ cells: ['...', 'and ' + (quality.fieldIssues.length - shown.length) + ' more'], shade: true });
		cur = table(brand, cur, [{ header: 'Row', weight: 1 }, { header: 'Problem', weight: 7 }], rows);
	}

	if (quality.totalsChecks.length > 0) {
		cur = subheading(brand, cur, "Cross-check against the sheet's Total row");
		cur = table(
			brand,
			cur,
			[
				{ header: 'Field', weight: 3 },
				{ header: 'Total row says', weight: 2, align: 'right' },
				{ header: 'Valid rows give', weight: 2, align: 'right' },
				{ header: 'Difference', weight: 2, align: 'right' },
				{ header: 'Result', weight: 3 }
			],
			quality.totalsChecks.map((t) => ({
				cells: [
					t.label,
					formatMoney(t.stated, currency),
					formatMoney(t.computed, currency),
					formatMoney(t.difference, currency),
					t.matches ? 'Agrees' : t.equalsSumOf ? 'Differs: this figure equals the ' + t.equalsSumOf + ' total (Total row looks shifted)' : t.matchesWithExcluded ? 'Differs: equals the excluded row(s)' : 'Differs'
				],
				color: t.matches ? undefined : 'bad'
			}))
		);
	}

	if (extraDiscrepancies.length > 0) {
		cur = subheading(brand, cur, 'Calculation discrepancies');
		cur = bullets(brand, cur, extraDiscrepancies);
	} else if (quality.totalsChecks.every((t) => t.matches)) {
		cur = paragraph(brand, cur, 'No calculation discrepancies were found against the sheet\'s own columns' + (quality.totalsChecks.length > 0 ? ' and Total row.' : '.'), { color: COLORS.muted });
	}
	return cur;
}

export { noteBox, text, hasRoom, newPage, MONEY_TOLERANCE, NOT_AVAILABLE };