/**
 * multi-select.svelte.ts — per-viewer multi-cell selection state (CSV + Excel grids).
 *
 * Gesture: click a cell (sets the anchor), then Shift+click a second cell → the rectangle between
 * them is selected. The selection is stored as ORIGINAL row indexes (`__rowIdx__`) compressed into
 * runs, so it survives sort / filter / window moves and costs almost nothing for 900+ rows.
 */
import {
	buildRangeAnchor,
	rangeCellCount,
	runsContain,
	runsCount,
	subtractRuns,
	type RangeAnchor,
	type RowRun
} from '$lib/stores/note-range.js';

/** Union of two sorted-or-not run lists, merged and sorted. */
function unionRuns(a: readonly RowRun[], b: readonly RowRun[]): RowRun[] {
	const all = [...a, ...b].map((r) => [r[0], r[1]] as RowRun).sort((x, y) => x[0] - y[0]);
	const out: RowRun[] = [];
	for (const r of all) {
		const last = out[out.length - 1];
		if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
		else out.push(r);
	}
	return out;
}

/** A clicked row-number cell. */
export interface RowRef {
	absIdx: number;
	orig: number;
}

export interface CellRef {
	col: string;
	/** Display index in the sorted/filtered row buffer. */
	absIdx: number;
	/** Stable original row index (`__rowIdx__`). */
	orig: number;
}

export function createMultiSelect() {
	let anchorCell = $state.raw<CellRef | null>(null);
	let sel = $state.raw<RangeAnchor | null>(null);
	// Row mode: the selection is whole rows picked by their row numbers (every column covered).
	let rowMode = $state.raw(false);
	let rowAnchor = $state.raw<RowRef | null>(null);
	// Per-column runs: columns of a selection loaded from a note may cover different rows.
	const colRuns = $derived(new Map((sel?.cols ?? []).map((c) => [c.column, c.runs] as const)));
	const count = $derived(sel ? rangeCellCount(sel) : 0);

	return {
		get anchor(): RangeAnchor | null {
			return sel;
		},
		/** Number of selected cells (0 when there is no multi-selection). */
		get count(): number {
			return count;
		},
		get active(): boolean {
			return count > 1 || (rowMode && count > 0);
		},
		/** True when whole rows were selected through their row numbers. */
		get rowMode(): boolean {
			return rowMode && sel !== null;
		},
		/** Number of selected rows in row mode. */
		get rowCount(): number {
			return rowMode && sel?.cols[0] ? runsCount(sel.cols[0].runs) : 0;
		},
		/** Is this whole row part of a row selection? (binary search) */
		hasRow(orig: number): boolean {
			const r = rowMode ? sel?.cols[0]?.runs : undefined;
			return !!r && runsContain(r, orig);
		},
		/** Plain click on a row number: remember it as the start of a row range. */
		setRowAnchor(ref: RowRef) {
			rowAnchor = ref;
			anchorCell = null;
			sel = null;
			rowMode = false;
		},
		/**
		 * Shift+click on a row number: select every row between the anchor row (or the last clicked
		 * cell's row) and `ref`, across all columns. False when there is no anchor to extend from.
		 */
		extendRows(ref: RowRef, columns: readonly string[], origAt: (absIdx: number) => number | undefined, sheet: string): boolean {
			const a: RowRef | null = rowAnchor ?? (anchorCell ? { absIdx: anchorCell.absIdx, orig: anchorCell.orig } : null);
			if (!a || columns.length === 0) {
				this.setRowAnchor(ref);
				return false;
			}
			const [rl, rh] = a.absIdx <= ref.absIdx ? [a.absIdx, ref.absIdx] : [ref.absIdx, a.absIdx];
			const rows: number[] = [];
			for (let i = rl; i <= rh; i++) {
				const o = origAt(i);
				if (o !== undefined) rows.push(o);
			}
			rowAnchor = a;
			anchorCell = null;
			sel = buildRangeAnchor(sheet, columns, rows);
			rowMode = true;
			return true;
		},
		/** Ctrl/Cmd+click on a row number: add the row to the selection, or remove it if already in. */
		toggleRow(ref: RowRef, columns: readonly string[], sheet: string) {
			if (columns.length === 0) return;
			let runs: RowRun[] = rowMode && sel?.cols[0] ? sel.cols[0].runs : [];
			if (!rowMode && rowAnchor) runs = [[rowAnchor.orig, rowAnchor.orig]];
			runs = runsContain(runs, ref.orig) ? subtractRuns(runs, [[ref.orig, ref.orig]]) : unionRuns(runs, [[ref.orig, ref.orig]]);
			rowAnchor = ref;
			anchorCell = null;
			rowMode = true;
			sel = runs.length
				? { kind: 'range', sheet, cols: columns.map((column) => ({ column, runs: runs.map((r) => [r[0], r[1]] as RowRun) })) }
				: null;
		},
		/** Plain click: remember the anchor cell and drop any multi-selection. */
		setAnchor(ref: CellRef) {
			anchorCell = ref;
			rowAnchor = null;
			rowMode = false;
			sel = null;
		},
		/**
		 * Shift+click: select the rectangle from the anchor cell to `ref`. `origAt(absIdx)` resolves a
		 * display index to its original row index. Returns false (and just sets the anchor) when there
		 * is no usable anchor yet.
		 */
		extend(ref: CellRef, columns: readonly string[], origAt: (absIdx: number) => number | undefined, sheet: string): boolean {
			const a = anchorCell;
			const c1 = a ? columns.indexOf(a.col) : -1;
			const c2 = columns.indexOf(ref.col);
			if (!a || c1 < 0 || c2 < 0) {
				anchorCell = ref;
				rowAnchor = null;
				rowMode = false;
				sel = null;
				return false;
			}
			const [cl, ch] = c1 <= c2 ? [c1, c2] : [c2, c1];
			const [rl, rh] = a.absIdx <= ref.absIdx ? [a.absIdx, ref.absIdx] : [ref.absIdx, a.absIdx];
			const rows: number[] = [];
			for (let i = rl; i <= rh; i++) {
				const o = origAt(i);
				if (o !== undefined) rows.push(o);
			}
			rowAnchor = null;
			rowMode = false;
			sel = buildRangeAnchor(sheet, columns.slice(cl, ch + 1), rows);
			return true;
		},
		/** Is this cell inside the multi-selection? Cheap: set lookup + binary search. */
		has(col: string, orig: number): boolean {
			if (sel === null || count <= 1) return false;
			const r = colRuns.get(col);
			return !!r && runsContain(r, orig);
		},
		/**
		 * Load a note's range as the selection (Notes pane click). Columns that no longer exist in the
		 * table are dropped; the rest keep table order. Returns the number of cells selected.
		 */
		setFromRange(a: RangeAnchor, columns: readonly string[]): number {
			const cols = a.cols
				.filter((c) => columns.includes(c.column) && c.runs.length > 0)
				.sort((x, y) => columns.indexOf(x.column) - columns.indexOf(y.column));
			anchorCell = null;
			rowAnchor = null;
			rowMode = false;
			sel = cols.length ? { kind: 'range', sheet: a.sheet, cols } : null;
			return sel ? rangeCellCount(sel) : 0;
		},
		clear() {
			anchorCell = null;
			rowAnchor = null;
			rowMode = false;
			sel = null;
		}
	};
}

export type MultiSelect = ReturnType<typeof createMultiSelect>;
