/**
 * src/lib/report/cell-commentary-report.ts — pure data prep for the "Cell
 * Commentary Report".
 *
 * Takes the user's cell-anchored notes (notesStore.ts) + the workbook's row
 * buffer (workspace.workbook) and produces plain table rows: Note content,
 * Cell content, Row number — ready to hand to pdf-writer.ts's existing
 * ReportTableSection machinery (no new PDF layout code needed; this report
 * reuses buildReportPdf()'s single-section table renderer).
 *
 * No DOM, no Worker dependency — this is cheap enough (N notes, each a
 * single row lookup) to run entirely synchronously on the main thread
 * before handing off to the Worker purely for the PDF draw/save step.
 */

import type { Note, CellAnchor, RangeAnchor } from '$lib/stores/notesStore.svelte.js';
import { describeRange, rangeFirstCell } from '$lib/stores/note-range.js';
import type { Sheet } from '$lib/data/workbook.js';
import type { ReportTableSection, ReportLine, CommentBlock } from './pdf-writer.js';
import { DEFAULT_AUTHOR } from '$lib/stores/note-default-author.js';

/** Red used for author names in the compact list (the row layout draws its own red). */
export const AUTHOR_RED_HEX = '#C00000';

/**
* The author to print for a note, or null when none should be shown: a note by the default
* author ("You", ignoring case and surrounding spaces) or with a blank author prints no author.
*/
export function authorToShow(author: string | null | undefined): string | null {
	const name = (author ?? '').replace(/\s+/g, ' ').trim();
	if (name === '' || name.toLowerCase() === DEFAULT_AUTHOR.toLowerCase()) return null;
	return name;
}

export interface CellCommentaryRow {
	sheet: string;
	column: string;
	/** -1 = column-level note (no specific row). */
	rowIndex: number;
	/** 1-based row number for display, or null for column-level notes. */
	rowNumber: number | null;
	/** The actual cell value, or null for column-level notes / unresolved rows. */
	cellContent: string | null;
	noteBody: string;
	author: string;
	createdAt: number;
}

/**
 * Build one {@link CellCommentaryRow} per cell-anchored note, optionally
 * restricted to a single sheet, sorted NEWEST FIRST (createdAt descending)
 * per the product requirement — independent of notesStore's internal
 * position-based ordering (which sorts by anchor, not creation time).
 *
 * Column-level notes (anchor.rowIndex === -1) are INCLUDED, with
 * `rowNumber: null` and `cellContent: null` — the PDF renders these as
 * "(whole column)" / "—" rather than being dropped.
 */
export function buildCellCommentaryRows(
	notes: Note[],
	sheets: Sheet[],
	sheetFilter: string | null,
	order: CellCommentaryOrder = 'newest'
): CellCommentaryRow[] {
	const sheetByName = new Map(sheets.map((s) => [s.name, s]));

	const cellNotes = notes.filter(
		(n): n is Note & { anchor: CellAnchor | RangeAnchor } =>
			(n.anchor.kind === 'cell' || n.anchor.kind === 'range') && (sheetFilter === null || n.anchor.sheet === sheetFilter)
	);

	const rows: CellCommentaryRow[] = cellNotes.map((n) => {
		if (n.anchor.kind === 'range') {
			// ONE row per multi-cell note: the columns, the first row, and the range as the cell text.
			const first = rangeFirstCell(n.anchor);
			const firstRow = first ? first.row : 0;
			return {
				sheet: n.anchor.sheet,
				column: n.anchor.cols.map((c) => c.column).join(', '),
				rowIndex: firstRow,
				rowNumber: firstRow + 1,
				cellContent: describeRange(n.anchor),
				noteBody: n.body,
				author: n.author,
				createdAt: n.createdAt
			};
		}
		const { sheet, column, rowIndex } = n.anchor;
		const isColumnLevel = rowIndex === -1;
		const sourceSheet = sheetByName.get(sheet);
		const cellContent = isColumnLevel
			? null
			: (sourceSheet?.rows[rowIndex]?.[column] ?? null);
		return {
			sheet,
			column,
			rowIndex,
			rowNumber: isColumnLevel ? null : rowIndex + 1,
			cellContent,
			noteBody: n.body,
			author: n.author,
			createdAt: n.createdAt
		};
	});

	if (order === 'row') {
		// Sheet (tab order), then row, then column position, then oldest first. Column-level
		// notes have no row, so they go after the row notes of the same sheet order.
		const pos = sheetPositions(sheets);
		rows.sort((a, b) => {
			const colLevel = (a.rowNumber === null ? 1 : 0) - (b.rowNumber === null ? 1 : 0);
			if (colLevel !== 0) return colLevel;
			return (
				pos.sheet(a.sheet) - pos.sheet(b.sheet) ||
				a.sheet.localeCompare(b.sheet) ||
				(a.rowIndex - b.rowIndex) ||
				pos.column(a.sheet, a.column) - pos.column(b.sheet, b.column) ||
				a.column.localeCompare(b.column) ||
				a.createdAt - b.createdAt
			);
		});
		return rows;
	}
	// Newest first.
	rows.sort((a, b) => b.createdAt - a.createdAt);
	return rows;
}

/** How the report is ordered: newest comment first, or by row from the lowest. */
export type CellCommentaryOrder = 'newest' | 'row';

/** Where a sheet and a column sit in the workbook; unknown ones sort last. */
function sheetPositions(sheets: Sheet[]) {
	const sheetIdx = new Map(sheets.map((s, i) => [s.name, i]));
	const colIdx = new Map(sheets.map((s) => [s.name, new Map(s.headers.map((h, i) => [h, i]))]));
	return {
		sheet: (name: string): number => sheetIdx.get(name) ?? Number.MAX_SAFE_INTEGER,
		column: (sheet: string, column: string): number => colIdx.get(sheet)?.get(column) ?? Number.MAX_SAFE_INTEGER
	};
}

/** Distinct sheet names that have at least one cell-anchored note — drives
 *  the report's sheet picker (only sheets worth offering). */
export function sheetsWithCellNotes(notes: Note[]): string[] {
	const names = new Set<string>();
	for (const n of notes) {
		if (n.anchor.kind === 'cell' || n.anchor.kind === 'range') names.add(n.anchor.sheet);
	}
	return [...names];
}

/** Format one row's cell content for display — "(whole column)" for
 *  column-level notes, "(blank)" for an empty/missing cell value. */
export function formatCellContent(row: CellCommentaryRow): string {
	if (row.rowNumber === null) return '(whole column)';
	// null = the row could not be looked up (another sheet name, or a row past the display
	// buffer of a large sheet); that is NOT the same as an empty cell, so say so.
	if (row.cellContent === null) return '(row not available)';
	if (row.cellContent === '') return '(blank)';
	return row.cellContent;
}

/** Format one row's row-number column — blank for column-level notes. */
export function formatRowNumber(row: CellCommentaryRow): string {
	return row.rowNumber === null ? '—' : String(row.rowNumber);
}

/**
 * Build the single table section pdf-writer.ts draws for this report:
 * Sheet · Column · Row · Cell content · Note, newest-first (rows are
 * already sorted that way by buildCellCommentaryRows()).
 */
export function buildCellCommentarySection(rows: CellCommentaryRow[]): ReportTableSection {
	// An Author column appears only when some note has an author other than the default; notes
	// by the default author leave it blank so the names that matter stand out.
	const showAuthors = rows.some((r) => authorToShow(r.author) !== null);
	const columns = ['Sheet', 'Column', 'Row', 'Cell Content', 'Note', ...(showAuthors ? ['Author'] : [])];
	const lines: ReportLine[] = rows.map((r) => {
		const base = [r.sheet, r.column, formatRowNumber(r), formatCellContent(r), r.noteBody || '(empty note)'];
		if (!showAuthors) return { kind: 'data' as const, cells: base };
		const by = authorToShow(r.author);
		return {
			kind: 'data' as const,
			cells: [...base, by !== null ? `By: ${by}` : ''],
			cellColors: [null, null, null, null, null, by !== null ? AUTHOR_RED_HEX : null]
		};
	});
	const columnSamples = columns.map((_, i) =>
		lines.slice(0, 20).map((l) => (l.kind === 'group-header' ? l.label : (l.cells[i] ?? '')))
	);
	return { heading: 'Cell Commentary', columns, columnSamples, lines };
}

/** Which layout the report uses. */
export type CellCommentaryLayout = 'context' | 'compact';

/** Notes are shown as "2026-11-03 09:15 UTC" so the same file always prints the same text. */
export function formatNoteTime(ms: number): string {
	return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function commentLabel(column: string, r: CellCommentaryRow): string {
	return `Comment on ${column} - ${formatNoteTime(r.createdAt)}`;
}

/**
* Row-context layout: one block per commented row (several notes on one row share a block),
* newest block first, comments inside a block oldest first. Each block carries the WHOLE row
* in column order with the commented cell(s) marked, and the comments to put beneath it.
*
* Rows that cannot be looked up (unknown sheet, or a row past the sheet's display buffer) get
* a block that says so; column-level notes get their own blocks at the end.
*/
export function buildCellCommentaryBlocks(
	notes: Note[],
	sheets: Sheet[],
	sheetFilter: string | null,
	order: CellCommentaryOrder = 'newest'
): CommentBlock[] {
	const rows = buildCellCommentaryRows(notes, sheets, sheetFilter, order);
	const pos = sheetPositions(sheets);
	const sheetByName = new Map(sheets.map((s) => [s.name, s]));

	const groups = new Map<string, CellCommentaryRow[]>();
	for (const r of rows) {
		const key = r.rowNumber === null ? `col\u0000${r.sheet}\u0000${r.column}` : `row\u0000${r.sheet}\u0000${r.rowIndex}`;
		const list = groups.get(key);
		if (list) list.push(r);
		else groups.set(key, [r]);
	}

	type Placed = { newest: number; sheet: string; rowIndex: number; column: string; block: CommentBlock };
	const rowGroups: Placed[] = [];
	const columnBlocks: Placed[] = [];

	for (const members of groups.values()) {
		const first = members[0];
		const oldestFirst = [...members].sort((a, b) => a.createdAt - b.createdAt);
		const newest = Math.max(...members.map((m) => m.createdAt));
		const comments = oldestFirst.map((m) => {
			const by = authorToShow(m.author);
			return { label: commentLabel(m.column, m), text: m.noteBody || '(empty note)', ...(by !== null ? { by } : {}) };
		});

		if (first.rowNumber === null) {
			columnBlocks.push({
				newest,
				sheet: first.sheet,
				rowIndex: -1,
				column: first.column,
				block: {
					heading: `${first.sheet} - whole column`,
					headers: [first.column],
					values: ['(whole column)'],
					highlighted: [0],
					comments
				}
			});
			continue;
		}

		const sheet = sheetByName.get(first.sheet);
		const data = sheet?.rows[first.rowIndex];
		const heading = `${first.sheet} - Row ${first.rowNumber}`;
		if (!sheet || !data) {
			const cols = [...new Set(oldestFirst.map((m) => m.column))];
			rowGroups.push({
				newest,
				sheet: first.sheet,
				rowIndex: first.rowIndex,
				column: first.column,
				block: {
					heading: heading + ' (row not available: it is not in the sheet kept for display)',
					headers: cols,
					values: cols.map(() => '(row not available)'),
					highlighted: cols.map((_, i) => i),
					comments
				}
			});
			continue;
		}

		const headers = [...sheet.headers];
		const values = headers.map((h) => data[h] ?? '');
		const highlighted: number[] = [];
		for (const m of oldestFirst) {
			let idx = headers.indexOf(m.column);
			if (idx === -1) {
				headers.push(m.column);
				values.push(m.cellContent ?? '');
				idx = headers.length - 1;
			}
			if (!highlighted.includes(idx)) highlighted.push(idx);
		}
		for (const idx of highlighted) if (values[idx] === '') values[idx] = '(blank)';
		rowGroups.push({ newest, sheet: first.sheet, rowIndex: first.rowIndex, column: first.column, block: { heading, headers, values, highlighted, comments } });
	}

	if (order === 'row') {
		rowGroups.sort((a, b) => pos.sheet(a.sheet) - pos.sheet(b.sheet) || a.sheet.localeCompare(b.sheet) || a.rowIndex - b.rowIndex);
		columnBlocks.sort(
			(a, b) => pos.sheet(a.sheet) - pos.sheet(b.sheet) || a.sheet.localeCompare(b.sheet) || pos.column(a.sheet, a.column) - pos.column(b.sheet, b.column) || a.column.localeCompare(b.column)
		);
	} else {
		const newestFirst = (a: { newest: number }, b: { newest: number }) => b.newest - a.newest;
		rowGroups.sort(newestFirst);
		columnBlocks.sort(newestFirst);
	}
	return [...rowGroups, ...columnBlocks].map((g) => g.block);
}

/** The table section for the row-context layout (the PDF writer draws the blocks). */
export function buildCellCommentaryBlockSection(blocks: CommentBlock[]): ReportTableSection {
	return { heading: 'Cell Commentary', columns: [], columnSamples: [], lines: [], commentBlocks: blocks };
}

/** Number of notes (comments) a section carries, in either layout. */
export function countSectionNotes(section: ReportTableSection): number {
	return section.commentBlocks ? section.commentBlocks.reduce((n, b) => n + b.comments.length, 0) : section.lines.length;
}
