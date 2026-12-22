<script lang="ts">
	/**
	 * CellContextMenu.svelte — right-click context menu for the spreadsheet grids
	 * (DocumentPane CSV table + SpreadsheetViewer .xlsx table).
	 *
	 * Items are organized in groups separated by dividers:
	 *   Group 1 — Copy:    Copy · Copy row (TSV); column header: [Copy filtered column · ]Copy column · Copy column name;
	 *                      row header: Copy row · Copy row number
	 *   Group 2 — Filter:  Filter by this value · Exclude this value ·
	 *                      Show duplicates of this value (cell-level, no LLM)
	 *   Group 3 — AI:      Add to AI context · Analyze this column


	 *
	 * Context-aware: items that don't apply to the right-clicked target
	 * (cell / column header / row header) are DISABLED, not hidden.
	 *
	 * Behavior: positioned at the cursor, flips when near a viewport edge.
	 * Dismisses on outside click, Escape, or selecting any action. Copy actions
	 * raise a toast via the shared cellMenuActions helpers.
	 */
	import type { MenuTarget } from './cellMenuActions.js';
	import {
		copyPrimary,
		copyRow,
		filterByValue,
		excludeValue,
		showDuplicates,
		addCellNote,
		addRangeNote,
		addRowNote,
		rowAnchorOf,
		analyzeColumn
	} from './cellMenuActions.js';
	import { rowAnchorCount } from '$lib/stores/note-range.js';
	import { notesStore } from '$lib/stores/notesStore.svelte.js';


	interface Props {
		/** Cursor position (viewport coords, clientX/clientY). */
		x: number;
		y: number;
		/** What was right-clicked. */
		target: MenuTarget;
		/** Called to dismiss the menu (parent sets its state to null). */
		onClose: () => void;
	}
	let { x, y, target, onClose }: Props = $props();

	// ── Per-item enablement (context awareness) ───────────────────────────────
	// Cell: everything. Column header: copy name, add-to-context, analyze.
	// Row header: copy row, add-to-context.
	const isCell = $derived(target.kind === 'cell');
	const isColumn = $derived(target.kind === 'column');
	const isRow = $derived(target.kind === 'row');

	type Item = {
		label: string;
		enabled: boolean;
		run: () => void;
	};
	// Multi-cell selection: a reduced menu (no row / filter / analyze actions). Notes already on the
	// selected cells are REPLACED by the one new note, so the label says so when there are any.
	const multi = $derived(target.multi ?? null);
	/** "12 rows" for a whole-row selection, "30 cells" otherwise. */
	function multiTarget(m: NonNullable<MenuTarget['multi']>): string {
		return m.rows ? `${rowAnchorCount(m.rows).toLocaleString()} rows` : `${m.count.toLocaleString()} cells`;
	}
	// Row header: one note on the row. Cell notes on it stay.
	const rowAnchor = $derived(rowAnchorOf(target));
	const rowHasNote = $derived(!!rowAnchor && notesStore.rowNotesTouching(rowAnchor).length > 0);
	const multiGroups = $derived<Item[][]>(
		multi
			? [
					[
						{ label: `Copy ${multi.count.toLocaleString()} cells`, enabled: true, run: () => multi.copy() },
						...(multi.singleColumn && multi.copyPlain
							? [{ label: `Copy ${multi.count.toLocaleString()} cells unformatted`, enabled: true, run: () => multi.copyPlain?.() }]
							: [])
					],
					[
						{
							label:
								(multi.rows ? notesStore.rowNotesTouching(multi.rows) : notesStore.notesTouchingRange(multi.range)).length > 0
									? `Replace note on ${multiTarget(multi)}`
									: `Add note to ${multiTarget(multi)}`,
							enabled: true,
							run: () => (multi.rows ? addRowNote(multi.rows) : addRangeNote(multi.range))
						}
					],
					[{ label: 'Clear selection', enabled: true, run: () => multi.clear() }]
				]
			: []
	);
	const singleGroups = $derived<Item[][]>([
		// Group 1 — Copy
		// Row header: "Copy row" first, then "Copy row number".
		isRow
			? [
					{ label: 'Copy row', enabled: true, run: () => copyRow(target) },
					{ label: 'Copy row number', enabled: target.rowNumber !== undefined, run: () => copyPrimary(target) }
				]
			: isColumn
				? [
						...(target.columnCopy?.filterActive
							? [{ label: 'Copy filtered column', enabled: !!target.columnCopy.copyFiltered, run: () => target.columnCopy?.copyFiltered?.() }]
							: []),
						{ label: 'Copy column', enabled: !!target.columnCopy?.copyAll, run: () => target.columnCopy?.copyAll?.() },
						{ label: 'Copy column name', enabled: true, run: () => copyPrimary(target) }
					]
				: [
						{ label: 'Copy cell', enabled: true, run: () => copyPrimary(target) },
						{ label: 'Copy row', enabled: isCell, run: () => copyRow(target) }
					],
		// Group 2 — Filter. "Show duplicates of this value" is cell-level: it's the
		// same column == value operation as "Filter by this value" with a duplicates
		// banner, so it lives here and is enabled only for cells.
		[
			{ label: 'Filter by this value', enabled: isCell, run: () => filterByValue(target) },
			{ label: 'Exclude this value', enabled: isCell, run: () => excludeValue(target) },
		{ label: 'Show duplicates of this value', enabled: isCell, run: () => showDuplicates(target) }
		],
		// Group 3 — Notes. Pin a free-text note to the right-clicked cell or
		// column. The same NotesPane bubble list as the contract view; the
		// only difference is the anchor (cell coordinate vs char offset).
		isRow
			? [
					{
						label: rowHasNote ? 'Replace note on row' : 'Add note to row',
						enabled: !!rowAnchor,
						run: () => rowAnchor && addRowNote(rowAnchor)
					}
				]
			: [{ label: 'Add note', enabled: isCell || isColumn, run: () => addCellNote(target) }],
		// Group 4 — Analyze. Opens the AnalyzerPopover (lazy DashboardPane
		// in popover form) scoped to the right-clicked column. For cells,
		// the analyzer still opens against that cell's column. The popover
		// doesn't exist until the user clicks this — the worker only
		// spawns when the popover opens.
		[
			{ label: 'Analyze this column', enabled: isCell || isColumn, run: () => analyzeColumn(target) }
		]
	]);
	const groups = $derived<Item[][]>(multi ? multiGroups : singleGroups);



	function pick(item: Item) {
		if (!item.enabled) return;
		item.run();
		onClose();
	}

	// ── Positioning — flip near viewport edges ────────────────────────────────
	let menuEl = $state<HTMLDivElement | null>(null);
	let pos = $state<{ left: number; top: number }>({ left: x, top: y });

	$effect(() => {
		// Re-measure once mounted; flip left/up if we'd overflow the viewport.
		const el = menuEl;
		if (!el) return;
		const rect = el.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const margin = 4;
		let left = x;
		let top = y;
		if (left + rect.width > vw - margin) left = Math.max(margin, x - rect.width);
		if (top + rect.height > vh - margin) top = Math.max(margin, y - rect.height);
		pos = { left, top };
	});

	// ── Dismiss handlers ──────────────────────────────────────────────────────
	// pointerdown anywhere outside closes; capture phase so it fires before the
	// browser handles the click on whatever was under the cursor.
	function onWindowPointerDown(e: PointerEvent) {
		if (menuEl && !menuEl.contains(e.target as Node)) onClose();
	}
	function onWindowKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') onClose();
	}
</script>

<svelte:window
	onpointerdown={onWindowPointerDown}
	onkeydown={onWindowKeyDown}
	onresize={onClose}
/>

<!-- Menu — fixed at the (possibly flipped) cursor position. -->
<div
	bind:this={menuEl}
	class="fixed z-50 min-w-[11rem] py-1 rounded-lg border border-slate-700 bg-slate-900 shadow-2xl text-xs select-none"
	style="left: {pos.left}px; top: {pos.top}px;"
	role="menu"
	tabindex="-1"
	aria-label="Cell actions"
	oncontextmenu={(e) => e.preventDefault()}
>
	{#each groups as group, gi}
		{#if gi > 0}
			<div class="my-1 border-t border-slate-800" role="separator"></div>
		{/if}
		{#each group as item}
			<button
				type="button"
				role="menuitem"
				disabled={!item.enabled}
				onclick={() => pick(item)}
				class="block w-full text-left px-3 py-1.5 transition-colors
					{item.enabled
						? 'text-gray-200 hover:bg-blue-900/50 hover:text-white cursor-pointer'
						: 'text-gray-600 cursor-not-allowed'}"
			>
				{item.label}
			</button>
		{/each}
	{/each}
</div>
