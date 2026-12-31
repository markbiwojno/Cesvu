<script lang="ts">
	/**
	 * RowDetailsPane — the selected CSV/Excel row as a vertical list (column → value) in the chat
	 * panel, so a wide row can be read and copied without scrolling the table sideways.
	 *
	 * Shows for a `row` selection, or a `cell` selection (the viewers put the row in its data).
	 * Cells that carry a note are yellow (always, regardless of Notes mode); hovering or focusing
	 * the entry shows the note text, and the marker opens the note in the notes pane.
	 */
	import { tick, type Snippet } from 'svelte';
	import { workspace } from '$lib/stores/workspace.svelte.js';
	import { notesStore } from '$lib/stores/notesStore.svelte.js';
	import { pinStyle, pinToneOf } from '$lib/stores/note-colors.js';
	import { runsFromIndices } from '$lib/stores/note-range.js';
	import { fullValueFor } from '$lib/components/viewer/date-expand.js';
	import { fileRowNumber } from './row-number.js';
	import { copyText } from '$lib/components/viewer/cellMenuActions.js';
	import {
		rowEntries,
		rowToText,
		truncate,
		filterEntries,
		selectionCopyText,
		notesForRow,
	rowNotesFor,
		SEARCH_THRESHOLD,
		type RowEntry
	} from './row-details.js';

	// The Context chip is rendered in this pane's header row (left) with the controls on the right,
	// so the pane costs no vertical space beyond the Context row it replaces.
	let { chip }: { chip?: Snippet } = $props();

	type RowSel = {
		rowData?: Record<string, unknown>;
		rowIndex?: number;
		rowOrigIdx?: number | null;
		column?: string;
		sheet?: string;
	};

	const sel = $derived(workspace.selection);
	const data = $derived<RowSel | null>(
		sel && (sel.type === 'row' || sel.type === 'cell') ? (sel.data as RowSel) : null
	);
	const rowData = $derived(data?.rowData ?? null);
	const clickedColumn = $derived(sel?.type === 'cell' ? (data?.column ?? null) : null);

	const isExcel = $derived(workspace.file?.type === 'excel');
	const sheet = $derived(isExcel ? workspace.currentSheet : null);
	const columns = $derived<string[]>(
		isExcel
			? (sheet?.headers ?? [])
			: ((workspace.file?.parsedData as { columns?: string[] } | undefined)?.columns ?? [])
	);

	const origIdx = $derived(
		typeof rowData?.__rowIdx__ === 'number'
			? rowData.__rowIdx__
			: typeof data?.rowOrigIdx === 'number'
				? data.rowOrigIdx
				: null
	);
	const rowNumber = $derived(rowData ? fileRowNumber(rowData, data?.rowIndex ?? 0) : null);

	const fullForRow = $derived.by<Record<string, string> | null>(() => {
		if (!isExcel || origIdx === null || !sheet) return null;
		const out: Record<string, string> = {};
		for (const c of columns) {
			const f = fullValueFor(sheet.fullValues, origIdx, c);
			if (f !== undefined) out[c] = f;
		}
		return out;
	});

	const entries = $derived<RowEntry[]>(rowEntries(rowData, columns, fullForRow));

	// Notes on this row's cells, keyed by column. Always shown (not tied to Notes mode).
	const notesByColumn = $derived(
		notesForRow(notesStore.notes, origIdx, isExcel ? sheet?.name : undefined)
	);

	// Whole-row notes (made from the row number) on this row.
	const rowNotes = $derived(rowNotesFor(notesStore.notes, origIdx, isExcel ? sheet?.name : undefined));
	// Number of cells in this row that carry a note.
	const noteCellCount = $derived(notesByColumn.size);

	// Held in the store so it survives switching to Notes and back (which unmounts this pane).
	const collapsed = $derived(workspace.rowDetailsCollapsed);
	let query = $state('');
	let hideEmpty = $state(false);
	let expanded = $state<Set<string>>(new Set());
	let copiedKey = $state<string | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);

	// ── Height: draggable, remembered. Default ≈ 30% of the window so the chat stays visible. ──
	const HEIGHT_KEY = 'cesvu_row_details_height';
	const MIN_H = 80;
	function maxH() {
		return typeof window === 'undefined' ? 600 : Math.round(window.innerHeight * 0.7);
	}
	function defaultH() {
		return typeof window === 'undefined' ? 240 : Math.round(window.innerHeight * 0.3);
	}
	function loadH(): number | null {
		try {
			const v = Number(localStorage.getItem(HEIGHT_KEY));
			return Number.isFinite(v) && v >= MIN_H ? v : null;
		} catch {
			return null;
		}
	}
	let listH = $state<number | null>(loadH());
	const effH = $derived(Math.max(MIN_H, Math.min(listH ?? defaultH(), maxH())));
	let dragging = $state(false);
	function startDrag(e: PointerEvent) {
		e.preventDefault();
		const startY = e.clientY;
		const startH = effH;
		dragging = true;
		const move = (ev: PointerEvent) => {
			// The pane sits under the chat, so dragging its top edge UP makes it taller.
			listH = Math.max(MIN_H, Math.min(startH + (startY - ev.clientY), maxH()));
		};
		const up = () => {
			dragging = false;
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			try {
				if (listH !== null) localStorage.setItem(HEIGHT_KEY, String(Math.round(listH)));
			} catch {
				/* storage unavailable — height just isn't remembered */
			}
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
	}
	function resetH() {
		listH = null;
		try {
			localStorage.removeItem(HEIGHT_KEY);
		} catch {
			/* ignore */
		}
	}

	// Sending a chat message folds the pane away so the answer is visible.
	let lastMsgCount = workspace.messages.length;
	$effect(() => {
		const n = workspace.messages.length;
		if (n > lastMsgCount) workspace.setRowDetailsCollapsed(true);
		lastMsgCount = n;
	});

	// ▲ / ▼ (and the arrow keys): step the selected row. The table viewer does the move.
	function step(delta: number) {
		workspace.requestRowStep(delta);
	}
	function onPaneKey(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			step(e.key === 'ArrowUp' ? -1 : 1);
		}
	}

	/**
	 * Clicking a value copies it and selects that cell in the table, so the highlight and Ctrl/Cmd+C
	 * then act on the same cell. Skipped while the user is dragging to select part of the text.
	 */
	function copyValue(value: string, key: string) {
		if (window.getSelection()?.toString()) return;
		void copy(value, key);
		if (!data || !rowData) return;
		const rowNo = origIdx ?? data.rowIndex ?? 0;
		workspace.setSelection({
			type: 'cell',
			label: `${key} · Row ${rowNo + 1}`,
			data: { ...data, column: key, value: rowData[key], rowData }
		});
	}

	/**
	 * Ctrl/Cmd+C with a cell selected copies that cell's full value; with a row selected, the whole row
	 * (tab-separated). Leaves the browser alone when text is highlighted or an input has focus.
	 */
	function onWindowKeydown(e: KeyboardEvent) {
		if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'c') return;
		if (e.defaultPrevented || !rowData) return;
		if (window.getSelection()?.toString()) return;
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
		if (document.querySelector('[role="dialog"]')) return;
		const text = selectionCopyText(entries, clickedColumn);
		if (text === null) return;
		e.preventDefault();
		void copyText(text, clickedColumn === null ? 'Copied row' : 'Copied');
	}

	const shown = $derived(filterEntries(entries, query, hideEmpty));
	const showSearch = $derived(entries.length > SEARCH_THRESHOLD);

	// A different row starts with every value collapsed and no filter.
	let lastKey = '';
	$effect(() => {
		const key = `${workspace.file?.name ?? ''}|${workspace.file?.size ?? ''}|${sheet?.name ?? ''}|${origIdx ?? data?.rowIndex ?? ''}`;
		if (key !== lastKey) {
			lastKey = key;
			expanded = new Set();
			query = '';
		}
	});

	// Cell click: bring that column into view in the list.
	$effect(() => {
		const col = clickedColumn;
		const el = listEl;
		if (!col || !el || collapsed) return;
		void tick().then(() => {
			const target = Array.from(el.querySelectorAll<HTMLElement>('[data-col]')).find(
				(n) => n.dataset.col === col
			);
			target?.scrollIntoView({ block: 'nearest' });
		});
	});

	function toggle(col: string) {
		const next = new Set(expanded);
		if (next.has(col)) next.delete(col);
		else next.add(col);
		expanded = next;
	}

	async function copy(text: string, key: string) {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			const ta = document.createElement('textarea');
			ta.value = text;
			ta.style.position = 'fixed';
			ta.style.opacity = '0';
			document.body.appendChild(ta);
			ta.select();
			try {
				document.execCommand('copy');
			} finally {
				ta.remove();
			}
		}
		copiedKey = key;
		setTimeout(() => {
			if (copiedKey === key) copiedKey = null;
		}, 1200);
	}

	/** Header squares: flash the row / noted cells in the grid and scroll the row into view. */
	function flashRowNote() {
		if (origIdx === null) return;
		const sheetName = isExcel ? (sheet?.name ?? '') : '';
		workspace.requestFlashNote({ kind: 'row', sheet: sheetName, runs: runsFromIndices([origIdx]) });
		const col = columns[0];
		if (col) workspace.requestScrollToCell(sheetName, col, origIdx);
	}
	function flashCellNotes() {
		if (origIdx === null || notesByColumn.size === 0) return;
		const sheetName = isExcel ? (sheet?.name ?? '') : '';
		const runs = runsFromIndices([origIdx]);
		const cols = [...notesByColumn.keys()].map((column) => ({ column, runs }));
		workspace.requestFlashNote({ kind: 'range', sheet: sheetName, cols });
		const first = cols[0]?.column;
		if (first) workspace.requestScrollToCell(sheetName, first, origIdx);
		if (first) listEl?.querySelector('[data-col="' + first.replace(/(["\\])/g, '\\$1') + '"]')?.scrollIntoView({ block: 'nearest' });
	}

	function openNote(id: string) {
		if (workspace.openPane?.kind !== 'notes') workspace.openNotesPane();
		workspace.requestFocusNote(id);
	}

	// ── Note popover (fixed-position so the scrolling list can't clip it) ──
	const POP_W = 260;
	let pop = $state<{ col: string; x: number; y: number; above: boolean } | null>(null);
	function showPop(e: Event, col: string) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const x = Math.max(8, Math.min(r.left, window.innerWidth - POP_W - 8));
		// Prefer above the entry; drop below when there's no room.
		const above = r.top > 140;
		pop = { col, x, y: above ? r.top - 6 : r.bottom + 6, above };
	}
	function hidePop() {
		pop = null;
	}
	const popNotes = $derived(pop ? (notesByColumn.get(pop.col) ?? []) : []);
</script>


<svelte:window onkeydown={onWindowKeydown} />

{#if rowData}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<section
		class="@container relative flex-shrink-0 border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-900/60"
		data-testid="row-details-pane"
		aria-label="Row details"
		onkeydown={onPaneKey}
	>
		{#if !collapsed}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				onpointerdown={startDrag}
				ondblclick={resetH}
				class="absolute -top-1 left-0 right-0 h-2 cursor-row-resize z-10 group/grip"
				title="Drag to resize · double-click to reset"
			>
				<div class="mx-auto mt-0.5 h-1 w-10 rounded-full transition-colors {dragging ? 'bg-blue-500' : 'bg-gray-300 dark:bg-slate-700 group-hover/grip:bg-blue-400'}"></div>
			</div>
		{/if}
		<div class="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
			{#if chip}
				<span class="@max-sm:hidden text-[10px] text-gray-500 uppercase tracking-wide">Context:</span>
				<div class="min-w-0 max-w-full">{@render chip()}</div>
			{/if}
			<div class="ml-auto flex items-center gap-1.5">
				{#if rowNotes.length > 0}
					<button type="button" onclick={flashRowNote} class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-amber-500 bg-amber-300 hover:bg-amber-400 dark:border-amber-500 dark:bg-amber-500 dark:hover:bg-amber-400 transition-colors" title={rowNotes.length > 1 ? `Row notes (${rowNotes.length})` : 'Row note'} aria-label={rowNotes.length > 1 ? `Row notes (${rowNotes.length})` : 'Row note'}></button>
				{/if}
				{#if noteCellCount > 0}
					<button type="button" onclick={flashCellNotes} class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-amber-500 bg-amber-300 hover:bg-amber-400 dark:border-amber-500 dark:bg-amber-500 dark:hover:bg-amber-400 transition-colors" title={`Cell notes (${noteCellCount})`} aria-label={`Cell notes (${noteCellCount})`}>
						<span class="block h-[17px] w-[17px]" aria-hidden="true" style="border-right: 1px solid rgba(69,26,3,0.28); border-bottom: 1px solid rgba(69,26,3,0.28); background-image: linear-gradient(to right, rgba(69,26,3,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(69,26,3,0.28) 1px, transparent 1px); background-size: 4px 4px;"></span>
					</button>
				{/if}
				<button
					type="button"
					onclick={() => workspace.setRowDetailsCollapsed(!collapsed)}
					class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold border border-gray-300 dark:border-slate-700 text-gray-600 dark:text-gray-300 hover:border-gray-400 hover:text-gray-900 dark:hover:border-slate-500 dark:hover:text-white transition-colors"
					aria-expanded={!collapsed}
					aria-label={collapsed ? 'Expand row details' : 'Collapse row details'}
					title={`${collapsed ? 'Show' : 'Hide'} row details · Row ${rowNumber}${isExcel && sheet?.name ? ` · ${sheet.name}` : ''}`}
				>
					<span class="text-[11px]">{collapsed ? '▸' : '▾'}</span>
					Details
				</button>
				<span class="hidden @md:inline text-[10px] text-gray-400 dark:text-gray-600">{entries.length} cols</span>
				<div class="flex items-center gap-1">
					<button type="button" onclick={() => step(-1)} class="flex h-6 w-6 items-center justify-center rounded-md text-[11px] border border-gray-300 dark:border-slate-700 text-gray-600 dark:text-gray-300 hover:border-gray-400 hover:text-gray-900 dark:hover:border-slate-500 dark:hover:text-white transition-colors" aria-label="Previous row" title="Previous row (↑)">▲</button>
					<button type="button" onclick={() => step(1)} class="flex h-6 w-6 items-center justify-center rounded-md text-[11px] border border-gray-300 dark:border-slate-700 text-gray-600 dark:text-gray-300 hover:border-gray-400 hover:text-gray-900 dark:hover:border-slate-500 dark:hover:text-white transition-colors" aria-label="Next row" title="Next row (↓)">▼</button>
				</div>
				<button
					type="button"
					onclick={() => copy(rowToText(entries), '__row__')}
					class="@max-md:hidden text-[11px] px-2 py-0.5 rounded-md border border-gray-300 dark:border-slate-700 text-gray-600 dark:text-gray-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-300 transition-colors"
					title="Copy every column and value (tab-separated)"
				>
					{copiedKey === '__row__' ? 'Copied ✓' : 'Copy row'}
				</button>
			</div>
		</div>

		{#if !collapsed}
			{#if showSearch}
				<div class="flex items-center gap-2 px-3 pb-1.5">
					<input
						type="search"
						bind:value={query}
						placeholder="Find a column or value…"
						aria-label="Find a column or value"
						class="flex-1 min-w-0 text-xs px-2 py-1 rounded-md border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-gray-700 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:border-blue-500"
					/>
					<label class="flex items-center gap-1 text-[10px] text-gray-500 dark:text-gray-400 whitespace-nowrap">
						<input type="checkbox" bind:checked={hideEmpty} /> Hide empty
					</label>
				</div>
			{/if}


			<div bind:this={listEl} class="overflow-y-auto px-3 pb-2 space-y-1" style="height: {effH}px;">
				{#each shown as e (e.column)}
					{@const notes = notesByColumn.get(e.column) ?? []}
					{@const hasNote = notes.length > 0}
					{@const isOpen = expanded.has(e.column)}
					{@const pv = truncate(e.value)}
					{@const sel1 = clickedColumn === e.column}
					<div
						data-col={e.column}
						role={hasNote ? 'group' : undefined}
						aria-label={hasNote ? `${e.column} has ${notes.length} note${notes.length === 1 ? '' : 's'}` : undefined}
						onmouseenter={hasNote ? (ev) => showPop(ev, e.column) : undefined}
						onmouseleave={hasNote ? hidePop : undefined}
						class="flex items-stretch gap-1 text-xs"
					>
						<!-- Name tile -->
						<div
							class="w-[34%] min-w-[6rem] max-w-[11rem] flex-shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-medium leading-snug break-words select-text transition-colors
								bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-gray-400 {hasNote ? 'shadow-[inset_0_0_0_3px_#facc15] dark:shadow-[inset_0_0_0_3px_#facc15]' : ''}
								{sel1 ? 'ring-1 ring-inset ring-blue-500' : ''}"
							title={e.column}
						>
							{e.column}
						</div>
						<!-- Value tile -->
						<div
							class="flex-1 min-w-0 rounded-lg px-2.5 py-1.5 text-[13px] leading-snug transition-colors
								bg-gray-50 dark:bg-slate-900 text-gray-800 dark:text-gray-100 {hasNote ? 'shadow-[inset_0_0_0_3px_#facc15] dark:shadow-[inset_0_0_0_3px_#facc15]' : ''}
								{sel1 ? 'ring-1 ring-inset ring-blue-500' : ''}"
						>
								{#if e.empty}
									<span class="text-gray-300 dark:text-slate-600" aria-label="empty">—</span>
								{:else}
									<button
										type="button"
										onclick={() => copyValue(e.value, e.column)}
										class="block w-full text-left rounded px-1 -mx-1 cursor-copy hover:bg-black/5 dark:hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors"
										title="Click to copy the full value"
										aria-label="Copy {e.column} value"
									>
										{#if copiedKey === e.column}
											<span class="text-green-600 dark:text-green-400 font-medium">Copied ✓</span>
										{:else if isOpen}
											<span class="block whitespace-pre-wrap break-words max-h-52 overflow-y-auto select-text">{e.value}</span>
										{:else}
											<span class="break-words">{pv.text}{pv.cut ? '…' : ''}</span>
										{/if}
									</button>
								{/if}
								{#if pv.cut}
									<button
										type="button"
										onclick={() => toggle(e.column)}
										class="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
									>{isOpen ? 'Show less' : 'Show full value'}</button>
								{/if}
						</div>
							{#if hasNote}
								<div class="flex items-start flex-shrink-0">
									<button
										type="button"
										onclick={() => openNote(notes[0].id)}
										onfocus={(ev) => showPop(ev, e.column)}
										onblur={hidePop}
										class="inline-flex items-center justify-center tabular-nums cursor-pointer focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
										style="min-width: 14px; height: 14px; padding: 0 3px; border-radius: 9999px; background: var(--pin-bg, #fbbf24); color: var(--pin-fg, #111827); font-size: 9px; font-weight: 700; line-height: 1; box-shadow: 0 0 0 1.5px rgba(15, 23, 42, 0.85);{notes.every((x) => pinToneOf(x) === pinToneOf(notes[0])) ? pinStyle(pinToneOf(notes[0])) : ''}"
										aria-label="Open note{notes.length === 1 ? '' : 's'} on {e.column}"
										title="Open in notes"
									>{notes.length > 1 ? notes.length : notes[0].number}</button>
								</div>
							{/if}
					</div>
				{:else}
					<p class="text-xs text-gray-400 dark:text-gray-600 py-1">No matching columns.</p>
				{/each}
			</div>
		{/if}
	</section>

	{#if pop && popNotes.length > 0}
		<div
			role="tooltip"
			class="fixed z-50 rounded-lg border border-yellow-300 dark:border-yellow-700 bg-yellow-50 dark:bg-slate-900 shadow-lg p-2 text-xs text-gray-800 dark:text-gray-100 pointer-events-none"
			style="left: {pop.x}px; top: {pop.y}px; width: {POP_W}px; transform: translateY({pop.above ? '-100%' : '0'});"
		>
			<div class="text-[10px] uppercase tracking-wide text-yellow-700 dark:text-yellow-400 mb-1">
				Note{popNotes.length === 1 ? '' : 's'} · {pop.col}
			</div>
			<div class="space-y-1.5 max-h-40 overflow-hidden">
				{#each popNotes as n (n.id)}
					<div class="whitespace-pre-wrap break-words">
						{#if popNotes.length > 1}<span class="font-semibold">#{n.number}</span> {/if}{n.body}
					</div>
				{/each}
			</div>
		</div>
	{/if}
{/if}

