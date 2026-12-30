/**
 * note-range.ts — pure model for ONE note covering MANY cells (multi-select annotation).
 *
 * A range anchor is a sparse cell set stored per column as sorted, non-overlapping runs of
 * ORIGINAL row indexes (`__rowIdx__`, the same stable key single-cell notes use). Runs keep a
 * 900-row selection to one small object and survive sort/filter, because they never refer to
 * display positions.
 */

/** Inclusive [from, to] run of original row indexes. */
export type RowRun = [number, number];
export interface RangeCol {
	column: string;
	runs: RowRun[];
}
export type RangeAnchor = { kind: 'range'; sheet: string; cols: RangeCol[] };
/**
 * ONE note on whole rows, picked through their row numbers. It has no column list, so it stays on the
 * row whatever the columns are. Rows are ORIGINAL row indexes (`__rowIdx__`), like every other anchor.
 */
export type RowAnchor = { kind: 'row'; sheet: string; runs: RowRun[] };

/** Sort + dedupe row indexes and compress consecutive ones into runs. */
export function runsFromIndices(indices: readonly number[]): RowRun[] {
	const sorted = Array.from(new Set(indices)).sort((a, b) => a - b);
	const runs: RowRun[] = [];
	for (const r of sorted) {
		const last = runs[runs.length - 1];
		if (last && r === last[1] + 1) last[1] = r;
		else runs.push([r, r]);
	}
	return runs;
}

/** Binary search: is `row` inside any run? */
export function runsContain(runs: readonly RowRun[], row: number): boolean {
	let lo = 0;
	let hi = runs.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const [a, b] = runs[mid];
		if (row < a) hi = mid - 1;
		else if (row > b) lo = mid + 1;
		else return true;
	}
	return false;
}

export function runsCount(runs: readonly RowRun[]): number {
	let n = 0;
	for (const [a, b] of runs) n += b - a + 1;
	return n;
}

/** a minus b (both sorted, non-overlapping). */
export function subtractRuns(a: readonly RowRun[], b: readonly RowRun[]): RowRun[] {
	const out: RowRun[] = [];
	let j = 0;
	for (const [from, to] of a) {
		let start = from;
		while (j < b.length && b[j][1] < start) j++;
		let k = j;
		while (k < b.length && b[k][0] <= to) {
			if (b[k][0] > start) out.push([start, b[k][0] - 1]);
			start = Math.max(start, b[k][1] + 1);
			if (start > to) break;
			k++;
		}
		if (start <= to) out.push([start, to]);
	}
	return out;
}

/** Build an anchor from the selected columns and (already original-indexed) rows. */
export function buildRangeAnchor(
	sheet: string,
	columns: readonly string[],
	rows: readonly number[]
): RangeAnchor {
	const runs = runsFromIndices(rows);
	return { kind: 'range', sheet, cols: columns.map((column) => ({ column, runs: runs.map((r) => [...r] as RowRun) })) };
}

export function rangeCellCount(a: RangeAnchor): number {
	return a.cols.reduce((n, c) => n + runsCount(c.runs), 0);
}

export function rangeContains(a: RangeAnchor, sheet: string, column: string, row: number): boolean {
	if (a.sheet !== sheet) return false;
	const c = a.cols.find((x) => x.column === column);
	return !!c && runsContain(c.runs, row);
}

/** The cell a pin is drawn on: first column, first row. */
export function rangeFirstCell(a: RangeAnchor): { column: string; row: number } | null {
	for (const c of a.cols) if (c.runs.length) return { column: c.column, row: c.runs[0][0] };
	return null;
}

/**
 * Where a note's numbered pin is drawn: the cell itself for a single-cell note, the first cell for a
 * range note. Null for prose / column-level notes, or when `sheet` is given and differs.
 */
export function pinCellOf(
	anchor:
		| { kind: 'prose' }
		| { kind: 'cell'; sheet: string; column: string; rowIndex: number }
		| RangeAnchor
		| RowAnchor,
	sheet?: string
): { column: string; row: number } | null {
	if (anchor.kind === 'prose') return null;
	if (sheet !== undefined && anchor.sheet !== sheet) return null;
	if (anchor.kind === 'cell') return anchor.rowIndex < 0 ? null : { column: anchor.column, row: anchor.rowIndex };
	// A row note's pin is drawn on the row number, not on a cell.
	if (anchor.kind === 'row') return null;
	return rangeFirstCell(anchor);
}

/** Build a row anchor from original row indexes. */
export function buildRowAnchor(sheet: string, rows: readonly number[]): RowAnchor {
	return { kind: 'row', sheet, runs: runsFromIndices(rows) };
}

export function rowAnchorCount(a: RowAnchor): number {
	return runsCount(a.runs);
}

export function rowAnchorContains(a: RowAnchor, sheet: string, row: number): boolean {
	return a.sheet === sheet && runsContain(a.runs, row);
}

/** Do the two row anchors share at least one row? */
export function rowAnchorsIntersect(a: RowAnchor, b: RowAnchor): boolean {
	if (a.sheet !== b.sheet) return false;
	return runsCount(subtractRuns(a.runs, b.runs)) < runsCount(a.runs);
}

/** a minus sel. Returns null when no rows are left. */
export function subtractRowAnchor(a: RowAnchor, sel: RowAnchor): RowAnchor | null {
	if (a.sheet !== sel.sheet) return a;
	const runs = subtractRuns(a.runs, sel.runs);
	return runs.length ? { kind: 'row', sheet: a.sheet, runs } : null;
}

/** The first row note (in `notes` order) on this row, with its 1-based pane number. */
export function rowNoteAt<T extends { id: string; anchor: { kind: string }; replyTo?: string }>(
	notes: readonly T[],
	sheet: string,
	row: number
): { id: string; num: number } | null {
	for (let i = 0; i < notes.length; i++) {
		if (notes[i].replyTo) continue; // replies share the parent anchor; only the parent counts
		const a = notes[i].anchor as unknown as RowAnchor;
		if (a.kind === 'row' && rowAnchorContains(a, sheet, row)) return { id: notes[i].id, num: i + 1 };
	}
	return null;
}

/** Short human summary, 1-based row numbers, e.g. "rows 23,600-24,500" or "12 rows". */
export function describeRows(a: RowAnchor): string {
	const n = runsCount(a.runs);
	if (a.runs.length === 1) {
		const [from, to] = a.runs[0];
		return from === to ? `row ${fmt(from + 1)}` : `rows ${fmt(from + 1)}\u2013${fmt(to + 1)}`;
	}
	return `${fmt(n)} rows`;
}

/** The first range note (in `notes` order) that covers this cell, with its 1-based pane number. */
export function rangeNoteAt<T extends { id: string; anchor: { kind: string }; replyTo?: string }>(
	notes: readonly T[],
	sheet: string,
	column: string,
	row: number
): { id: string; num: number } | null {
	for (let i = 0; i < notes.length; i++) {
		if (notes[i].replyTo) continue; // replies share the parent anchor; only the parent counts
		const a = notes[i].anchor as unknown as RangeAnchor;
		if (a.kind === 'range' && rangeContains(a, sheet, column, row)) return { id: notes[i].id, num: i + 1 };
	}
	return null;
}

/** Do the two anchors share at least one cell? */
/** Every row touched by ANY column of the range, as sorted, merged runs. */
export function rangeRowUnion(a: RangeAnchor): RowRun[] {
	const all: RowRun[] = [];
	for (const c of a.cols) for (const r of c.runs) all.push([r[0], r[1]]);
	all.sort((x, y) => x[0] - y[0]);
	const out: RowRun[] = [];
	for (const r of all) {
		const last = out[out.length - 1];
		if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
		else out.push(r);
	}
	return out;
}

export function rangesIntersect(a: RangeAnchor, b: RangeAnchor): boolean {
	if (a.sheet !== b.sheet) return false;
	for (const ca of a.cols) {
		const cb = b.cols.find((x) => x.column === ca.column);
		if (cb && runsCount(subtractRuns(ca.runs, cb.runs)) < runsCount(ca.runs)) return true;
	}
	return false;
}

/** a minus sel. Returns null when nothing is left. */
export function subtractRange(a: RangeAnchor, sel: RangeAnchor): RangeAnchor | null {
	if (a.sheet !== sel.sheet) return a;
	const cols: RangeCol[] = [];
	for (const c of a.cols) {
		const s = sel.cols.find((x) => x.column === c.column);
		const runs = s ? subtractRuns(c.runs, s.runs) : c.runs;
		if (runs.length) cols.push({ column: c.column, runs });
	}
	return cols.length ? { kind: 'range', sheet: a.sheet, cols } : null;
}

function fmt(n: number): string {
	return n.toLocaleString('en-US');
}

/** Short human summary, 1-based row numbers, e.g. "LoanNumber · rows 23,600–24,500". */
export function describeRange(a: RangeAnchor): string {
	const cells = rangeCellCount(a);
	const first = a.cols[0];
	if (!first) return 'empty range';
	const rows = first.runs;
	const sameRows = a.cols.every((c) => JSON.stringify(c.runs) === JSON.stringify(rows));
	const rowText =
		rows.length === 1
			? rows[0][0] === rows[0][1]
				? `row ${fmt(rows[0][0] + 1)}`
				: `rows ${fmt(rows[0][0] + 1)}–${fmt(rows[0][1] + 1)}`
			: `${fmt(runsCount(rows))} rows`;
	if (sameRows) {
		const colText = a.cols.length === 1 ? first.column : `${a.cols.length} columns`;
		return `${colText} · ${rowText}${a.cols.length > 1 ? ` (${fmt(cells)} cells)` : ''}`;
	}
	return `${a.cols.length} columns · ${fmt(cells)} cells`;
}

/** True when any note is anchored to a grid cell, range or row (so its pin needs Add Note mode on to show). */
export function hasGridNotes(notes: readonly { anchor: { kind: string } }[]): boolean {
	return notes.some((n) => n.anchor.kind === 'cell' || n.anchor.kind === 'range' || n.anchor.kind === 'row');
}
