/**
 * src/lib/report/group-types.ts — shared shapes and constants for "compare within a category"
 * outliers (see group-outliers.ts).
 */

/** Smallest category that gets its own fences; fewer rows than this are too few to judge. */
export const MIN_GROUP_ROWS = 20;
/** Most detail rows listed per column (most unusual first); counts are never capped. */
export const MAX_GROUP_DETAIL_ROWS = 2_000;
/** Label for rows whose category is too small to judge. */
export const OTHER_GROUP = 'Other (too few rows to compare)';

export interface GroupSpec {
	/** The label column (a code or category, never an amount). */
	column: string;
	/** Compare on the first N digits of the code; omitted = the whole value as written. */
	digits?: number;
	/** With no digits chosen: start at the longest code and combine small categories into broader
	 *  ones (shorter prefixes). Omitted/false with no digits = the exact value only. */
	rollup?: boolean;
}

export interface GroupSummaryRow {
	group: string;
	rows: number;
	flagged: number;
	/** Typical range (the fences, in the column's own units); null when not judged. */
	lo: number | null;
	hi: number | null;
	median: number | null;
	note?: string;
}

export interface GroupDetailRow {
	rowNumber: number;
	group: string;
	display: string;
	typical: string;
	gap: string;
}

export interface GroupColumnResult {
	column: string;
	tested: number;
	notTestable: number;
	/** Rows in a category too small to judge (counted, never flagged). */
	unjudged: number;
	groupCount: number;
	flaggedCount: number;
	groups: GroupSummaryRow[];
	details: GroupDetailRow[];
}

export interface GroupOutlierAnalysis {
	groupColumn: string;
	digits?: number;
	/** True when small categories were combined automatically from the longest code. */
	auto?: boolean;
	columns: GroupColumnResult[];
	totalFlagged: number;
}

export function fmtNum(n: number): string {
	return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/** The category label for one row at prefix length `len` (null len = as written). */
export function labelOf(display: string, len: number | null): string {
	const text = display.trim();
	if (text === '') return '(blank)';
	if (len === null) return text;
	const digits = text.replace(/\D/g, '');
	return digits === '' ? text : digits.slice(0, len);
}
