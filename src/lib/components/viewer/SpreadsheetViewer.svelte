<script lang="ts">
	/**
	 * SpreadsheetViewer.svelte — viewer for the NON-streaming workbook path
	 * (parseCsv / parseExcel → workspace.setWorkbook).
	 *
	 * This is a SIBLING of CsvViewer.svelte / DocumentPane.svelte, NOT a
	 * replacement. The streaming parseCSV path (DocumentPane + workspace.csvRows)
	 * is untouched. SpreadsheetViewer reads the fully-materialized workbook from
	 * the store:
	 *   - workspace.workbook        → Workbook | null
	 *   - workspace.currentSheet    → active Sheet
	 *   - workspace.currentRows     → rows of the active sheet
	 *   - workspace.workbookProfile → per-sheet column profiles (badges)
	 *
	 * The virtualized table, header-click sorting, and row/cell/column selection
	 * logic are ported from the CSV table in DocumentPane.svelte. Sort state is
	 * LOCAL to this component (not workspace.activeSort, which belongs to the
	 * streaming path) so the two paths never interfere.
	 *
	 * SheetTabs is rendered above the table and hides itself for single-sheet
	 * workbooks.
	 */
import { tick, untrack } from 'svelte';
	import { workspace } from '$lib/stores/workspace.svelte.js';
import { liveMatchCountUpdate } from '$lib/pipeline/filter-match-count.js';
	import { notesStore } from '$lib/stores/notesStore.svelte.js';
	import SheetTabs from './SheetTabs.svelte';
	import LoadingSpinner from '$lib/components/ui/LoadingSpinner.svelte';
	import CellContextMenu from './CellContextMenu.svelte';
	import FilterBar from '$lib/components/workspace/FilterBar.svelte';
	import { copyText, type MenuTarget } from './cellMenuActions.js';
	import { createMultiSelect } from '$lib/components/viewer/multi-select.svelte.js';
	import { selectionToTsv } from '$lib/components/viewer/multi-select-text.js';
	import { columnToText, COLUMN_COPY_MAX_ROWS } from '$lib/components/viewer/column-copy.js';
	import { rangeContains, rangeFirstCell, pinCellOf, rangeNoteAt, rangeRowUnion, rowNoteAt, rowAnchorContains, rowAnchorCount, buildRowAnchor, type RangeAnchor, type RowAnchor } from '$lib/stores/note-range.js';
	import { rowRunsActiveFilter } from '$lib/pipeline/filter.js';

	import type { ColumnProfile } from '$lib/types.js';
import { evaluate as evalFilterTree, describeFilter } from '$lib/pipeline/filter.js';
	import { compileFilter } from '$lib/pipeline/filter-fast.js';
	import { AsyncRowFilter } from '$lib/pipeline/async-row-filter.svelte.js';
	import { ASYNC_FILTER_MIN_ROWS } from '$lib/pipeline/filter-async.js';
	import { matchesValue } from '$lib/pipeline/valueMatch.js';
	import {
		type ExpandedCell,
		fullValueFor,
		isExpanded,
		cellText,
		toggleExpanded,
		copyOverridesFor,
		afterClick
	} from './date-expand.js';
	import {
		ROW_HEIGHT,
		keyScrollTarget,
		keyScrollLeftTarget,
		wheelAction,
		horizontalDeltaPx
	} from './spreadsheet-scroll.js';
	import { planCellPins, type CellPin, type PlannedPin } from './pin-stack.js';
import { pinStyle, type NoteColor } from '$lib/stores/note-colors.js';
	import { replyPinStyle, topLevelNumbers } from '$lib/stores/note-replies.js';
import { pinJumpFor, scrollColumnIntoView } from './pin-jump.js';
	import PinOverflow from './PinOverflow.svelte';
	import NotePopover from '$lib/components/viewer/NotePopover.svelte';
	import { popoverNotes, type PopoverNote } from '$lib/components/viewer/note-popover.js';
	import { scrollLock } from '$lib/stores/scrollLock.svelte.js';
	import { fileRowNumber, selectedSheetRowIdx } from '$lib/components/workspace/row-number.js';
	import { resolveRowJump } from '$lib/components/workspace/row-jump.js';



	// ============================================================
	// Data source — the non-streaming workbook path
	// ============================================================
	const workbook = $derived(workspace.workbook);
	const sheet = $derived(workspace.currentSheet);
	const columns = $derived<string[]>(sheet?.headers ?? []);
	const rows = $derived<Record<string, string>[]>(workspace.currentRows);

	/** Per-sheet column profiles for the active sheet (badges). */
	const sheetProfile = $derived(
		workspace.workbookProfile?.sheets.find((s) => s.name === sheet?.name) ?? null
	);
	function profileFor(col: string): ColumnProfile | null {
		return sheetProfile?.columns.find((c) => c.name === col) ?? null;
	}

	// ============================================================
	// Selection handlers (mirror DocumentPane)
	// ============================================================
	const selectedColumn = $derived(
		workspace.selection?.type === 'column'
			? (workspace.selection.data as { column: string }).column
			: null
	);
	// Original sheet row (__rowIdx__) of the selected row or cell on THIS sheet, so the highlight
	// survives sort/filter and never shows on another sheet (each sheet numbers its rows from 0).
	const selectedRowKey = $derived(selectedSheetRowIdx(workspace.selection, sheet?.name));
	/**
	 * Truncate a value for use in a SELECTION LABEL (the blue chip + the chat
	 * placeholder, which both echo selection.label). Sheets without a real header
	 * row use the first data row's VALUES as column keys, so an unbounded `col`
	 * can be the entire cell's content — which then floods the chat input's
	 * placeholder, making it look like "the whole cell was typed into the box".
	 * Labels are display-only; the full value still travels in `data` to the LLM.
	 */
	function labelize(s: string, max = 24): string {
		const flat = String(s).replace(/\s+/g, ' ').trim();
		return flat.length > max ? `${flat.slice(0, max)}…` : flat;
	}
	function selectColumn(col: string) {
		workspace.setSelection({ type: 'column', label: `${labelize(col)} column`, data: { column: col, sheet: sheet?.name } });
	}
	/** Original index of a row: its __rowIdx__ stamp, else its display position. */
	function rowOrigIdxOf(rowData: Record<string, unknown>, position: number): number {
		return typeof rowData.__rowIdx__ === 'number' ? rowData.__rowIdx__ : position;
	}
	function selectRow(rowIndex: number, rowData: Record<string, unknown>) {
		workspace.setSelection({ type: 'row', label: `Row ${fileRowNumber(rowData, rowIndex)}`, data: { rowIndex, rowData, sheet: sheet?.name } });
	}
	// Double-click a date cell whose format hides the time to show its full MM/DD/YYYY HH:MM:SS value
	// (Sheet.fullValues). Tracked by the row's stable original index (__rowIdx__) + column, so it stays
	// on the right cell through sort and filter. Cleared by another click, Escape, a sort/filter change
	// or a sheet switch.
	let expandedCell = $state<ExpandedCell | null>(null);
	function onCellDblClick(e: MouseEvent, rowOrigIdx: number, col: string) {
		e.stopPropagation();
		const next = toggleExpanded(expandedCell, rowOrigIdx, col, fullValueFor(sheet?.fullValues, rowOrigIdx, col));
		if (next !== expandedCell) window.getSelection()?.removeAllRanges(); // drop the word the double-click selected
		expandedCell = next;
	}
	function selectCell(col: string, rowIndex: number, value: unknown, rowData?: Record<string, unknown>) {
		const rowOrigIdx = typeof rowData?.__rowIdx__ === 'number' ? rowData.__rowIdx__ : null;
		workspace.setSelection({ type: 'cell', label: `${labelize(col)} · Row ${(rowOrigIdx ?? rowIndex) + 1}`, data: { column: col, rowIndex, value, rowOrigIdx, rowData, sheet: sheet?.name } });
	}


	// ── Right-click context menu (shared with the CSV grid) ───────────────────
	let menu = $state<{ x: number; y: number; target: MenuTarget } | null>(null);
	function openMenu(e: MouseEvent, target: MenuTarget) {
		e.preventDefault();
		e.stopPropagation();
		menu = { x: e.clientX, y: e.clientY, target };
	}
	function closeMenu() {
		menu = null;
	}

	// ============================================================
	// Multi-cell selection (click + Shift+click) — see viewer/multi-select.svelte.ts
	// ============================================================
	const multi = createMultiSelect();
	function multiOrig(row: Record<string, unknown>, position: number): number {
		return typeof row.__rowIdx__ === 'number' ? row.__rowIdx__ : position;
	}
	function onCellClick(e: MouseEvent, col: string, absIdx: number, orig: number, row: Record<string, unknown>) {
		const ref = { col, absIdx, orig };
		const origAt = (i: number) => {
			const r = sortedRows[i] as Record<string, unknown> | undefined;
			return r ? multiOrig(r, i) : undefined;
		};
		if (e.shiftKey && multi.extend(ref, columns, origAt, sheet?.name ?? '')) return;
		multi.setAnchor(ref);
		selectCell(col, absIdx, row[col], row);
		// A plain click on a cell covered by a multi-cell note opens that note. A cell that has its own
		// single-cell note keeps that pin as the way in.
		if (!cellPinLists.has(`${col}\0${orig}`)) {
			const rn = rangeNoteAt(notesStore.notes, (sheet?.name ?? ''), col, orig);
			if (rn) onPinClick(rn.id);
		}
	}
	/** Multi-cell note being flashed (same ring/fade as a single-cell note's scroll-to highlight). */
	let rangeFlash = $state.raw<RangeAnchor | null>(null);
	let rangeFlashTimer: ReturnType<typeof setTimeout> | null = null;
	function flashRange(r: RangeAnchor) {
		rangeFlash = null;
		if (rangeFlashTimer) clearTimeout(rangeFlashTimer);
		requestAnimationFrame(() => {
			rangeFlash = r;
			rangeFlashTimer = setTimeout(() => { rangeFlash = null; rangeFlashTimer = null; }, 1400);
		});
	}
	function inRangeFlash(col: string, orig: number): boolean {
		return rangeFlash !== null && rangeContains(rangeFlash, (sheet?.name ?? ''), col, orig);
	}
	/** Notes-pane click on a multi-cell note: flash its cells and show just the rows it touches. */
	$effect(() => {
		const r = workspace.selectRange;
		if (!r || r.sheet !== (sheet?.name ?? '')) return;
		// Same look as a single-cell note: amber ring + fade on every covered cell, no blue selection.
		multi.clear();
		flashRange(r);
		// Always show just the rows this note touches (any column).
		const runs = rangeRowUnion(r);
		if (runs.length) workspace.setActiveFilter(rowRunsActiveFilter(runs));
		const first = rangeFirstCell(r);
		if (first) armRangeSelect(first);
		workspace.clearSelectRange();
	});
	/** First covered cell of a just-clicked multi-cell note, waiting for the filtered rows to land. */
	let pendingRangeSelect = $state.raw<{ column: string; row: number } | null>(null);
	let pendingRangeTimer: ReturnType<typeof setTimeout> | null = null;
	function armRangeSelect(first: { column: string; row: number }) {
		pendingRangeSelect = first;
		if (pendingRangeTimer) clearTimeout(pendingRangeTimer);
		pendingRangeTimer = setTimeout(() => { pendingRangeSelect = null; pendingRangeTimer = null; }, 4000);
	}
	/** Select the note's first covered cell (same as a single-cell note jump): Row Details, the row
	 *  highlight and the Row box all follow it, and the row is scrolled into view. */
	$effect(() => {
		const want = pendingRangeSelect;
		if (!want) return;
		const visualIdx = sortedRows.findIndex((r) => (r as Record<string, unknown>).__rowIdx__ === want.row);
		if (visualIdx === -1) return; // re-runs when the filtered rows arrive
		const row = sortedRows[visualIdx] as Record<string, unknown>;
		const col = want.column;
		const clamped = Math.min(
			Math.max(0, visualIdx - OVERSCAN),
			Math.max(0, totalBuffered - RENDER_SIZE)
		);
		untrack(() => {
			pendingRangeSelect = null;
			if (pendingRangeTimer) { clearTimeout(pendingRangeTimer); pendingRangeTimer = null; }
			selectCell(col, visualIdx, row[col], row);
			programmaticWindowStart = clamped;
			windowStart = clamped;
			lockedScrollTop = rowIndexToScrollTop(visualIdx);
			scrollLockUntil = performance.now() + SCROLL_LOCK_MS;
			void scrollRowIntoView(visualIdx, col, clamped);
		});
	});
	/**
	 * "Copy column" / "Copy filtered column": values only, plain text. Offered only when every row of the
	 * sheet is loaded and there are 250K rows or fewer; otherwise the items show disabled.
	 */
	function columnCopyFor(col: string): NonNullable<MenuTarget['columnCopy']> {
		const whole = !!sheet && !(sheet.isSampled && sheet.rowCount > rows.length);
		const filterActive = !!workspace.activeFilter;
		const run = (list: readonly Record<string, unknown>[], what: string) => {
			const r = columnToText(list, col, multiOrig, sheet?.fullValues);
			void copyText(r.text, 'Copied ' + r.count.toLocaleString() + ' ' + what + (r.count === 1 ? ' value' : ' values'), true);
		};
		const all = rows as unknown as Record<string, unknown>[];
		const shown = sortedRows as unknown as Record<string, unknown>[];
		return {
			filterActive,
			copyAll: whole && rows.length <= COLUMN_COPY_MAX_ROWS ? () => run(all, 'column') : undefined,
			copyFiltered:
				filterActive && whole && !(useAsync && asyncFilter.searching) && shown.length <= COLUMN_COPY_MAX_ROWS
					? () => run(shown, 'filtered column')
					: undefined
		};
	}
	const hasRowNotes = $derived(notesStore.notes.some((n) => n.anchor.kind === 'row'));
	/** Whole-row note being flashed (same ring/fade as a cell note's scroll-to highlight). */
	let rowFlash = $state.raw<RowAnchor | null>(null);
	let rowFlashTimer: ReturnType<typeof setTimeout> | null = null;
	function flashRows(r: RowAnchor) {
		rowFlash = null;
		if (rowFlashTimer) clearTimeout(rowFlashTimer);
		requestAnimationFrame(() => {
			rowFlash = r;
			rowFlashTimer = setTimeout(() => { rowFlash = null; rowFlashTimer = null; }, 1400);
		});
	}
	function inRowFlash(orig: number): boolean {
		return rowFlash !== null && rowAnchorContains(rowFlash, (sheet?.name ?? ''), orig);
	}
	/**
	 * Notes-pane click on a whole-row note. One row: same jump as a cell note (clear a hiding filter,
	 * scroll, select). Several rows: show just those rows, like a multi-cell note. Either way the rows flash.
	 */
	$effect(() => {
		const r = workspace.selectRows;
		if (!r || r.sheet !== (sheet?.name ?? '') || r.runs.length === 0) return;
		multi.clear();
		flashRows(r);
		const col = (columns)[0];
		if (rowAnchorCount(r) > 1) {
			workspace.setActiveFilter(rowRunsActiveFilter(r.runs));
			if (col) armRangeSelect({ column: col, row: r.runs[0][0] });
		} else if (col) {
			workspace.requestScrollToCell(r.sheet, col, r.runs[0][0]);
		}
		workspace.clearSelectRows();
	});
	/** Row Details header square click: flash the row / cells of a note without filtering or selecting. */
	$effect(() => {
		const f = workspace.flashNote;
		if (!f || f.sheet !== (sheet?.name ?? '')) return;
		if (f.kind === 'row') flashRows(f);
		else flashRange(f);
		workspace.clearFlashNote();
	});
	function copyMulti(plainOnly = false) {
		const a = multi.anchor;
		if (!a) return;
		const r = selectionToTsv(a, columns, sortedRows as unknown as Record<string, unknown>[], multiOrig, sheet?.fullValues);
		if (multi.rowMode) {
			const n = r.text ? r.text.split('\n').length : 0;
			void copyText(r.text, r.truncated ? 'Copied the first ' + n.toLocaleString() + ' rows (copy limit)' : 'Copied ' + n.toLocaleString() + ' rows', plainOnly);
			return;
		}
		void copyText(r.text, r.truncated ? 'Copied the first ' + r.cells.toLocaleString() + ' cells (copy limit)' : 'Copied ' + r.cells.toLocaleString() + ' cells', plainOnly);
	}
	/** Click on a row number: plain = select the row (and start a range), Shift = extend, Ctrl/Cmd = add/remove. */
	function onRowNumClick(e: MouseEvent, absIdx: number, orig: number, row: Record<string, unknown>) {
		e.stopPropagation();
		const ref = { absIdx, orig };
		const origAt = (i: number) => {
			const r = sortedRows[i] as Record<string, unknown> | undefined;
			return r ? multiOrig(r, i) : undefined;
		};
		if (e.shiftKey && multi.extendRows(ref, columns, origAt, (sheet?.name ?? ''))) return;
		if (e.ctrlKey || e.metaKey) {
			multi.toggleRow(ref, columns, (sheet?.name ?? ''));
			return;
		}
		multi.setRowAnchor(ref);
		selectRow(absIdx, row);
		const rn = rowNoteAt(notesStore.notes, (sheet?.name ?? ''), orig);
		if (rn) onPinClick(rn.id);
	}
	/** Right-click on a row number inside a row selection: offer Copy/Clear for the whole selection. */
	function rowMenuMulti(orig: number): Partial<MenuTarget> {
		if (multi.rowMode && multi.anchor && multi.hasRow(orig)) {
			return { multi: { range: multi.anchor, count: multi.count, copy: () => copyMulti(), copyPlain: () => copyMulti(true), singleColumn: false, rows: buildRowAnchor((sheet?.name ?? ''), multi.anchor.cols[0]?.runs.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k)) ?? []), clear: () => multi.clear() } };
		}
		return {};
	}
	/** Context-menu target for a cell; carries the multi-selection when the click is inside it. */
	function cellMenuTarget(col: string, absIdx: number, orig: number, row: Record<string, unknown>, extra: Partial<MenuTarget> = {}): MenuTarget {
		const base: MenuTarget = { kind: 'cell', column: col, value: row[col], rowIndex: absIdx, rowData: row, columns: columns, ...extra };
		if (multi.active && multi.anchor && multi.has(col, orig)) {
			return { ...base, multi: { range: multi.anchor, count: multi.count, copy: () => copyMulti(), copyPlain: () => copyMulti(true), singleColumn: !multi.rowMode && multi.anchor.cols.length === 1, clear: () => multi.clear() } };
		}
		if (multi.active) multi.clear();
		return base;
	}
	const rangeNotes = $derived(notesStore.notes.filter((n) => n.anchor.kind === 'range'));
	$effect(() => {
		if (!multi.active) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') multi.clear();
			else if ((e.key === 'c' || e.key === 'C') && (e.ctrlKey || e.metaKey) && !(window.getSelection()?.toString())) {
				e.preventDefault();
				copyMulti();
			}
		};
		window.addEventListener('keydown', onKey, true);
		return () => window.removeEventListener('keydown', onKey, true);
	});
	// Clear the multi-selection when the table's rows or columns change underneath it.
	$effect(() => {
		void columns;
		untrack(() => multi.clear());
	});



	// ============================================================
	// Sort + filter — driven by the SHARED workspace store
	// ============================================================
	// Sort and filter both live on the workspace store (workspace.activeSort /
	// workspace.activeFilter) so the chat query engine and header clicks use a
	// single source of truth. Previously this viewer kept a LOCAL sort that the
	// chat engine couldn't see, so chat "sort by X" did nothing visible on the
	// Excel path. `sort` here is just an alias for the store value.
	const sort = $derived(workspace.activeSort);

	// Apply the active filter (set by the chat query engine) to the sheet rows.
	// Mirrors the logic in DocumentPane's CSV path: supports filterTree (compound
	// boolean), dateFilter (date comparison), and simple pattern/column matching.
	// Big sheets are filtered in short slices so the tab stays responsive.
	const asyncFilter = new AsyncRowFilter<Record<string, unknown>>();
	const filterTreeNow = $derived(workspace.activeFilter?.filterTree ?? null);
	const useAsync = $derived(filterTreeNow !== null && rows.length >= ASYNC_FILTER_MIN_ROWS);
	$effect(() => {
		if (!useAsync || filterTreeNow === null) {
			asyncFilter.cancel();
			return;
		}
		// Adding a condition to a finished filter only re-checks the rows that already matched.
		asyncFilter.startTree(rows, [rows, columns], filterTreeNow, (t) => compileFilter(t, { columns }));
	});

	// Keep the saved match count in step with the async scan. A big sheet is filtered with
	// count 0 at apply time, so without this the .cesvu export reports 0 matching rows.
	$effect(() => {
		const f = workspace.activeFilter;
		if (!useAsync || !f) return;
		const next = liveMatchCountUpdate(f, asyncFilter.total, asyncFilter.searching);
		if (next) workspace.setActiveFilter(next);
	});

	const filteredRows = $derived((() => {
		const f = workspace.activeFilter;
		if (!f) return rows;

		// Compound boolean filter tree takes precedence. Use the canonical
		// evaluate() from filter.ts (same engine DocumentPane uses) so AND/OR/NOT,
		// all leaf ops, and fuzzy column resolution behave identically.
		if (f.filterTree) {
			if (useAsync) return asyncFilter.rows;
			return rows.filter(compileFilter(f.filterTree, { columns }));
		}


		// Date comparison filter.
		if (f.dateFilter) {
			const { dateMs, dateOp } = f.dateFilter;
			const cols = f.column ? [f.column] : columns;
			return rows.filter((row) =>
				cols.some((c) => {
					const d = parseCellDate(row[c]);
					if (!d) return false;
					const ms = d.getTime();
					switch (dateOp) {
						case 'after': return ms > dateMs;
						case 'before': return ms < dateMs;
						case 'on': return new Date(ms).toDateString() === new Date(dateMs).toDateString();
						case 'not_on': return new Date(ms).toDateString() !== new Date(dateMs).toDateString();
						case 'on_or_after': return ms >= dateMs;

						case 'on_or_before': return ms <= dateMs;
						default: return ms > dateMs;
					}
				})
			);
		}

		// Simple pattern filter. matchesValue() adds numeric + Excel date-serial ⇄
		// date-string equivalence on top of substring matching — so on this Excel
		// path "LastUpdate = 46133" matches the row whose LastUpdate cell shows the
		// formatted date that serial 46133 represents.
		if (!f.pattern) return rows;
		const col = f.column;
		return rows.filter((row) => {
			if (col) {
				return matchesValue(row[col], f.pattern, 'contains');
			}
			return columns.some((c) => matchesValue(row[c], f.pattern, 'contains'));
		});

	})());

	// Sort the (already filtered) rows.
	const sortedRows = $derived((() => {
		if (!sort) return filteredRows;
		const col = sort.column;
		const dir = sort.direction;
		return [...filteredRows].sort((a, b) => {
			const av = a[col];
			const bv = b[col];
			const an = Number(av);
			const bn = Number(bv);
			if (!isNaN(an) && !isNaN(bn) && av !== '' && bv !== '') {
				return dir === 'asc' ? an - bn : bn - an;
			}
			const as = String(av ?? '').toLowerCase();
			const bs = String(bv ?? '').toLowerCase();
			if (as < bs) return dir === 'asc' ? -1 : 1;
			if (as > bs) return dir === 'asc' ? 1 : -1;
			return 0;
		});
	})());

	function handleHeaderClick(col: string) {
		const current = workspace.activeSort;
		if (!current || current.column !== col) {
			workspace.setActiveSort({ column: col, direction: 'asc' });
		} else if (current.direction === 'asc') {
			workspace.setActiveSort({ column: col, direction: 'desc' });
		} else {
			workspace.clearActiveSort();
		}
		windowStart = 0;
	}

	// ── Local helpers for filter evaluation (kept in-component, no async) ──────
	function parseCellDate(v: unknown): Date | null {
		if (!v) return null;
		const s = String(v).trim();
		const d = new Date(s);
		if (!isNaN(d.getTime())) return d;
		const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
		if (m) {
			const yr = m[3].length === 2 ? 2000 + parseInt(m[3]) : parseInt(m[3]);
			const d2 = new Date(yr, parseInt(m[1]) - 1, parseInt(m[2]));
			if (!isNaN(d2.getTime())) return d2;
		}
		return null;
	}

	// ============================================================

	// Virtual scroll (ported from DocumentPane) — 200 rows in DOM
	// ============================================================
	const RENDER_SIZE = 240;
	const OVERSCAN = 80;   // rows rendered above the viewport (absorbs scroll lag)
	// ROW_HEIGHT and the exact-pixel scroll cap live in spreadsheet-scroll.ts.
	// Every displayable sheet stays in EXACT pixel mode (1 row == ROW_HEIGHT px);
	// the old 50,000px "proportional" mode decoded a jump's landing position as a
	// wildly different row (jump to row 88, scroll, land near row 2,000).

	let windowStart = $state(0);

	const totalBuffered = $derived(sortedRows.length);
	const visibleRows = $derived(sortedRows.slice(windowStart, windowStart + RENDER_SIZE));

	function scrollTopToRowIndex(scrollTop: number): number {
		return Math.floor(scrollTop / ROW_HEIGHT);
	}

	function rowIndexToScrollTop(rowIdx: number): number {
		return rowIdx * ROW_HEIGHT;
	}

	// Spacer rows stand in for the rows outside the rendered window, so the
	// scroll height is exactly totalBuffered * ROW_HEIGHT.
	const topSpacerPx = $derived(windowStart * ROW_HEIGHT);
	const bottomSpacerPx = $derived(
		Math.max(0, (totalBuffered - windowStart - RENDER_SIZE) * ROW_HEIGHT)
	);


	// Scroll handling — coalesce (never DROP) scroll events. The previous version
	// bailed out while a frame was pending, so the final position of a fast
	// flick / momentum scroll was never read and the empty spacer rows showed as
	// a black gap. We now re-read the CURRENT scrollTop inside the rAF and run a
	// "settle" pass so the window converges on wherever the scroll stopped.
	let rafPending = false;
	let scrollEl: HTMLDivElement | null = null;
	// Last horizontal scroll position. A scroll event whose scrollLeft changed is
	// a SIDEWAYS scroll (horizontal scrollbar drag, shift-wheel, trackpad pan); we
	// must not move the row window for it — incidental vertical drift during a
	// sideways pan would otherwise shift the rendered rows. Starts at 0 (the
	// initial DOM value) so a first PURE-vertical scroll isn't misread as
	// horizontal.
	let lastSeenScrollLeft = 0;
	// One-shot guard used by note jumps. Programmatic scrollTop writes fire

	// the normal scroll handler; this preserves the exact target window for that
	// synthetic scroll frame so the rendered rows do not settle a few rows off.
	let programmaticWindowStart = $state<number | null>(null);
	let scrollLockUntil = 0;
	let lockedScrollTop = 0;
	const SCROLL_LOCK_MS = 400;



	// The row the wheel handler is currently on. Jumps (row-jump box, note pin)
	// set it to the exact target row; native scroll (scrollbar drag, keyboard)
	// updates it from scrollTop in applyScrollWindow. handleWheel steps from it
	// instead of re-deriving the row from scrollTop.
	let lastKnownRowIndex = 0;

	function applyScrollWindow() {
		if (!scrollEl) return;
		const rowIdx = scrollTopToRowIndex(scrollEl.scrollTop);
		lastKnownRowIndex = rowIdx;
		const desired = Math.max(0, rowIdx - OVERSCAN);
		const clamped = Math.min(desired, Math.max(0, totalBuffered - RENDER_SIZE));
		if (clamped !== windowStart) windowStart = clamped;
	}

	const MAX_WHEEL_ROW_STEP = 3;
	// Minimum |deltaPx| required to move even 1 row. A trackpad's inertial
	// "coast" after lifting your fingers doesn't stop abruptly — the OS keeps
	// firing wheel events with DECAYING deltaY for roughly 0.5-1.5s, trailing
	// toward zero. Without a floor, every one of those tiny tail-end events
	// still moves at least 1 row, so a single flick produces dozens-to-
	// hundreds of 1-row steps in a row — "it keeps scrolling for a long
	// time" even though no single step is large. Dropping sub-threshold
	// events lets the decaying tail fizzle out quickly. Deliberate wheel
	// ticks are well above this; only the fading tail end falls below it.
	const MIN_WHEEL_DELTA_PX = 4;
	// A single continuous trackpad swipe fires wheel events at ~60-120Hz for
	// as long as the finger is moving (plus the momentum tail afterward) —
	// MUCH more frequently than discrete mouse-wheel "ticks". A SLIDING
	// rolling-window cap (tried previously) only limits the RATE, so a long
	// swipe still crawls indefinitely at that rate and can cover hundreds of
	// rows over a couple of seconds — still felt like "way too much."
	//
	// Fix: cap each GESTURE (one continuous run of wheel events with no gap
	// longer than WHEEL_GESTURE_GAP_MS between them) to a hard MAXIMUM
	// DURATION. Once a gesture has been moving the view for longer than
	// MAX_GESTURE_MS, further events in that SAME gesture are dropped
	// entirely — no more movement — until the user pauses (a gap longer
	// than WHEEL_GESTURE_GAP_MS) and starts a NEW gesture. This bounds the
	// total distance a single swipe can ever cover to a small, predictable
	// amount, rather than letting it crawl for as long as the finger moves.
	const WHEEL_GESTURE_GAP_MS = 100; // pause longer than this = new gesture
	const MAX_GESTURE_MS = 300;       // hard cutoff for one continuous gesture
	let gestureStartTime = 0;
	let lastWheelEventTime = 0;
	/**
	 * Wheel / trackpad scroll, throttled. The browser's native scroll has no
	 * row-count awareness: a fast flick (plus its momentum tail) can cover
	 * thousands of pixels, i.e. 1000+ rows, in one gesture. preventDefault()
	 * stops the native scroll; we instead step the CURRENT row index by a
	 * small, capped amount (further throttled by the gesture window above) and
	 * convert it to an exact scrollTop, so even a fast, sustained swipe can
	 * never move more than a bounded distance.
	 *
	 * With the scroll lock ON (off by default; toggled from the toolbar) vertical
	 * wheel input is ignored entirely; the scrollbar, the Row box and the
	 * keyboard still work.
	 */
	function handleWheel(e: WheelEvent) {
		if (!scrollEl || totalBuffered === 0) return;

		const action = wheelAction(e.deltaX, e.deltaY, e.ctrlKey, scrollLock.locked);
		if (action === 'pass') return; // pinch-zoom, or sideways scroll with the lock off
		if (action === 'block') {
			e.preventDefault();
			return;
		}
		if (action === 'scroll-horizontal') {
			// Lock ON: scroll sideways ourselves and apply ONLY the horizontal
			// part. Letting the browser do it also applied the swipe's small
			// vertical component, so the table drifted and then jumped rows.
			e.preventDefault();
			scrollEl.scrollLeft += horizontalDeltaPx(e.deltaX, e.deltaMode, scrollEl.clientWidth);
			return;
		}

		// Deliberate wheel input always wins over a prior jump's scroll lock.
		programmaticWindowStart = null;

		let deltaPx = e.deltaY;
		if (e.deltaMode === 1) deltaPx *= ROW_HEIGHT;
		else if (e.deltaMode === 2) deltaPx *= scrollEl.clientHeight;
		if (deltaPx === 0) return;
		if (Math.abs(deltaPx) < MIN_WHEEL_DELTA_PX) return;

		e.preventDefault();

		const now = performance.now();
		// A gap longer than WHEEL_GESTURE_GAP_MS since the last wheel event
		// means the finger lifted (or a mouse-wheel tick was isolated) —
		// this event starts a BRAND NEW gesture with a fresh time budget.
		if (now - lastWheelEventTime > WHEEL_GESTURE_GAP_MS) {
			gestureStartTime = now;
		}
		lastWheelEventTime = now;
		// Hard cutoff: this gesture has already been moving the view for
		// longer than MAX_GESTURE_MS — stop granting it any more movement,
		// no matter how many more wheel events arrive, until it pauses and
		// a new gesture begins.
		if (now - gestureStartTime > MAX_GESTURE_MS) return;

		const rawRows = deltaPx / ROW_HEIGHT;
		const rowStep =
			Math.sign(rawRows) * Math.min(MAX_WHEEL_ROW_STEP, Math.max(1, Math.round(Math.abs(rawRows))));

		// Step from lastKnownRowIndex (the exact row of the last jump or wheel
		// step) rather than re-deriving it from scrollTop.
		const targetRowIdx = Math.max(0, Math.min(lastKnownRowIndex + rowStep, totalBuffered - 1));
		lastKnownRowIndex = targetRowIdx;

		scrollEl.scrollTop = rowIndexToScrollTop(targetRowIdx);
	}

	/**
	 * Arrow / Page / Home / End navigation. Listens on the WINDOW so it works
	 * whenever the user isn't typing, with no need for the table to hold focus
	 * (jumping with the Row box leaves focus on <body>). Each key moves
	 * scrollTop relative to where the view IS — a jump centers the target row,
	 * so stepping from a derived "current row" shifted the view by half a page.
	 */
	function handleWindowKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && expandedCell) expandedCell = null;
		if (!scrollEl || totalBuffered === 0 || e.defaultPrevented) return;
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		// Only act while THIS table is on screen and the user isn't typing in a
		// field, a dialog, or on a control that owns the arrow keys.
		if (!scrollEl.isConnected || scrollEl.offsetParent === null) return;
		const t = e.target as HTMLElement | null;
		if (t) {
			const tag = t.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return;
			if (t.closest('[role="dialog"], [role="separator"], [role="menu"], [role="tablist"]')) return;
		}
		// Left/Right pan sideways (works regardless of the scroll lock, which
		// only affects wheel/trackpad). Up/Down/Page/Home/End keep working too
		// while locked -- the lock never applied to the keyboard, only the wheel.
		{
			const maxLeft = Math.max(0, scrollEl.scrollWidth - scrollEl.clientWidth);
			const nextLeft = keyScrollLeftTarget(e.key, scrollEl.scrollLeft, maxLeft);
			if (nextLeft !== null) {
				e.preventDefault();
				scrollEl.scrollLeft = nextLeft;
				return;
			}
		}
		const maxTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
		const next = keyScrollTarget(e.key, scrollEl.scrollTop, scrollEl.clientHeight, maxTop);
		if (next === null) return;
		e.preventDefault();
		programmaticWindowStart = null; // a deliberate key press ends any jump lock
		scrollEl.scrollTop = next;
		lastKnownRowIndex = scrollTopToRowIndex(next);
	}

	/**
	 * Svelte action: attach `wheel` as a NON-PASSIVE native listener.
	 * Svelte 5's `onwheel={...}` attribute binds the listener as PASSIVE, so
	 * preventDefault() would silently no-op (see
	 * https://github.com/sveltejs/svelte/issues/15066). Also assigns
	 * `scrollEl` on mount so a wheel event on a freshly-opened sheet always
	 * finds a non-null scrollEl.
	 */
	function nonPassiveWheel(node: HTMLElement, handler: (e: WheelEvent) => void) {
		scrollEl = node as HTMLDivElement;
		node.addEventListener('wheel', handler, { passive: false });
		return {
			destroy() {
				node.removeEventListener('wheel', handler);
			}
		};
	}

	function handleTableScroll(e: Event) {
		scrollEl = e.currentTarget as HTMLDivElement;
		// Note-jump scroll lock. While active, HOLD the window at the jump target
		// and only re-anchor the spacer to the live scrollTop. This swallows the
		// synthetic scroll events the jump's scrollTop assignment fires AND any
		// residual momentum from a prior flick, so neither can drag the rendered
		// block off the row — the "keeps flinging down after the highlight" bug.
		if (programmaticWindowStart !== null) {
			if (performance.now() < scrollLockUntil) {
				windowStart = programmaticWindowStart;
				// Re-assert the landing scrollTop. Writing scrollTop cancels the
				// browser's in-flight inertial (momentum) scroll, so a flick that
				// was still decelerating when the jump fired can't carry the view
				// past the row. Only write when it actually drifted (avoids a
				// pointless event storm).
				if (Math.abs(scrollEl.scrollTop - lockedScrollTop) > 0.5) {
					scrollEl.scrollTop = lockedScrollTop;
				}
				return;
			}
			// Lock expired — release and resume normal windowing.
			programmaticWindowStart = null;
		}
		// Detect a SIDEWAYS scroll synchronously, at event time. If scrollLeft
		// changed, this event is a horizontal scroll (scrollbar drag, shift-wheel,
		// trackpad pan) — do NOT move the row window. We decide this HERE, not in
		// the rAF, because the settle pass calls applyScrollWindow twice and the
		// second call would otherwise re-derive rows from any incidental vertical
		// drift.
		const sl = scrollEl.scrollLeft;
		if (sl !== lastSeenScrollLeft) {
			lastSeenScrollLeft = sl;
			// Leave windowStart (the rendered rows) untouched.
			return;
		}
		if (rafPending) return;
		rafPending = true;
		requestAnimationFrame(() => {
			rafPending = false;
			applyScrollWindow();
			requestAnimationFrame(() => {
				applyScrollWindow();
			});
		});
	}



// Reset scroll + clear the sort when the active sheet changes. A sort set
// against one sheet's columns means nothing on another sheet. Filters are
// NOT cleared here: the store keeps one filter per sheet (see workspace).
	let lastSheet = $state('');
	$effect(() => {
		if (sheet && sheet.name !== lastSheet) {
			lastSheet = sheet.name;
			expandedCell = null;
			windowStart = 0;
			workspace.clearActiveSort();
			// Stamp rows with their original sheet index (__rowIdx__) so note
			// anchors stay stable across sort/filter. Only stamp once per sheet
			// (if already set, skip to keep it O(1) on repeated visits).
			const r = workspace.currentRows;
			for (let i = 0; i < r.length; i++) {
				if ((r[i] as Record<string, unknown>).__rowIdx__ === undefined) {
					(r[i] as Record<string, unknown>).__rowIdx__ = i;
				}
			}
		}
	});


	// Reset the virtual-scroll window to the top whenever the active filter or
	// sort changes. Without this, applying a filter while scrolled down leaves
	// visibleRows = sortedRows.slice(windowStart, …) pointing past the (smaller)
	// filtered result — so the pane looks blank even though rows matched
	// ("the filter is applied but it's not visible"). Snap the window and the
	// real DOM scrollTop back to 0 so matches are shown immediately.
	$effect(() => {
		void workspace.activeFilter;
		void workspace.activeSort;
		expandedCell = null;
		windowStart = 0;
		if (scrollEl) scrollEl.scrollTop = 0;
	});


	// ── Cell notes — pin overlay + scroll-to-cell ──────────────────────────
	// NotesMode is the single source of truth for whether the pin overlay is
	// visible. The pin itself is a small yellow dot in the cell's top-right
	// corner (rendered inside the <td> below). The pin shows the note's
	// number in the bubble list; for the rare case of 2+ notes on one cell,
	// the count is shown instead.
	const showCellPins = $derived(workspace.notesMode);

	/** Per-cell note count for the current sheet, keyed by `${col}\0${rowIndex}`.
	 *  Only cells with at least one note appear in the map. Recomputed when
	 *  the note list changes. O(n) over the note list — cheap; per-file note
	 *  count is small (tens, not thousands). */
	const cellNoteCounts = $derived.by<Map<string, number>>(() => {
		const out = new Map<string, number>();
		const sheetName = sheet?.name ?? '';
		for (const n of notesStore.notes) {
			const pc = pinCellOf(n.anchor, sheetName);
			if (!pc) continue;
			const key = `${pc.column}\0${pc.row}`;
			out.set(key, (out.get(key) ?? 0) + 1);
		}
		return out;
	});

	/** Per-column note count (column-level notes with rowIndex = -1). */
	const columnNoteCounts = $derived.by<Map<string, number>>(() => {
		const out = new Map<string, number>();
		const sheetName = sheet?.name ?? '';
		for (const n of notesStore.notes) {
			if (n.anchor.kind !== 'cell') continue;
			if (n.anchor.sheet !== sheetName) continue;
			if (n.anchor.rowIndex !== -1) continue;
			out.set(n.anchor.column, (out.get(n.anchor.column) ?? 0) + 1);
		}
		return out;
	});

	const columnNoteFirstId = $derived.by<Map<string, string>>(() => {
		const out = new Map<string, string>();
		const sheetName = sheet?.name ?? '';
		for (const n of notesStore.notes) {
			if (n.anchor.kind !== 'cell') continue;
			if (n.anchor.sheet !== sheetName) continue;
			if (n.anchor.rowIndex !== -1) continue;
			if (!out.has(n.anchor.column)) out.set(n.anchor.column, n.id);
		}
		return out;
	});

	/** Pin colour per note id (undefined = default yellow). */
	const colorById = $derived.by<Map<string, NoteColor | undefined>>(() => {
		const m = new Map<string, NoteColor | undefined>();
		for (const n of notesStore.notes) m.set(n.id, n.color);
		return m;
	});

	/** Pane number of each top-level note. Replies have no number; their pins are drawn darker. */
	const topNumber = $derived(topLevelNumbers(notesStore.notes));
	const cellPinLists = $derived.by<Map<string, CellPin[]>>(() => {
		const out = new Map<string, CellPin[]>();
		const sheetName = sheet?.name ?? '';
		for (const n of notesStore.notes) {
			const pc = pinCellOf(n.anchor, sheetName);
			if (!pc) continue;
			const key = `${pc.column}\0${pc.row}`;
			const list = out.get(key);
			const pin = { id: n.id, num: topNumber.get(n.id) ?? 0, color: n.color, isReply: !!n.replyTo };
			if (list) list.push(pin);
			else out.set(key, [pin]);
		}
		return out;
	});
	const columnNotePaneNumber = $derived.by<Map<string, number>>(() => {
		const out = new Map<string, number>();
		const sheetName = sheet?.name ?? '';
		for (const n of notesStore.notes) {
			if (n.replyTo) continue;
			if (n.anchor.kind !== 'cell') continue;
			if (n.anchor.sheet !== sheetName) continue;
			if (n.anchor.rowIndex !== -1) continue;
			if (!out.has(n.anchor.column)) out.set(n.anchor.column, topNumber.get(n.id) ?? 0);
		}
		return out;
	});

	/** Currently highlighted cell (after a scroll-to-cell effect). Drives the
	 *  brief ring on the cell. Cleared automatically after HIGHLIGHT_MS. */
	/** Column flashed by a whole-column note jump (header plus its visible cells). */
	let flashedColumn = $state<string | null>(null);
	let columnFlashTimer: ReturnType<typeof setTimeout> | null = null;
	async function flashColumn(col: string) {
		if (columnFlashTimer) clearTimeout(columnFlashTimer);
		flashedColumn = null;
		await tick(); // drop the class first so a repeat click restarts the animation
		flashedColumn = col;
		if (scrollEl) scrollColumnIntoView(scrollEl, col);
		columnFlashTimer = setTimeout(() => { flashedColumn = null; columnFlashTimer = null; }, HIGHLIGHT_MS);
	}

	let highlightKey = $state<string | null>(null);
	let highlightTimer: ReturnType<typeof setTimeout> | null = null;
	const HIGHLIGHT_MS = 1400;

	function flashHighlight(col: string, rowIndex: number) {
		const key = `${col}\0${rowIndex}`;
		highlightKey = key;
		if (highlightTimer) clearTimeout(highlightTimer);
		highlightTimer = setTimeout(() => { highlightKey = null; highlightTimer = null; }, HIGHLIGHT_MS);
	}

	/** Consume workspace.scrollToCell. Resolves the stored original row index
	 *  (__rowIdx__) to the current display position in sortedRows so the scroll
	 *  lands on the correct row even when filter/sort is active. */
	$effect(() => {
		const target = workspace.scrollToCell;
		if (!target) return;
		// Only honor signals aimed at THIS sheet.
		if (target.sheet !== (sheet?.name ?? '')) return;

		// Whole-column note: flash the column; leave filters and row position alone.
		if (target.rowIndex === -1) {
			const column = target.column;
			workspace.clearScrollToCell();
			untrack(() => void flashColumn(column));
			return;
		}


		// Resolve original sheet row index → current display position.
		// sortedRows[i].__rowIdx__ holds the original index stamped at sheet
		// activation. Falls back to treating rowIndex as a display index for
		// legacy notes created before the stamp was introduced.
		let visualIdx = sortedRows.findIndex(
			(r) => (r as Record<string, unknown>).__rowIdx__ === target.rowIndex
		);
		if (visualIdx === -1) {
			if (workspace.activeFilter) {
				// Row is filtered out — clear the filter; effect re-runs with all rows.
				workspace.clearActiveFilter();
				return; // don't clear signal; re-run will find the row
			}
			// No filter active but __rowIdx__ not found: fall back to raw index.
			visualIdx = Math.min(target.rowIndex, sortedRows.length - 1);
		}

		// Render the target row into the virtual window, then position the
		// scroll (see scrollRowIntoView).
		const clamped = Math.min(
			Math.max(0, visualIdx - OVERSCAN),
			Math.max(0, totalBuffered - RENDER_SIZE)
		);
		programmaticWindowStart = clamped;
		windowStart = clamped;
		// Pre-position the lock at the target so the rendered block is already
		// close before scrollRowIntoView measures (prevents a one-frame flash).
		const preAnchor = rowIndexToScrollTop(visualIdx);
		// Arm the scroll lock RIGHT NOW — before scrollRowIntoView's tick()/rAF
		// gap. If the user flicked the scrollbar and THEN clicked a note, the
		// momentum is still firing scroll events. Without an already-armed lock,
		// one of those events lands in the gap, sees the lock expired, nulls
		// programmaticWindowStart, and recomputes windowStart from the OLD scroll
		// position — so the target row is never rendered and querySelector can't
		// find it (the "won't snap unless started from the top" bug). Holding the
		// window at `clamped` through the gap keeps the row in the DOM.
		lockedScrollTop = preAnchor;
		scrollLockUntil = performance.now() + SCROLL_LOCK_MS;
		const col = target.column;
		// Select the note's cell so the row stays highlighted and the Row box follows.
		const noteRow = sortedRows[visualIdx] as Record<string, unknown> | undefined;
		if (noteRow) untrack(() => selectCell(col, visualIdx, noteRow[col], noteRow));
		workspace.clearScrollToCell();
		void scrollRowIntoView(visualIdx, col, clamped);
	});

	/** Phase 2 of the note jump: after the virtual window has rendered the
	 *  target row, position it via a SINGLE direct scrollTop assignment (no
	 *  scrollIntoView). scrollIntoView animates and can chase the rendered block
	 *  as the window re-anchors — the "keeps flinging down" symptom. A one-shot
	 *  scrollTop set is instant, and the scroll lock (below) holds the window
	 *  fixed so the synthetic scroll events it fires — plus any leftover
	 *  momentum — can't drag us off the row. */
	async function scrollRowIntoView(visualIdx: number, col: string, clamped: number) {
		// Wait for Svelte to flush the windowStart change, then one more frame so
		// layout (spacer heights) has settled before we measure the row.
		await tick();
		await new Promise((r) => requestAnimationFrame(() => r(null)));
		const el = scrollEl?.querySelector(
			`tr[data-rowidx="${visualIdx}"]`
		) as HTMLElement | null;
		if (el && scrollEl) {
			// Engage the lock BEFORE we move, so the scroll events this assignment
			// fires are absorbed (window held at `clamped`, no recompute/drift).
			programmaticWindowStart = clamped;
			scrollLockUntil = performance.now() + SCROLL_LOCK_MS;
			// Center the row using its live offset within the scroll content.
			const elTop = el.offsetTop;
			const centered = elTop - Math.max(0, (scrollEl.clientHeight - ROW_HEIGHT) / 2);
			const maxST = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
			const finalTop = Math.max(0, Math.min(centered, maxST));
			scrollEl.scrollTop = finalTop;
			lockedScrollTop = finalTop; // re-asserted during the lock to kill momentum
			// Record the exact row just landed on so the next wheel tick steps from it.
			lastKnownRowIndex = visualIdx;
		}
		flashHighlight(col, visualIdx);
	}

	// ── "Row [n] / total" jump control (sheet info bar toolbar) ─────────────
	// Independent of the note-pin scrollToCell signal above — this is a
	// direct, local UI interaction (type a row number, land there), styled
	// after PdfViewer's "Page [n] / numPages" control. Deliberately uses
	// VISUAL/display row position (current sortedRows order, post sort/filter)
	// rather than the stable __rowIdx__ file-origin index that scrollToCell
	// resolves — "row 42" means "the 42nd row you can currently see," so no
	// filter-clearing dance is needed the way the note-jump signal requires.
	/** The row-jump input's own value — null when the field is empty mid-edit. */
	let rowJumpValue = $state<number | null>(1);

	function commitRowJump() {
		if (rowJumpValue === null || !Number.isFinite(rowJumpValue) || totalBuffered === 0) {
			rowJumpValue = null;
			return;
		}
		// Typed file row if it is visible under the filter/sort, else a position among the visible rows.
		const visualIdx = resolveRowJump(rowJumpValue, sortedRows as Record<string, unknown>[]);
		rowJumpValue = fileRowNumber(sortedRows[visualIdx] as Record<string, unknown>, visualIdx);
		const clamped = Math.min(
			Math.max(0, visualIdx - OVERSCAN),
			Math.max(0, totalBuffered - RENDER_SIZE)
		);
		programmaticWindowStart = clamped;
		windowStart = clamped;
		// Land exactly on the row: in exact mode scrollTop is row * ROW_HEIGHT.
		lockedScrollTop = rowIndexToScrollTop(visualIdx);
		scrollLockUntil = performance.now() + SCROLL_LOCK_MS;
		// The jump SELECTS the row (persistent highlight) instead of a transient
		// flash: the selection is the single "current row" shared with clicks.
		const target = sortedRows[visualIdx] as Record<string, unknown> | undefined;
		if (target) selectRow(visualIdx, target);
		// Empty column key => scrollRowIntoView's flash matches no cell.
		void scrollRowIntoView(visualIdx, '', clamped);
	}

	// Option A: the Row box / counter follow the selected row (click OR jump).
	$effect(() => {
		const idx = selectedRowKey;
		if (idx === null) return;
		untrack(() => {
			// The box shows the selected row's file row number (the gutter number).
			if (idx + 1 !== rowJumpValue) rowJumpValue = idx + 1;
		});
	});

	// Row Details pane ▲/▼: move the selected row by one visible row (clamped by the commit).
	$effect(() => {
		const s = workspace.rowStep;
		if (!s) return;
		untrack(() => {
			workspace.clearRowStep();
			const cur = sortedRows.findIndex((r) => (r as Record<string, unknown>).__rowIdx__ === selectedRowKey);
			if (cur === -1 || totalBuffered === 0) return;
			const next = Math.max(0, Math.min(cur + s.delta, totalBuffered - 1));
			rowJumpValue = fileRowNumber(sortedRows[next] as Record<string, unknown>, next);
			commitRowJump();
		});
	});

	function handleRowJumpKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			(e.target as HTMLInputElement).blur();
		}
	}



	/** Click handler for a pin: open the Notes pane (if not already open)
	 *  and scroll/focus the matching note bubble. Notes is gated by
	 *  `workspace.openPane` (single slot). Same one-liner pattern the
	 *  cell-context-menu "Add note" action uses. */
	/** Open "+N" popover: every note on one cell, anchored to the pin that was clicked. */
	let pinMenu = $state.raw<{ pins: CellPin[]; anchor: { left: number; top: number; bottom: number } } | null>(null);
	/** Right-click a pin: read-only popover with the full note text (left-click still opens the Notes pane). */
	let notePop = $state.raw<{ items: PopoverNote[]; more: number; anchor: { left: number; top: number; bottom: number } } | null>(null);
	function showNotePop(e: Event, ids: string[], keepMenu = false) {
		e.preventDefault();
		e.stopPropagation();
		if (!keepMenu) pinMenu = null;
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const { items, more } = popoverNotes(notesStore.notes, ids);
		notePop = items.length ? { items, more, anchor: { left: r.left, top: r.top, bottom: r.bottom } } : null;
	}
	/** Ids of the whole-column notes on a column (header pin). */
	function columnNoteIdsFor(col: string): string[] {
		const sn = sheet?.name ?? '';
		return notesStore.notes
			.filter((n) => n.anchor.kind === 'cell' && n.anchor.sheet === sn && n.anchor.column === col && n.anchor.rowIndex === -1)
			.map((n) => n.id);
	}
	function openPin(e: Event, pp: PlannedPin) {
		if (!pp.all) { pinMenu = null; onPinClick(pp.id); return; }
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		pinMenu = { pins: pp.all, anchor: { left: r.left, top: r.top, bottom: r.bottom } };
	}
	function onPinClick(noteId: string) {
		if (workspace.openPane?.kind !== 'notes') {
			workspace.openNotesPane();
		}
		workspace.requestFocusNote(noteId);
		// A pin click also flashes the note's cell(s) on the grid, the same as the bubble does.
		const jump = pinJumpFor(notesStore.notes.find((n) => n.id === noteId)?.anchor ?? { kind: 'prose', offset: 0 });
		if (jump?.kind === 'cell') workspace.requestScrollToCell(jump.sheet, jump.column, jump.rowIndex);
		else if (jump?.kind === 'range') workspace.requestFlashNote(jump.anchor);
	}

	/** Handle to the mounted FilterBar instance, so the toolbar's "Filter"
	 *  button (below) can trigger "+ Add condition" the same way the CSV
	 *  path's own Filter button does — see FilterBar's addConditionExternal(). */
	let filterBarRef = $state<{ addConditionExternal: () => void } | null>(null);

</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if pinMenu}
	<PinOverflow pins={pinMenu.pins} anchor={pinMenu.anchor} onclose={() => (pinMenu = null)} oncontext={(e, id) => showNotePop(e, [id], true)} onpick={(id) => { pinMenu = null; onPinClick(id); }} />
{/if}

{#if notePop}
	<NotePopover notes={notePop.items} more={notePop.more} anchor={notePop.anchor} onclose={() => (notePop = null)} onopen={(id) => { notePop = null; pinMenu = null; onPinClick(id); }} />
{/if}

<div class="flex flex-col h-full bg-surface dark:bg-slate-950 overflow-hidden">
	{#if !workbook || !sheet}
		<!-- EMPTY / LOADING STATE -->
		<div class="h-full flex items-center justify-center">
			{#if workbook && !sheet}
				<p class="text-xs text-gray-400 dark:text-gray-600 p-4">This workbook has no sheets.</p>
			{:else}
				<LoadingSpinner size="md" message="No workbook loaded." />
			{/if}
		</div>
	{:else}
		<!-- Sheet tabs (hidden for single-sheet workbooks) -->
		<SheetTabs
			sheets={workbook.sheets}
			activeSheet={workspace.activeSheet}
			onSelect={(name) => workspace.setActiveSheet(name)}
		/>

		<!-- Sheet info bar -->
		<div class="flex items-center gap-3 px-4 py-2 border-b border-gray-200 dark:border-slate-800 bg-surface dark:bg-slate-900 flex-shrink-0">
			<span class="text-sm text-gray-700 dark:text-gray-300 font-medium truncate flex-1">{sheet.name}</span>
			<span class="text-xs text-gray-400 dark:text-gray-600 flex-shrink-0 tabular-nums flex items-center gap-1.5">
				{#if sheet.isSampled && sheet.rowCount > rows.length}
					<span class="text-amber-500" title="Column statistics were computed from all {sheet.rowCount.toLocaleString()} rows.">
						Displaying {rows.length.toLocaleString()} of {sheet.rowCount.toLocaleString()} rows · Stats reflect all rows
					</span>
				{:else}
					{rows.length.toLocaleString()} rows
				{/if}
				· {columns.length} cols
			</span>

			{#if sort}
				<button
					onclick={() => workspace.clearActiveSort()}
					class="text-xs text-violet-700 hover:text-violet-900 dark:text-violet-500 dark:hover:text-violet-300 px-2 py-0.5 rounded border border-violet-400 dark:border-violet-800 hover:border-violet-600"
				>Clear sort ({sort.direction === 'asc' ? '▲' : '▼'} {sort.column})</button>
			{/if}

			<!-- "Row [n] / total" jump control — sits immediately LEFT of the
			     Filter button, matching the CSV path's identical control in
			     DocumentPane.svelte. Uses VISUAL row position (current
			     sortedRows order, post sort/filter) — see commitRowJump()'s
			     doc comment. Commits on Enter or blur, NOT on every keystroke;
			     out-of-range input is silently clamped — same UX as
			     PdfViewer's page-jump control and the CSV path's row-jump. -->
			{#if totalBuffered > 0}
				<label class="flex-shrink-0 inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
					<span class="uppercase tracking-wide text-[10px]">Row</span>
					<input
						type="number"
						min="1"
						max={totalBuffered}
						bind:value={rowJumpValue}
						onkeydown={handleRowJumpKeydown}
						onblur={commitRowJump}
						class="w-16 bg-gray-100 border border-gray-300 text-gray-800 dark:bg-slate-800 dark:border-slate-700 dark:text-gray-200 rounded px-1 py-0.5 text-xs text-center tabular-nums focus:outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
						aria-label="Jump to row (1 to {totalBuffered})"
						title="Jump to a row — press Enter or click away to go"
					/>
					<span class="tabular-nums">/ {totalBuffered.toLocaleString()}</span>
				</label>
			{/if}

			<!-- Scroll lock — OFF by default. While on, vertical trackpad / wheel
			     scrolling is ignored (a laptop trackpad swipe overshot); use the
			     scrollbar, the arrow / Page keys or the Row box. Shared with the
			     CSV viewer's identical button in DocumentPane.svelte. -->
			<button
				type="button"
				onclick={() => scrollLock.toggle()}
				aria-pressed={scrollLock.locked}
				class="flex-shrink-0 inline-flex items-center gap-1 text-xs px-2 py-1 rounded border transition-colors {scrollLock.locked ? 'border-blue-600/60 bg-blue-100 text-blue-800 dark:border-blue-700/60 dark:bg-blue-900/30 dark:text-blue-300' : 'border-gray-300 text-gray-600 hover:bg-gray-100 dark:border-slate-700 dark:text-gray-400 dark:hover:bg-slate-800'}"
				title={scrollLock.locked ? 'Scroll lock ON — trackpad/wheel scrolling is disabled. Use the scrollbar, arrow keys or the Row box. Click to turn off.' : 'Scroll lock OFF — click to disable trackpad/wheel scrolling'}
			>
				<span aria-hidden="true">{scrollLock.locked ? '🔒' : '🔓'}</span> Scroll lock
			</button>

			<!-- Manual filter trigger — adds a condition row WITHOUT any LLM
			     call, matching the CSV path's identical "Filter" button in
			     DocumentPane.svelte. Notes viewing lives solely in the
			     header's Chat/Notes tab (both drive the same
			     workspace.openPane slot; a dedicated button here would just
			     duplicate it). -->
			<button
				type="button"
				onclick={() => filterBarRef?.addConditionExternal()}
				class="flex-shrink-0 inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded border border-amber-500 bg-amber-50 text-amber-800 hover:text-amber-900 hover:border-amber-600 hover:bg-amber-100 dark:border-amber-700/60 dark:bg-transparent dark:text-amber-300 dark:hover:text-amber-100 dark:hover:bg-amber-900/30 transition-colors"
				title="Add a filter condition"
			>
				<span aria-hidden="true">🔍</span> Filter
			</button>

		</div>

		<!-- Filter bar (Excel path) — same component DocumentPane uses on
		     the CSV path. Edits publish back to workspace.activeFilter.
		     The FilterBar is internally AND-only and supports the
		     'outside' op natively (renders as "↔ outside [lo, hi]"). -->
		<FilterBar bind:this={filterBarRef} columns={columns} rows={rows} matchCount={useAsync && !asyncFilter.searching ? asyncFilter.total : filteredRows.length} searching={useAsync && asyncFilter.searching} progress={asyncFilter.progress} truncated={useAsync && asyncFilter.truncated} displayRows={sortedRows as Record<string, unknown>[]} fullValues={sheet?.fullValues} />

		<!-- Row-limit notice: Excel sheets past the preview limit show only the first rows (stats still cover every row).
		     There is no Load more for Excel, so point at the CSV route, which supports the whole file. -->
		{#if sheet.isSampled && sheet.rowCount > rows.length}
			<div class="flex-shrink-0 px-4 py-2 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-300" role="status">
				Showing the first <strong class="tabular-nums">{rows.length.toLocaleString()}</strong> of
				<strong class="tabular-nums">{sheet.rowCount.toLocaleString()}</strong> rows. Statistics cover every row, but the table, sort and filter only use the rows shown.
				To browse the full sheet, export it as CSV and open that file instead.
			</div>
		{/if}

		<!-- Table -->

		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<!-- overflow-anchor: none — this is a virtual scroller that moves its own
		     content (spacer rows + sliding row window). Chrome's scroll anchoring
		     would also shift scrollTop to compensate for rows moving, fighting the
		     arrow-key / jump positioning (keys overshot mid-sheet). -->
		<div class="flex-1 csv-scroll-container overflow-auto" style="overflow-anchor: none;" onscroll={handleTableScroll} use:nonPassiveWheel={handleWheel} role="region" aria-label="{sheet.name} data table">
			{#if columns.length === 0}
				<p class="text-xs text-gray-400 dark:text-gray-600 p-4">This sheet has no columns.</p>
			{:else}
				<table class="w-full text-xs border-collapse">
					<thead class="sticky top-0 z-10">
						<tr class="bg-white dark:bg-slate-900 border-b border-gray-200 dark:border-slate-800">
							<th class="w-10 px-2 py-2.5 text-center text-gray-400 dark:text-gray-600 font-normal border-r border-gray-200 dark:border-slate-800 select-none">#</th>
							{#each columns as col}
								{@const sortState = sort?.column === col ? sort.direction : null}
								{@const prof = profileFor(col)}
								{@const colNotes = columnNoteCounts.get(col) ?? 0}
								<th
									data-col={col}
									class="px-3 py-2 text-left font-semibold whitespace-nowrap select-none transition-colors
										{sortState ? 'text-violet-700 bg-violet-100 dark:text-violet-300 dark:bg-violet-950/30' : selectedColumn === col ? 'text-blue-700 bg-blue-100 dark:text-blue-300 dark:bg-blue-950/40' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-slate-800/60'} {flashedColumn === col ? 'cell-highlight' : ''}"
									oncontextmenu={(e) => openMenu(e, { kind: 'column', column: col, columns, sheet: sheet?.name, columnCopy: columnCopyFor(col) })}
								>

									<div class="flex flex-col gap-1">
										<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
										<span
											class="inline-flex items-center gap-1 cursor-pointer"
											title="Sort by {col}"
											onclick={(e) => { e.stopPropagation(); handleHeaderClick(col); }}
										>
											{col}
											{#if sortState === 'asc'}<span class="text-violet-400 text-[10px]">▲</span>
											{:else if sortState === 'desc'}<span class="text-violet-400 text-[10px]">▼</span>{/if}
											{#if showCellPins && colNotes > 0}
												{@const colFirstId = columnNoteFirstId.get(col)}
												{@const colPaneNum = columnNotePaneNumber.get(col)}
												{#if colFirstId && colPaneNum !== undefined}
													<span
														class="cell-note-pin cell-note-pin--column" style={pinStyle(colorById.get(colFirstId))}
														role="button"
														tabindex="0"
														title="{colNotes} column note{colNotes === 1 ? '' : 's'} (note #{colPaneNum} in pane for this sheet)"
														aria-label="Open column note{colNotes === 1 ? '' : 's'} for {col} (note {colPaneNum} in pane)"
														onclick={(e) => { e.stopPropagation(); onPinClick(colFirstId); }} oncontextmenu={(e) => showNotePop(e, columnNoteIdsFor(col))}
														onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPinClick(colFirstId); } }}
													>{colPaneNum}</span>
												{/if}
											{/if}
										</span>
										<!-- Per-sheet column profile badge -->
										{#if prof}
											{@const p = prof as unknown as { type?: string; uniqueCount?: number; mean?: number; min?: number; max?: number }}
											<button
												type="button"
												onclick={(e) => { e.stopPropagation(); selectColumn(col); }}
												class="self-start rounded px-1 py-0.5 text-[9px] font-normal lowercase tracking-wide
													{p.type === 'numeric'
														? 'bg-emerald-100 text-emerald-700 border border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-400 dark:border-emerald-900'
														: 'bg-sky-100 text-sky-700 border border-sky-300 dark:bg-sky-950/50 dark:text-sky-400 dark:border-sky-900'}"
												title={p.type === 'numeric'
													? `numeric · mean ${p.mean?.toFixed?.(1) ?? '—'} · min ${p.min ?? '—'} · max ${p.max ?? '—'}`
													: `categorical · ${p.uniqueCount ?? '—'} unique`}
											>
												{#if p.type === 'numeric'}
													123 {p.mean !== undefined ? `μ${p.mean.toFixed(0)}` : ''}
												{:else}
													abc {p.uniqueCount !== undefined ? `${p.uniqueCount}u` : ''}
												{/if}
											</button>
										{/if}
									</div>
								</th>
							{/each}
						</tr>
					</thead>
					<tbody>
						{#if topSpacerPx > 0}
							<tr style="height: {topSpacerPx}px;"><td colspan={columns.length + 1}></td></tr>
						{/if}

						{#each visibleRows as row, i}
							{@const absIdx = windowStart + i}
							<!-- rowOrigIdx: stable original sheet index (__rowIdx__ stamped at
							     sheet activation). Note anchors are keyed by this value, not
							     absIdx, so pins and highlight rings resolve correctly after
							     sort/filter changes the display order. -->
							{@const rowOrigIdx = typeof (row as Record<string, unknown>).__rowIdx__ === 'number'
								? (row as Record<string, unknown>).__rowIdx__ as number
								: absIdx}
							<tr
								data-rowidx={absIdx}
								class="border-b border-gray-100 dark:border-slate-900 hover:bg-gray-50 dark:hover:bg-slate-900/60 transition-colors cursor-pointer group csv-row {rowOrigIdx === selectedRowKey || multi.hasRow(rowOrigIdx) ? 'selected-row' : ''}"
								onclick={() => selectRow(absIdx, row as Record<string, unknown>)}
							>
								<td
									class="px-2 py-1.5 text-center text-gray-400 dark:text-gray-700 border-r border-gray-100 dark:border-slate-900 select-none group-hover:text-gray-500 tabular-nums relative {rowOrigIdx === selectedRowKey || multi.hasRow(rowOrigIdx) ? 'selected-rownum' : ''} {rowFlash !== null && inRowFlash(rowOrigIdx) ? 'cell-highlight' : ''}"
									onclick={(e) => onRowNumClick(e, absIdx, rowOrigIdx, row as Record<string, unknown>)}
									onmousedown={(e) => { if (e.shiftKey) e.preventDefault(); }}
									title="Click to select the row. Shift+click another row number to select every row between. Ctrl+click adds or removes a row."
									oncontextmenu={(e) => openMenu(e, { kind: 'row', ...rowMenuMulti(rowOrigIdx), rowIndex: absIdx, rowNumber: rowOrigIdx + 1, rowData: row as Record<string, unknown>, columns, sheet: sheet?.name, copyOverrides: copyOverridesFor(sheet?.fullValues, rowOrigIdx) })}
								>
									{#if showCellPins && hasRowNotes}
										{@const rowNote = rowNoteAt(notesStore.notes, (sheet?.name ?? ''), rowOrigIdx)}
										{#if rowNote}
											<span
												class="cell-note-pin cell-note-pin--row" style={pinStyle(colorById.get(rowNote.id))}
												role="button"
												tabindex="0"
												title="Row note #{rowNote.num} is on this row"
												aria-label="Open row note {rowNote.num}"
												onclick={(e) => { e.stopPropagation(); onPinClick(rowNote.id); }} oncontextmenu={(e) => showNotePop(e, [rowNote.id])}
												onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPinClick(rowNote.id); } }}
											>{rowNote.num}</span>
										{/if}
									{/if}{rowOrigIdx + 1}
								</td>
								{#each columns as col}
									{@const cellNotes = cellNoteCounts.get(`${col}\0${rowOrigIdx}`) ?? 0}
									{@const isHighlightedCell = highlightKey === `${col}\0${absIdx}`}
									{@const cellFull = fullValueFor(sheet?.fullValues, rowOrigIdx, col)}
									{@const cellExpanded = isExpanded(expandedCell, rowOrigIdx, col)}
									<td
										class="px-3 py-1.5 text-gray-700 dark:text-gray-300 whitespace-nowrap {selectedColumn === col ? 'bg-blue-50 dark:bg-blue-950/20' : ''} {isHighlightedCell ? 'cell-highlight' : ''} {flashedColumn === col ? 'cell-highlight' : ''} {multi.has(col, rowOrigIdx) ? 'multi-sel' : ''} {rangeFlash !== null && inRangeFlash(col, rowOrigIdx) ? 'cell-highlight' : ''} {rowFlash !== null && inRowFlash(rowOrigIdx) ? 'cell-highlight' : ''} relative"
										onclick={(e) => { e.stopPropagation(); expandedCell = afterClick(expandedCell, rowOrigIdx, col); onCellClick(e, col, absIdx, rowOrigIdx, row as Record<string, unknown>); }}
										onmousedown={(e) => { if (e.shiftKey) e.preventDefault(); }}
										ondblclick={(e) => onCellDblClick(e, rowOrigIdx, col)}
										title={cellFull ? (cellExpanded ? 'Double-click to show the date only' : 'Double-click to show the full date and time') : undefined}
										oncontextmenu={(e) => openMenu(e, cellMenuTarget(col, absIdx, rowOrigIdx, row as Record<string, unknown>, { sheet: sheet?.name, copyOverrides: copyOverridesFor(sheet?.fullValues, rowOrigIdx) }))}
									>
										{cellText((row as Record<string, unknown>)[col], cellFull, cellExpanded)}
										{#if showCellPins && cellNotes > 0}
											{@const planned = planCellPins(cellPinLists.get(`${col}\0${rowOrigIdx}`) ?? [])}
{#each planned as pp (pp.left)}
<span class="cell-note-pin {pp.kind === 'more' ? 'cell-note-pin--more' : ''}" style="left: {pp.left}px; {pp.kind === 'more' ? '' : (pp.isReply ? replyPinStyle(pinStyle(colorById.get(pp.id))) : pinStyle(colorById.get(pp.id)))}" role="button" tabindex="0" title="{cellNotes} note{cellNotes === 1 ? '' : 's'} on {col} · row {rowOrigIdx + 1} — {pp.title}" aria-label="Open {pp.kind === 'more' ? 'more notes' : (pp.isReply ? 'reply' : 'note '+pp.label)} on {col} row {rowOrigIdx + 1}" onclick={(e) => { e.stopPropagation(); openPin(e, pp); }} oncontextmenu={(e) => showNotePop(e, pp.all ? pp.all.map((x) => x.id) : [pp.id])} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPin(e, pp); } }}>{pp.label}</span>
{/each}
										{/if}
										{#if showCellPins && cellNotes === 0 && rangeNotes.length > 0}
											{@const rn = rangeNoteAt(notesStore.notes, (sheet?.name ?? ''), col, rowOrigIdx)}
										{#if rn}
											<span
												class="cell-note-pin" style={pinStyle(colorById.get(rn.id))}
												role="button"
												tabindex="0"
												title="Multi-cell note #{rn.num} covers this cell"
												aria-label="Open multi-cell note {rn.num}"
												onclick={(e) => { e.stopPropagation(); onPinClick(rn.id); }} oncontextmenu={(e) => showNotePop(e, [rn.id])}
												onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPinClick(rn.id); } }}
											>{rn.num}</span>
										{/if}
										{/if}
									</td>
								{/each}
							</tr>

						{/each}

						{#if bottomSpacerPx > 0}
							<tr style="height: {bottomSpacerPx}px;"><td colspan={columns.length + 1}></td></tr>
						{/if}

						{#if totalBuffered === 0}
							<tr>
								<td colspan={columns.length + 1} class="px-4 py-8 text-center text-gray-400 dark:text-gray-600 text-xs">
									This sheet has no rows.
								</td>
							</tr>
						{/if}
					</tbody>
				</table>
			{/if}
		</div>
	{/if}
			{#if multi.active}
				<div class="flex-shrink-0 flex items-center justify-center gap-3 px-4 py-1.5 bg-blue-50 dark:bg-blue-950/40 border-t border-blue-200 dark:border-blue-900/60 text-xs text-blue-800 dark:text-blue-300" role="status">
					<span>{#if multi.rowMode}<strong class="tabular-nums">{multi.rowCount.toLocaleString()}</strong> {multi.rowCount === 1 ? 'row' : 'rows'} selected{:else}<strong class="tabular-nums">{multi.count.toLocaleString()}</strong> cells selected{/if}</span>
					<button type="button" onclick={() => copyMulti()} class="px-2 py-0.5 rounded border border-blue-400 dark:border-blue-700 bg-white dark:bg-slate-900 hover:bg-blue-100 dark:hover:bg-slate-800">Copy</button>
					<button type="button" onclick={() => multi.clear()} class="px-2 py-0.5 rounded border border-blue-400 dark:border-blue-700 bg-white dark:bg-slate-900 hover:bg-blue-100 dark:hover:bg-slate-800">Clear (Esc)</button>
				</div>
			{/if}
</div>

{#if menu}
	<CellContextMenu x={menu.x} y={menu.y} target={menu.target} onClose={closeMenu} />
{/if}

<style>
	:global(.csv-row td) {

		height: 28px;
		max-height: 28px;
		overflow: hidden;
	}

	/* ── Cell-note pin (mirrors the contract view's `note-pin` for parity) ──
	 *
	 * On a tabular cell, the pin is a 14px amber disc in the cell's top-right
	 * corner with the note's number (or count, if 2+ notes on one cell). On a
	 * column header (column-level notes), it's an inline disc next to the
	 * column name — same color and shape, just a different position.
	 *
	 * The pin is ONLY rendered when workspace.notesMode is on (the same toggle
	 * the contract view's pin overlay respects). Toggling notesMode off makes
	 * the dots disappear immediately — the user keeps the data, the visual
	 * clutter goes away.
	 */
	.cell-note-pin {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 14px;
		height: 14px;
		padding: 0 3px;
		border-radius: 9999px;
		background: var(--pin-bg, #fbbf24); /* default amber-400; per-note colour via --pin-bg */
		color: var(--pin-fg, #111827);
		font-size: 9px;
		font-weight: 700;
		line-height: 1;
		box-shadow: 0 0 0 1.5px rgba(15, 23, 42, 0.85); /* halo so it pops on light/dark cells */
		z-index: 2;
		cursor: pointer;
		font-variant-numeric: tabular-nums;
	}

	/* When the pin sits inside a <td> it is positioned absolutely in the
	   top-right corner. The <td> has `position: relative` for this. */
	td.relative .cell-note-pin {
		position: absolute;
		top: 2px;
		left: 2px;
	}
	/* Row-number pin: centred on the border between the row number and the first cell, so it hides none of the number. */
	/* Lift a row-number cell that holds a row-note pin above its neighbour so the
	   pin straddling the border is not painted over by the first data cell. overflow: visible overrides the
	   .csv-row td clip, which would otherwise cut the pin at the cell edge. */
	td.relative:has(.cell-note-pin--row) {
		z-index: 3;
		overflow: visible;
	}

	td.relative .cell-note-pin.cell-note-pin--row {
		top: auto;
		left: auto;
		bottom: 2px;
		right: 0;
		transform: translateX(50%);
	}


	.cell-note-pin--more {
		background: #f59e0b;
		font-size: 8.5px;
	}

	/* When the pin sits inline in a column header (next to the column name),
	   it's a 16px disc — slightly larger than the cell version since the
	   header is a more visual element. */
	.cell-note-pin--column {
		min-width: 16px;
		height: 16px;
		font-size: 10px;
		padding: 0 4px;
	}

	/* ── Scroll-to-cell highlight ring ─────────────────────────────────────
	 *
	 * When the user clicks a note bubble in NotesPane, the table scrolls to
	 * the matching cell and applies this 1.4s amber ring so the eye lands
	 * on it. Animation keyframes: fade in (40ms), hold, fade out (300ms).
	 */
	.cell-highlight {
		box-shadow: inset 0 0 0 2px #fbbf24; /* amber-400, matches the pin */
		animation: cell-highlight-fade 1.4s ease-out;
	}
	@keyframes cell-highlight-fade {
		0%   { box-shadow: inset 0 0 0 2px rgba(251, 191, 36, 0); background-color: rgba(251, 191, 36, 0.18); }
		15%  { box-shadow: inset 0 0 0 2px rgba(251, 191, 36, 1); background-color: rgba(251, 191, 36, 0.18); }
		100% { box-shadow: inset 0 0 0 2px rgba(251, 191, 36, 0); background-color: rgba(251, 191, 36, 0); }
	}

	.csv-scroll-container::-webkit-scrollbar {
		width: 16px;
		height: 16px;
	}
	.csv-scroll-container::-webkit-scrollbar-track {
		background: #111827;
	}
	.csv-scroll-container::-webkit-scrollbar-thumb {
		background: #4b5563;
		border-radius: 8px;
		border: 3px solid #111827;
	}
	.csv-scroll-container::-webkit-scrollbar-thumb:hover {
		background: #6b7280;
	}
	.csv-scroll-container::-webkit-scrollbar-corner {
		background: #111827;
	}

	/* Light-mode scrollbar override */
	:global(html:not(.dark)) .csv-scroll-container::-webkit-scrollbar-track {
		background: #f9fafb;
	}
	:global(html:not(.dark)) .csv-scroll-container::-webkit-scrollbar-thumb {
		background: #cbd5e1;
		border-color: #f9fafb;
	}
	:global(html:not(.dark)) .csv-scroll-container::-webkit-scrollbar-thumb:hover {
		background: #94a3b8;
	}
	:global(html:not(.dark)) .csv-scroll-container::-webkit-scrollbar-corner {
		background: #f9fafb;
	}
</style>
