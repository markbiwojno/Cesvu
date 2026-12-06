/**
* src/lib/report/auto/data-quality.ts - decide which rows of a sheet can be used
* for a report, and say why the others cannot.
*
* Rules (all of them visible in the report's data quality summary):
*   - A TOTALS row ("Total", "Grand total", ...) is never counted as data. Its
*     figures are kept and compared with the recomputed sums (cross-check).
*   - A row is EXCLUDED when a required field is blank, an error, or text where
*     a number/date is needed. Its original row number and the reasons are kept.
*   - A blank or invalid OPTIONAL field leaves the row valid; the value is
*     recorded as unavailable (null), counted, and listed - never turned into 0.
*   - A real 0 stays 0. A blank is never 0.
*/

import {
	parseIsoDateText,
	parseNumberText,
	type SheetData,
	type SheetRow,
	type TypedCell
} from './sheet-data.js';

export type FieldType = 'number' | 'date' | 'text';

export interface FieldSpec {
	key: string;
	label: string;
	type: FieldType;
	/** required: a blank or invalid value excludes the row. optional: it is recorded as unavailable. */
	policy: 'required' | 'optional';
	/** Shown in the data quality summary when blanks in this field are expected (e.g. no payment date on an unpaid invoice). */
	blankNote?: string;
	/** false = adding this column up is meaningless (a unit price, a rate, a percentage): the Total row is not cross-checked against it. */
	summable?: boolean;
}

/** Field key -> column index in the sheet (null = not mapped, so the data is not available). */
export type Mapping = Record<string, number | null>;

export type FieldValue = number | string | null;

export interface ValidRow {
	rowNumber: number;
	/** Number fields: the number. Date fields: epoch ms (UTC). Text fields: the text. null = unavailable. */
	values: Record<string, FieldValue>;
}

export interface ExcludedRow {
	rowNumber: number;
	reasons: string[];
}

export interface FieldIssue {
	rowNumber: number;
	field: string;
	problem: string;
}

export interface MissingCount {
	field: string;
	label: string;
	count: number;
	/** Up to MAX_LISTED row numbers. */
	rows: number[];
	/** Why blanks may be expected, when the report knows. */
	note?: string;
}

export interface TotalsRow {
	rowNumber: number;
	values: Record<string, number | null>;
	/** Numbers found in a Total row under a TEXT column (a sign the row is shifted). */
	stray: Array<{ label: string; value: number }>;
}

export interface TotalsCheck {
	field: string;
	label: string;
	rowNumber: number;
	stated: number;
	/** Sum over the valid rows. */
	computed: number;
	difference: number;
	matches: boolean;
	/** Sum that also counts excluded rows that hold a number in this column (explains some gaps). */
	computedWithExcluded: number;
	matchesWithExcluded: boolean;
	/** When the stated figure is not this column's sum but IS the sum of another column, that column's label. */
	equalsSumOf?: string;
}

/** A Total-row figure that sits under the wrong heading: it equals the sum of a different column. */
export interface TotalsShift {
	rowNumber: number;
	/** The heading the figure sits under. */
	column: string;
	stated: number;
	/** The column whose sum it actually equals. */
	equalsSumOf: string;
}

export interface QualityResult {
	sheetName: string;
	/** Data rows looked at (blank rows are not counted). */
	scannedRows: number;
	valid: ValidRow[];
	excluded: ExcludedRow[];
	totals: TotalsRow[];
	fieldIssues: FieldIssue[];
	missing: MissingCount[];
	/** Numbers that were stored as text and read as numbers. */
	numbersFromText: number;
	totalsChecks: TotalsCheck[];
	/** Total-row figures that look shifted under the wrong heading. */
	totalsShifts: TotalsShift[];
	/** Mapped fields (by key) that have no column, so their figures are not available. */
	unmappedFields: string[];
}

export const MAX_LISTED = 50;
/** Differences smaller than this (one cent, plus float noise) count as equal. */
export const MONEY_TOLERANCE = 0.005;

const TOTAL_LABEL = /^\s*(grand\s+|sub[-\s]?)?totals?\b/i;

/** True when the row's label cell says "Total" and no other cell holds identifying text. */
export function isTotalsRow(row: SheetRow): boolean {
	const nonBlank = row.cells.filter((c) => c.kind !== 'blank');
	if (nonBlank.length === 0) return false;
	const first = nonBlank[0];
	if (first.kind !== 'text' || !TOTAL_LABEL.test(first.text)) return false;
	// "Total Solutions Inc" is a name, not a totals row: its other text cells are filled.
	return nonBlank.slice(1).every((c) => c.kind !== 'text');
}

interface Read {
	value: FieldValue;
	/** Set when the cell is blank. */
	blank: boolean;
	/** Set when the cell holds something unusable. */
	problem: string | null;
	fromText: boolean;
}

function describe(cell: TypedCell): string {
	if (cell.kind === 'error') return 'an error value' + (cell.text ? ' (' + cell.text + ')' : '');
	if (cell.kind === 'text') return "text '" + (cell.text.length > 30 ? cell.text.slice(0, 27) + '...' : cell.text) + "'";
	if (cell.kind === 'date') return 'a date';
	if (cell.kind === 'boolean') return 'a true/false value';
	return 'a number';
}

/** Read one cell as the type the field needs. */
export function readField(cell: TypedCell, type: FieldType): Read {
	if (cell.kind === 'blank') return { value: null, blank: true, problem: null, fromText: false };
	if (cell.kind === 'error') return { value: null, blank: false, problem: 'contains ' + describe(cell), fromText: false };
	if (type === 'text') {
		return { value: cell.text.trim(), blank: false, problem: null, fromText: false };
	}
	if (type === 'number') {
		if (cell.kind === 'number') return { value: cell.num, blank: false, problem: null, fromText: false };
		if (cell.kind === 'text') {
			const n = parseNumberText(cell.text);
			if (n !== null) return { value: n, blank: false, problem: null, fromText: true };
		}
		return { value: null, blank: false, problem: 'contains ' + describe(cell) + ', not a number', fromText: false };
	}
	// date
	if (cell.kind === 'date') return { value: cell.num, blank: false, problem: null, fromText: false };
	if (cell.kind === 'text') {
		const d = parseIsoDateText(cell.text);
		if (d !== null) return { value: d, blank: false, problem: null, fromText: true };
	}
	return { value: null, blank: false, problem: 'contains ' + describe(cell) + ', not a date', fromText: false };
}

/**
* Classify every row of a sheet against the fields of a report and the user's
* mapping. Pure: reads only its arguments.
*/
export function classifyRows(sheet: SheetData, specs: FieldSpec[], mapping: Mapping): QualityResult {
	const valid: ValidRow[] = [];
	const excluded: ExcludedRow[] = [];
	const totals: TotalsRow[] = [];
	const fieldIssues: FieldIssue[] = [];
	const missingRows = new Map<string, number[]>();
	const missingTotals = new Map<string, number>();
	let numbersFromText = 0;

	const unmappedFields = specs.filter((s) => mapping[s.key] === null || mapping[s.key] === undefined).map((s) => s.key);
	const numberSpecs = specs.filter((s) => s.type === 'number');
	/** Per number field: numbers found in excluded rows (for the "with excluded" sum). */
	const excludedNumbers = new Map<string, number>(numberSpecs.map((s) => [s.key, 0]));

	for (const row of sheet.rows) {
		if (isTotalsRow(row)) {
			const values: Record<string, number | null> = {};
			for (const s of numberSpecs) {
				const col = mapping[s.key];
				const r = col == null ? null : readField(row.cells[col], 'number');
				values[s.key] = r && typeof r.value === 'number' ? r.value : null;
			}
			const stray: Array<{ label: string; value: number }> = [];
			for (const s of specs) {
				const col = mapping[s.key];
				if (s.type !== 'text' || col === null || col === undefined) continue;
				const cell = row.cells[col];
				if (cell && cell.kind === 'number' && cell.num !== null) stray.push({ label: s.label, value: cell.num });
			}
			totals.push({ rowNumber: row.rowNumber, values, stray });
			continue;
		}

		const values: Record<string, FieldValue> = {};
		const reasons: string[] = [];
		const rowFromText: number[] = [];
		// Missing/invalid optional values are only counted for rows that stay valid.
		const rowMissing: string[] = [];
		const rowIssues: FieldIssue[] = [];
		for (const s of specs) {
			const col = mapping[s.key];
			if (col === null || col === undefined) {
				values[s.key] = null;
				continue;
			}
			const cell = row.cells[col] ?? { kind: 'blank', num: null, text: '', hasFormula: false, formula: null };
			const r = readField(cell, s.type);
			values[s.key] = r.value;
			if (r.fromText) rowFromText.push(1);
			if (r.problem) {
				if (s.policy === 'required') reasons.push(s.label + ' ' + r.problem);
				else rowIssues.push({ rowNumber: row.rowNumber, field: s.key, problem: s.label + ' ' + r.problem });
			} else if (r.blank) {
				if (s.policy === 'required') reasons.push('Missing required value: ' + s.label);
				else rowMissing.push(s.key);
			}
		}

		if (reasons.length > 0) {
			excluded.push({ rowNumber: row.rowNumber, reasons });
			for (const s of numberSpecs) {
				const col = mapping[s.key];
				if (col == null) continue;
				const r = readField(row.cells[col], 'number');
				if (typeof r.value === 'number') excludedNumbers.set(s.key, (excludedNumbers.get(s.key) ?? 0) + r.value);
			}
		} else {
			numbersFromText += rowFromText.length;
			valid.push({ rowNumber: row.rowNumber, values });
			fieldIssues.push(...rowIssues);
			for (const key of rowMissing) {
				const list = missingRows.get(key) ?? [];
				missingTotals.set(key, (missingTotals.get(key) ?? 0) + 1);
				if (list.length < MAX_LISTED) list.push(row.rowNumber);
				missingRows.set(key, list);
			}
		}
	}

	const missing: MissingCount[] = specs
		.filter((s) => (missingTotals.get(s.key) ?? 0) > 0)
		.map((s) => ({ field: s.key, label: s.label, count: missingTotals.get(s.key) ?? 0, rows: missingRows.get(s.key) ?? [], note: s.blankNote }));

	// Sum of every number field over the valid rows (the Total row is checked against these).
	const sums = new Map<string, number>();
	for (const s of numberSpecs) {
		let sum = 0;
		for (const v of valid) {
			const x = v.values[s.key];
			if (typeof x === 'number') sum += x;
		}
		sums.set(s.key, sum);
	}
	const sumSpecs = numberSpecs.filter((s) => s.summable !== false);
	const totalsShifts: TotalsShift[] = [];
	const totalsChecks: TotalsCheck[] = [];
	for (const t of totals) {
		for (const s of numberSpecs) {
			const stated = t.values[s.key];
			if (stated === null || stated === undefined) continue;
			const tol = MONEY_TOLERANCE + 1e-9 * Math.abs(stated);
			const ownOk = s.summable !== false && Math.abs((sums.get(s.key) ?? 0) - stated) <= tol;
			let equalsSumOf: string | undefined;
			if (!ownOk && stated !== 0) {
				const other = sumSpecs.find((o) => o.key !== s.key && Math.abs((sums.get(o.key) ?? 0) - stated) <= tol);
				if (other) {
					equalsSumOf = other.label;
					totalsShifts.push({ rowNumber: t.rowNumber, column: s.label, stated, equalsSumOf: other.label });
				}
			}
			if (s.summable === false) continue;
			const computed = sums.get(s.key) ?? 0;
			const withExcluded = computed + (excludedNumbers.get(s.key) ?? 0);
			totalsChecks.push({
				field: s.key,
				label: s.label,
				rowNumber: t.rowNumber,
				stated,
				computed,
				difference: computed - stated,
				matches: Math.abs(computed - stated) <= tol,
				computedWithExcluded: withExcluded,
				matchesWithExcluded: Math.abs(withExcluded - stated) <= tol,
				equalsSumOf
			});
		}
	}
	// A number sitting under a text heading in the Total row that equals a column sum: the row is shifted.
	for (const t of totals) {
		for (const st of t.stray) {
			const other = sumSpecs.find((o) => Math.abs((sums.get(o.key) ?? 0) - st.value) <= MONEY_TOLERANCE + 1e-9 * Math.abs(st.value));
			if (other && st.value !== 0) totalsShifts.push({ rowNumber: t.rowNumber, column: st.label, stated: st.value, equalsSumOf: other.label });
		}
	}

	return {
		sheetName: sheet.name,
		scannedRows: sheet.rows.length,
		valid,
		excluded,
		totals,
		fieldIssues,
		missing,
		numbersFromText,
		totalsChecks,
		totalsShifts,
		unmappedFields
	};
}