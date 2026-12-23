/**
 * src/lib/components/workspace/row-details.ts — pure helpers for the Row Details pane.
 *
 * The pane shows one selected CSV/Excel row as a vertical list (column name → value) so a wide
 * row can be read and copied without scrolling horizontally.
 */

/** Characters shown before a long value is cut with "Show full value". */
export const PREVIEW_LIMIT = 120;

/** Columns above which the pane offers a column-name search box. */
export const SEARCH_THRESHOLD = 12;

export interface RowEntry {
	column: string;
	/** Display value, never null/undefined. */
	value: string;
	/** True when the cell is blank. */
	empty: boolean;
}

import { runsContain } from '$lib/stores/note-range.js';

export interface NoteLike {
	id: string;
	body: string;
	color?: 'green' | 'red';
	anchor:
		| { kind: 'prose'; offset: number }
		| { kind: 'cell'; sheet: string; column: string; rowIndex: number }
		| { kind: 'range'; sheet: string; cols: { column: string; runs: [number, number][] }[] }
		| { kind: 'row'; sheet: string; runs: [number, number][] };
}

/**
 * Whole-row notes (made from the row number) on one row. Same shape as the values of
 * {@link notesForRow}; `number` is the 1-based position in the notes list, like the pin shows.
 */
export function rowNotesFor(
	notes: readonly NoteLike[],
	rowIdx: number | null | undefined,
	sheet?: string
): { id: string; body: string; number: number }[] {
	const out: { id: string; body: string; number: number }[] = [];
	if (typeof rowIdx !== 'number') return out;
	notes.forEach((n, i) => {
		if (n.anchor.kind !== 'row') return;
		if (sheet !== undefined && n.anchor.sheet !== sheet) return;
		if (runsContain(n.anchor.runs, rowIdx)) out.push({ id: n.id, body: n.body, number: i + 1 });
	});
	return out;
}

export function stringifyValue(v: unknown): string {
	if (v === null || v === undefined) return '';
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
	return String(v);
}

/**
 * Ordered entries for one row. `columns` (the table's column order) wins over object key order;
 * `__`-prefixed internal keys are never shown. Columns missing from `columns` but present on the
 * row are appended so no data is hidden. `fullValues` (Excel's un-abbreviated dates) overrides the
 * displayed value for that column.
 */
export function rowEntries(
	rowData: Record<string, unknown> | null | undefined,
	columns?: readonly string[] | null,
	fullValues?: Record<string, string> | null
): RowEntry[] {
	if (!rowData) return [];
	const order: string[] = [];
	const seen = new Set<string>();
	for (const c of columns ?? []) {
		if (c.startsWith('__') || seen.has(c)) continue;
		seen.add(c);
		order.push(c);
	}
	for (const k of Object.keys(rowData)) {
		if (k.startsWith('__') || seen.has(k)) continue;
		seen.add(k);
		order.push(k);
	}
	return order.map((column) => {
		const full = fullValues?.[column];
		const value = full !== undefined ? full : stringifyValue(rowData[column]);
		return { column, value, empty: value.trim() === '' };
	});
}

/** Preview of a value: the first `limit` characters plus whether anything was cut. */
export function truncate(value: string, limit: number = PREVIEW_LIMIT): { text: string; cut: boolean } {
	if (value.length <= limit) return { text: value, cut: false };
	return { text: value.slice(0, limit).trimEnd(), cut: true };
}

/** Keep one-line-per-column copy output intact when a value contains line breaks. */
function oneLine(v: string): string {
	return v.replace(/\r\n|\r|\n/g, ' ').replace(/\t/g, ' ');
}

/** `Column<TAB>Value` per line — pastes cleanly into Excel, Docs or an email. */
export function rowToText(entries: readonly RowEntry[]): string {
	return entries.map((e) => `${e.column}\t${oneLine(e.value)}`).join('\n');
}

/**
 * What Ctrl/Cmd+C copies: the selected cell's full value, or — with no column (a row selection) —
 * the whole row as one tab-separated line, like "Copy row" in the table's context menu.
 * Returns null when there is nothing to copy (a column that isn't in the row).
 */
export function selectionCopyText(entries: readonly RowEntry[], column: string | null): string | null {
	if (entries.length === 0) return null;
	if (column === null) return entries.map((e) => oneLine(e.value)).join('\t');
	const hit = entries.find((e) => e.column === column);
	return hit ? hit.value : null;
}

/** Case-insensitive column-name filter. Blank query keeps everything. */
export function filterEntries(entries: readonly RowEntry[], query: string, hideEmpty = false): RowEntry[] {
	const q = query.trim().toLowerCase();
	return entries.filter((e) => (!hideEmpty || !e.empty) && (q === '' || e.column.toLowerCase().includes(q) || e.value.toLowerCase().includes(q)));
}

/**
 * Cell notes on one row, grouped by column. Matches the viewers' own `column + rowIndex` rule:
 * column-level notes (rowIndex -1) and prose notes are ignored. `sheet` is compared only when
 * given (Excel); CSV selections carry no sheet and CSV notes aren't sheet-filtered.
 * `number` is the note's 1-based position in the notes list — the number its pin shows.
 */
export function notesForRow(
	notes: readonly NoteLike[],
	rowIdx: number | null | undefined,
	sheet?: string
): Map<string, { id: string; body: string; number: number; color?: 'green' | 'red' }[]> {
	const out = new Map<string, { id: string; body: string; number: number; color?: 'green' | 'red' }[]>();
	if (typeof rowIdx !== 'number') return out;
	notes.forEach((n, i) => {
		if (n.anchor.kind === 'prose' || n.anchor.kind === 'row') return;
		if (sheet !== undefined && n.anchor.sheet !== sheet) return;
		const cols = n.anchor.kind === 'cell'
			? (n.anchor.rowIndex === rowIdx ? [n.anchor.column] : [])
			: n.anchor.cols.filter((c) => runsContain(c.runs, rowIdx)).map((c) => c.column);
		for (const column of cols) {
			const list = out.get(column) ?? [];
			list.push({ id: n.id, body: n.body, number: i + 1, color: n.color });
			out.set(column, list);
		}
	});
	return out;
}
