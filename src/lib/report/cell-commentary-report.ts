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

import type { Note } from '$lib/stores/notesStore.svelte.js';
import { describeRange, rangeFirstCell } from '$lib/stores/note-range.js';
import type { Sheet } from '$lib/data/workbook.js';
import type { ReportTableSection, ReportLine, CommentBlock, TagStyle } from './pdf-writer.js';
import { DEFAULT_AUTHOR } from '$lib/stores/note-default-author.js';
import { DEFAULT_PALETTE, explicitPalette, type NoteColor } from '$lib/stores/note-colors.js';
import { compareThreadKeys, effectiveColours, rootIds, threadKeys } from './note-threads.js';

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
	/** Which kind of note this came from. Absent = a plain cell note. 'notice' is a closing remark, not a note. */
	kind?: 'cell' | 'range' | 'row' | 'notice';
	/** The columns the note covers on this row (cell: its column; range: its columns). Absent for row notes. */
	highlightColumns?: string[];
	/** The note's pin colour; absent = default yellow. Sets the highlight fill of its cells in the block layout. */
	color?: NoteColor;
	/** True for a reply: it prints directly beneath its thread's root, labelled as a reply. */
	isReply?: boolean;
	/** Id of the thread's root note (the note itself when it is top-level). */
	threadRoot?: string;
	/** Depth-first sort key within the thread (see note-threads.ts). */
	threadKey?: number[];
}

/** Looks up one row's values by sheet name and ORIGINAL row index (the one notes are anchored to). */
export type RowSource = (sheet: string, rowIndex: number) => Record<string, unknown> | undefined;

export interface CommentaryOptions {
	/** Where row values come from. Default: the sheets' own row arrays (right for Excel). */
	rowSource?: RowSource;
	/** Sorts by note colour or author first; the Order then sets the sequence within each group. */
	sort?: CellCommentarySort;
}

/** The most rows a report prints for whole-row notes in total; the rest are summarised in one closing line. */
export const ROW_NOTE_ROW_CAP = 500;

/** A CSV's notes carry the sheet name '' while the report's single sheet has a name of its own. */
function resolveSheet(sheets: Sheet[], name: string): Sheet | undefined {
	return sheets.find((s) => s.name === name) ?? (name === '' && sheets.length === 1 ? sheets[0] : undefined);
}

function defaultRowSource(sheets: Sheet[]): RowSource {
	return (sheet, rowIndex) => resolveSheet(sheets, sheet)?.rows[rowIndex];
}

function text(v: unknown): string | null {
	return v === null || v === undefined ? null : String(v);
}

function inSheet(n: Note, sheetFilter: string | null): boolean {
	const a = n.anchor;
	if (a.kind !== 'cell' && a.kind !== 'range' && a.kind !== 'row') return false;
	return sheetFilter === null || a.sheet === sheetFilter;
}

/** Row-note rows to print: every row of each row note, up to the cap; `truncated` counts the rest. */
function planRowNotes(notes: Note[], sheetFilter: string | null): { items: { note: Note; sheet: string; rows: number[] }[]; truncated: number } {
	const items: { note: Note; sheet: string; rows: number[] }[] = [];
	let budget = ROW_NOTE_ROW_CAP;
	let truncated = 0;
	for (const n of notes) {
		if (n.anchor.kind !== 'row' || !inSheet(n, sheetFilter)) continue;
		const rows: number[] = [];
		for (const [from, to] of n.anchor.runs) {
			for (let r = from; r <= to; r++) {
				if (budget > 0) {
					rows.push(r);
					budget--;
				} else truncated++;
			}
		}
		items.push({ note: n, sheet: n.anchor.sheet, rows });
	}
	return { items, truncated };
}

/** How many whole-row-note rows the report cannot print (over the cap). For the options dialog. */
export function countUnprintedRowNoteRows(notes: Note[], sheetFilter: string | null): number {
	return planRowNotes(notes, sheetFilter).truncated;
}

/** Every original row index the report will read, so a CSV can fetch just those rows from the file. */
export function commentaryRowsNeeded(notes: Note[], sheetFilter: string | null): number[] {
	const out = new Set<number>();
	for (const n of notes) {
		if (!inSheet(n, sheetFilter)) continue;
		if (n.anchor.kind === 'cell') {
			if (n.anchor.rowIndex >= 0) out.add(n.anchor.rowIndex);
		} else if (n.anchor.kind === 'range') {
			const first = rangeFirstCell(n.anchor);
			if (first) out.add(first.row);
		}
	}
	for (const it of planRowNotes(notes, sheetFilter).items) for (const r of it.rows) out.add(r);
	return [...out].sort((a, b) => a - b);
}

/**
 * Build one {@link CellCommentaryRow} per cell note and per multi-cell note, and one per ROW of each
 * whole-row note (up to {@link ROW_NOTE_ROW_CAP}), optionally restricted to a single sheet.
 *
 * Column-level notes (anchor.rowIndex === -1) are INCLUDED, with `rowNumber: null` and
 * `cellContent: null` — the PDF renders these as "(whole column)" / "—".
 */
export function buildCellCommentaryRows(
	notes: Note[],
	sheets: Sheet[],
	sheetFilter: string | null,
	order: CellCommentaryOrder = 'newest',
	options: CommentaryOptions = {}
): CellCommentaryRow[] {
	const rowSource = options.rowSource ?? defaultRowSource(sheets);
	let rows: CellCommentaryRow[] = [];
	// A reply prints in its thread's colour unless it has its own, and sits under its root.
	const colours = effectiveColours(notes);
	const roots = rootIds(notes);
	const keys = threadKeys(notes);
	const threadFields = (id: string) => ({
		color: colours.get(id),
		isReply: roots.get(id) !== undefined && roots.get(id) !== id,
		threadRoot: roots.get(id),
		threadKey: keys.get(id)
	});

	for (const n of notes) {
		if (!inSheet(n, sheetFilter)) continue;
		const base = { noteBody: n.body, author: n.author, createdAt: n.createdAt, ...threadFields(n.id) };
		if (n.anchor.kind === 'range') {
			// ONE row per multi-cell note: the columns, the first row, and the range as the cell text.
			const first = rangeFirstCell(n.anchor);
			const firstRow = first ? first.row : 0;
			rows.push({
				...base,
				sheet: n.anchor.sheet,
				column: n.anchor.cols.map((c) => c.column).join(', '),
				rowIndex: firstRow,
				rowNumber: firstRow + 1,
				cellContent: describeRange(n.anchor),
				kind: 'range',
				highlightColumns: n.anchor.cols.map((c) => c.column)
			});
		} else if (n.anchor.kind === 'cell') {
			const { sheet, column, rowIndex } = n.anchor;
			const isColumnLevel = rowIndex === -1;
			rows.push({
				...base,
				sheet,
				column,
				rowIndex,
				rowNumber: isColumnLevel ? null : rowIndex + 1,
				cellContent: isColumnLevel ? null : text(rowSource(sheet, rowIndex)?.[column]),
				kind: 'cell',
				highlightColumns: [column]
			});
		}
	}

	const plan = planRowNotes(notes, sheetFilter);
	for (const it of plan.items) {
		for (const r of it.rows) {
			rows.push({
				sheet: it.sheet,
				column: '(whole row)',
				rowIndex: r,
				rowNumber: r + 1,
				cellContent: rowSource(it.sheet, r) ? 'Whole row' : null,
				noteBody: it.note.body,
				author: it.note.author,
				createdAt: it.note.createdAt,
				kind: 'row',
				...threadFields(it.note.id)
			});
		}
	}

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
	} else {
		// Newest first.
		rows.sort((a, b) => b.createdAt - a.createdAt);
	}

	// A stable sort: the chosen Order above still decides the sequence within each colour or author.
	const sort = options.sort ?? 'none';
	rows.sort((a, b) =>
		sortOrder(sort, { rank: colorRank(a.color), author: authorToShow(a.author) }, { rank: colorRank(b.color), author: authorToShow(b.author) })
	);
	rows = keepThreadsTogether(rows);

	if (plan.truncated > 0) {
		const n = plan.truncated;
		const msg = `${n.toLocaleString('en-US')} more row${n === 1 ? '' : 's'} covered by whole-row notes ${n === 1 ? 'was' : 'were'} not printed (the report prints at most ${ROW_NOTE_ROW_CAP.toLocaleString('en-US')} such rows).`;
		rows.push({ sheet: '', column: '', rowIndex: -2, rowNumber: null, cellContent: msg, noteBody: msg, author: '', createdAt: 0, kind: 'notice' });
	}
	return rows;
}

/**
 * Moves every reply to sit directly after its root row, in thread order. A reply is matched to its
 * root on the same thread, sheet, row and column. A reply whose root row is not in the list goes last.
 */
function keepThreadsTogether(rows: CellCommentaryRow[]): CellCommentaryRow[] {
	const slot = (r: CellCommentaryRow) => `${r.threadRoot ?? ''}\u0000${r.sheet}\u0000${r.rowIndex}\u0000${r.column}`;
	const rootSlots = new Set(rows.filter((r) => !r.isReply).map(slot));
	const repliesBySlot = new Map<string, CellCommentaryRow[]>();
	for (const r of rows) {
		if (!r.isReply || !rootSlots.has(slot(r))) continue;
		const list = repliesBySlot.get(slot(r)) ?? [];
		list.push(r);
		repliesBySlot.set(slot(r), list);
	}
	for (const list of repliesBySlot.values()) {
		list.sort((a, b) => compareThreadKeys(a.threadKey ?? [], b.threadKey ?? []));
	}

	const out: CellCommentaryRow[] = [];
	for (const r of rows) {
		if (r.isReply && rootSlots.has(slot(r))) continue;
		out.push(r);
		if (!r.isReply) out.push(...(repliesBySlot.get(slot(r)) ?? []));
	}
	for (const r of rows) if (r.isReply && !rootSlots.has(slot(r))) out.push(r);
	return out;
}

/** How the report is ordered: newest comment first, or by row from the lowest. */
export type CellCommentaryOrder = 'newest' | 'row';

/** Sorts the report by note colour or by author before the order applies. 'none' keeps the order alone. */
export type CellCommentarySort = 'none' | 'color' | 'author';

/** Sort position of a note colour: red first, then yellow (no colour), then green. */
function colorRank(color: NoteColor | undefined): number {
	return color === 'red' ? 0 : color === 'green' ? 2 : 1;
}

/** A to Z by author name. Notes by the default author (no name shown) go last. */
function authorCompare(a: string | null, b: string | null): number {
	if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
	return a.localeCompare(b, 'en', { sensitivity: 'base' });
}

/** The keys a note or a block is sorted by: its colour rank and its author. */
interface SortKey {
	rank: number;
	author: string | null;
}

function sortOrder(sort: CellCommentarySort, a: SortKey, b: SortKey): number {
	if (sort === 'color') return a.rank - b.rank;
	if (sort === 'author') return authorCompare(a.author, b.author);
	return 0;
}

/** Where a sheet and a column sit in the workbook; unknown ones sort last. */
function sheetPositions(sheets: Sheet[]) {
	const sheetIdx = new Map(sheets.map((s, i) => [s.name, i]));
	const colIdx = new Map(sheets.map((s) => [s.name, new Map(s.headers.map((h, i) => [h, i]))]));
	return {
		sheet: (name: string): number => sheetIdx.get(name) ?? Number.MAX_SAFE_INTEGER,
		column: (sheet: string, column: string): number => colIdx.get(sheet)?.get(column) ?? Number.MAX_SAFE_INTEGER
	};
}

/** Distinct sheet names that have at least one cell, multi-cell or row note — drives
 *  the report's sheet picker (only sheets worth offering). */
export function sheetsWithCellNotes(notes: Note[]): string[] {
	const names = new Set<string>();
	for (const n of notes) {
		if (n.anchor.kind === 'cell' || n.anchor.kind === 'range' || n.anchor.kind === 'row') names.add(n.anchor.sheet);
	}
	return [...names];
}

/** Format one row's cell content for display — "(whole column)" for
 *  column-level notes, "(blank)" for an empty/missing cell value. */
export function formatCellContent(row: CellCommentaryRow): string {
	if (row.kind === 'notice') return '';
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
/**
 * The colour swatch for one note in the compact list: the note's own colour, or the bright
 * default yellow (the same yellow as the PDF's cell highlight) for an uncoloured note.
 */
export function noteSwatch(color: NoteColor | undefined): { hex: string; edge: string } {
	const p = explicitPalette(color);
	return p ? { hex: p.bg, edge: p.edge } : { hex: '#ffeb4d', edge: '#b88c00' };
}

export function buildCellCommentarySection(rows: CellCommentaryRow[]): ReportTableSection {
	// An Author column appears only when some note has an author other than the default; notes
	// by the default author leave it blank so the names that matter stand out.
	const showAuthors = rows.some((r) => authorToShow(r.author) !== null);
	// The last column is a narrow colour swatch holding each note's own colour (drawn, not text).
	const columns = ['Sheet', 'Column', 'Row', 'Cell Content', 'Note', ...(showAuthors ? ['Author'] : []), 'Color'];
	const lines: ReportLine[] = rows.map((r) => {
		const body = r.noteBody || '(empty note)';
		const base = [r.sheet, r.column, formatRowNumber(r), formatCellContent(r), r.isReply ? `Reply: ${body}` : body];
		// The swatch sits in the last column: after the Author column when there is one.
		const swatch = r.kind === 'notice' ? undefined : { column: columns.length - 1, ...noteSwatch(r.color) };
		if (!showAuthors) {
			return { kind: 'data' as const, cells: [...base, ''], ...(swatch ? { swatch } : {}) };
		}
		const by = authorToShow(r.author);
		return {
			kind: 'data' as const,
			cells: [...base, by !== null ? `By: ${by}` : '', ''],
			cellColors: [null, null, null, null, null, by !== null ? AUTHOR_RED_HEX : null, null],
			...(swatch ? { swatch } : {})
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

/**
 * The highlight fill for one commented column. A single colour gives one TagStyle. Several colours
 * give a list, one per distinct colour (a plain note counts as yellow), oldest first, drawn as stripes.
 * Null when none is coloured, so the cell keeps the default yellow.
 */
function highlightFillFor(members: CellCommentaryRow[], column: string): TagStyle | TagStyle[] | null {
	const styles = new Map<string, TagStyle>();
	let anyColoured = false;
	for (const m of members) {
		if (!(m.highlightColumns ?? []).includes(column)) continue;
		if (m.color) anyColoured = true;
		const key = m.color ?? 'yellow';
		if (styles.has(key)) continue;
		const palette = explicitPalette(m.color) ?? DEFAULT_PALETTE;
		styles.set(key, { bg: palette.bg, fg: palette.fg, edge: palette.edge });
	}
	if (!anyColoured) return null;
	const list = [...styles.values()];
	return list.length === 1 ? list[0] : list;
}

/**
 * The fill for the pale-tinted cells of a whole-row note: the colour of the newest coloured
 * whole-row note on that row. Null when none of them is coloured, so the row keeps the default tint.
 */
function rowTintFor(members: CellCommentaryRow[]): TagStyle | null {
	let style: TagStyle | null = null;
	let newest = -Infinity;
	for (const m of members) {
		if (m.kind !== 'row') continue;
		const palette = explicitPalette(m.color);
		if (palette && m.createdAt > newest) {
			newest = m.createdAt;
			style = { bg: palette.bg, fg: palette.fg, edge: palette.edge };
		}
	}
	return style;
}

function commentLabel(column: string, r: CellCommentaryRow): string {
	const what = r.kind === 'row' ? 'whole row' : column;
	return `${r.isReply ? 'Reply' : 'Comment'} on ${what} - ${formatNoteTime(r.createdAt)}`;
}

/**
 * Row-context layout: one block per commented row (several notes on one row share a block),
 * newest block first, comments inside a block grouped by cell in column order, newest first within each cell. Each block carries the WHOLE row
 * in column order with the commented cell(s) in yellow, and the comments to put beneath it.
 * A whole-row note tints the entire row pale yellow (cells commented on top of it stay yellow);
 * every row of a whole-row note gets its own block.
 *
 * Rows that cannot be looked up (unknown sheet, or a row past the sheet's display buffer) get
 * a block that says so; column-level notes get their own blocks at the end.
 */
export function buildCellCommentaryBlocks(
	notes: Note[],
	sheets: Sheet[],
	sheetFilter: string | null,
	order: CellCommentaryOrder = 'newest',
	options: CommentaryOptions = {}
): CommentBlock[] {
	const rowSource = options.rowSource ?? defaultRowSource(sheets);
	const allRows = buildCellCommentaryRows(notes, sheets, sheetFilter, order, options);
	const notice = allRows.find((r) => r.kind === 'notice');
	const rows = allRows.filter((r) => r.kind !== 'notice');
	const pos = sheetPositions(sheets);

	const groups = new Map<string, CellCommentaryRow[]>();
	for (const r of rows) {
		const key = r.rowNumber === null ? `col\u0000${r.sheet}\u0000${r.column}` : `row\u0000${r.sheet}\u0000${r.rowIndex}`;
		const list = groups.get(key);
		if (list) list.push(r);
		else groups.set(key, [r]);
	}

	type Placed = { newest: number; key: SortKey; sheet: string; rowIndex: number; column: string; block: CommentBlock };
	const rowGroups: Placed[] = [];
	const columnBlocks: Placed[] = [];

	for (const members of groups.values()) {
		const first = members[0];
		const oldestFirst = [...members].sort((a, b) => a.createdAt - b.createdAt);
		const newest = Math.max(...members.map((m) => m.createdAt));
		// A block sorts by its best member: the reddest colour, and the first author A to Z.
		const key: SortKey = {
			rank: members.reduce((best, m) => Math.min(best, colorRank(m.color)), Infinity),
			author: members.reduce<string | null>((best, m) => {
				const a = authorToShow(m.author);
				return authorCompare(a, best) < 0 ? a : best;
			}, authorToShow(first.author))
		};
		// Notes are grouped by cell in column order, newest first within each cell; every note after the first on a cell is set in.
		const seenColumns = new Set<string>();
		const byCell = [...members].sort(
			(a, b) => pos.column(a.sheet, a.column) - pos.column(b.sheet, b.column) || a.column.localeCompare(b.column) || compareThreadKeys(a.threadKey ?? [-a.createdAt], b.threadKey ?? [-b.createdAt])
		);
		const comments = byCell.map((m) => {
			const repeat = seenColumns.has(m.column);
			seenColumns.add(m.column);
			const by = authorToShow(m.author);
			const palette = explicitPalette(m.color);
			const fill = palette ? { bg: palette.bg, fg: palette.fg, edge: palette.edge } : undefined;
			return {
				label: commentLabel(m.column, m),
				text: m.noteBody || '(empty note)',
				...(by !== null ? { by } : {}),
				...(fill ? { fill } : {}),
				...(repeat || m.isReply ? { indent: true } : {})
			};
		});

		if (first.rowNumber === null) {
			columnBlocks.push({
				newest,
				key,
				sheet: first.sheet,
				rowIndex: -1,
				column: first.column,
				block: {
					heading: `${first.sheet} - whole column`,
					headers: [first.column],
					values: ['(whole column)'],
					highlighted: [0],
					tinted: [],
					comments
				}
			});
			continue;
		}

		const sheet = resolveSheet(sheets, first.sheet);
		const data = rowSource(first.sheet, first.rowIndex);
		const heading = `${sheet?.name ?? first.sheet} - Row ${first.rowNumber}`;
		const wholeRow = oldestFirst.some((m) => m.kind === 'row');
		const commentedCols = [...new Set(oldestFirst.flatMap((m) => m.highlightColumns ?? []))];
		if (!sheet || !data) {
			const cols = commentedCols.length > 0 ? commentedCols : ['(whole row)'];
			rowGroups.push({
				newest,
				key,
				sheet: first.sheet,
				rowIndex: first.rowIndex,
				column: first.column,
				block: {
					heading: heading + ' (row not available: it is not in the sheet kept for display)',
					headers: cols,
					values: cols.map(() => '(row not available)'),
					highlighted: commentedCols.map((_, i) => i),
					highlightFills: commentedCols.map((c) => highlightFillFor(oldestFirst, c)),
					tinted: wholeRow && commentedCols.length === 0 ? [0] : [],
					comments
				}
			});
			continue;
		}

		const headers = [...sheet.headers];
		const values = headers.map((h) => text(data[h]) ?? '');
		const highlighted: number[] = [];
		for (const col of commentedCols) {
			let idx = headers.indexOf(col);
			if (idx === -1) {
				headers.push(col);
				values.push(oldestFirst.find((m) => m.column === col)?.cellContent ?? '');
				idx = headers.length - 1;
			}
			if (!highlighted.includes(idx)) highlighted.push(idx);
		}
		for (const idx of highlighted) if (values[idx] === '') values[idx] = '(blank)';
		const tinted = wholeRow ? headers.map((_, i) => i).filter((i) => !highlighted.includes(i)) : [];
		const rowFill = rowTintFor(oldestFirst);
		const highlightFills = headers.map((h, i) =>
			commentedCols.includes(h) ? highlightFillFor(oldestFirst, h) : tinted.includes(i) ? rowFill : null
		);
		rowGroups.push({
			newest,
			key,
			sheet: first.sheet,
			rowIndex: first.rowIndex,
			column: first.column,
			block: { heading, headers, values, highlighted, highlightFills, tinted, comments }
		});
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
	// Stable sorts again: the Order above sets the sequence inside each colour or author group.
	const sort = options.sort ?? 'none';
	rowGroups.sort((a, b) => sortOrder(sort, a.key, b.key));
	columnBlocks.sort((a, b) => sortOrder(sort, a.key, b.key));
	const out = [...rowGroups, ...columnBlocks].map((g) => g.block);
	if (notice) out.push({ heading: 'Not printed', headers: ['Note'], values: [notice.noteBody], highlighted: [], tinted: [], comments: [] });
	return out;
}

/** The table section for the row-context layout (the PDF writer draws the blocks). */
export function buildCellCommentaryBlockSection(blocks: CommentBlock[]): ReportTableSection {
	return { heading: 'Cell Commentary', columns: [], columnSamples: [], lines: [], commentBlocks: blocks };
}

/** Number of notes (comments) a section carries, in either layout. */
export function countSectionNotes(section: ReportTableSection): number {
	return section.commentBlocks ? section.commentBlocks.reduce((n, b) => n + b.comments.length, 0) : section.lines.length;
}
