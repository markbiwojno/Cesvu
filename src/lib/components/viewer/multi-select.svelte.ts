/**
 * multi-select.svelte.ts — per-viewer multi-cell selection state (CSV + Excel grids).
 *
 * Gesture: click a cell (sets the anchor), then Shift+click a second cell → the rectangle between
 * them is selected. The selection is stored as ORIGINAL row indexes (`__rowIdx__`) compressed into
 * runs, so it survives sort / filter / window moves and costs almost nothing for 900+ rows.
 */
import { buildRangeAnchor, rangeCellCount, runsContain, type RangeAnchor } from '$lib/stores/note-range.js';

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
			return count > 1;
		},
		/** Plain click: remember the anchor cell and drop any multi-selection. */
		setAnchor(ref: CellRef) {
			anchorCell = ref;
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
			sel = cols.length ? { kind: 'range', sheet: a.sheet, cols } : null;
			return sel ? rangeCellCount(sel) : 0;
		},
		clear() {
			anchorCell = null;
			sel = null;
		}
	};
}

export type MultiSelect = ReturnType<typeof createMultiSelect>;
