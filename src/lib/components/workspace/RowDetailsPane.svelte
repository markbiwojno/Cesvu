<script lang="ts">
	/**
	 * RowDetailsPane — the selected CSV/Excel row as a vertical list (column → value) in the chat
	 * panel, so a wide row can be read and copied without scrolling the table sideways.
	 *
	 * Shows for a `row` selection, or a `cell` selection (the viewers put the row in its data).
	 * Cells that carry a note are yellow (always, regardless of Notes mode); hovering or focusing
	 * the entry shows the note text, and the marker opens the note in the notes pane.
	 */
	import { tick } from 'svelte';
	import { workspace } from '$lib/stores/workspace.svelte.js';
	import { notesStore } from '$lib/stores/notesStore.svelte.js';
	import { fullValueFor } from '$lib/components/viewer/date-expand.js';
	import { fileRowNumber } from './row-number.js';
	import {
		rowEntries,
		rowToText,
		truncate,
		filterEntries,
		notesForRow,
		SEARCH_THRESHOLD,
		type RowEntry
	} from './row-details.js';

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

	let collapsed = $state(false);
	let query = $state('');
	let hideEmpty = $state(false);
	let expanded = $state<Set<string>>(new Set());
	let copiedKey = $state<string | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);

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


{#if rowData && entries.length > 0}
	<div
		class="flex-shrink-0 border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-900/60"
		data-testid="row-details-pane"
	>
		<div class="flex items-center gap-2 px-3 py-1.5">
			<button
				type="button"
				onclick={() => (collapsed = !collapsed)}
				class="flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:text-blue-600 dark:hover:text-blue-300"
				aria-expanded={!collapsed}
				aria-label={collapsed ? 'Expand row details' : 'Collapse row details'}
			>
				<span class="text-[10px]">{collapsed ? '▸' : '▾'}</span>
				Row {rowNumber}{isExcel && sheet?.name ? ` · ${sheet.name}` : ''}
			</button>
			<span class="text-[10px] text-gray-400 dark:text-gray-600">{entries.length} columns</span>
			<div class="ml-auto flex items-center gap-1.5">
				<button
					type="button"
					onclick={() => copy(rowToText(entries), '__row__')}
					class="text-[11px] px-2 py-0.5 rounded-md border border-gray-300 dark:border-slate-700 text-gray-600 dark:text-gray-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-300 transition-colors"
					title="Copy every column and value (tab-separated)"
				>
					{copiedKey === '__row__' ? 'Copied ✓' : 'Copy row'}
				</button>
				<button
					type="button"
					onclick={() => workspace.clearSelection()}
					class="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 text-xs px-1"
					aria-label="Close row details"
					title="Close"
				>✕</button>
			</div>
		</div>

		{#if !collapsed}
			{#if showSearch}
				<div class="flex items-center gap-2 px-3 pb-1.5">
					<input
						type="search"
						bind:value={query}
						placeholder="Find a column…"
						aria-label="Find a column"
						class="flex-1 min-w-0 text-xs px-2 py-1 rounded-md border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-gray-700 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:border-blue-500"
					/>
					<label class="flex items-center gap-1 text-[10px] text-gray-500 dark:text-gray-400 whitespace-nowrap">
						<input type="checkbox" bind:checked={hideEmpty} /> Hide empty
					</label>
				</div>
			{/if}


			<div bind:this={listEl} class="max-h-[40vh] overflow-y-auto px-3 pb-2 space-y-1">
				{#each shown as e (e.column)}
					{@const notes = notesByColumn.get(e.column) ?? []}
					{@const hasNote = notes.length > 0}
					{@const isOpen = expanded.has(e.column)}
					{@const pv = truncate(e.value)}
					<div
						data-col={e.column}
						role={hasNote ? 'group' : undefined}
						aria-label={hasNote ? `${e.column} has ${notes.length} note${notes.length === 1 ? '' : 's'}` : undefined}
						onmouseenter={hasNote ? (ev) => showPop(ev, e.column) : undefined}
						onmouseleave={hasNote ? hidePop : undefined}
						class="group relative rounded-md border px-2 py-1 text-xs
							{hasNote
								? 'bg-yellow-100 border-yellow-300 dark:bg-yellow-900/30 dark:border-yellow-700/60'
								: 'bg-white border-gray-200 dark:bg-slate-950 dark:border-slate-800'}
							{clickedColumn === e.column ? 'ring-2 ring-blue-500' : ''}"
					>
						<div class="flex items-start gap-2">
							<div class="w-28 flex-shrink-0 text-[11px] font-medium text-gray-500 dark:text-gray-400 break-words select-text">
								{e.column}
							</div>
							<div class="flex-1 min-w-0 text-gray-800 dark:text-gray-100 select-text">
								{#if e.empty}
									<span class="text-gray-400 dark:text-gray-600 italic">(empty)</span>
								{:else if isOpen}
									<div class="whitespace-pre-wrap break-words max-h-52 overflow-y-auto">{e.value}</div>
								{:else}
									<span class="break-words">{pv.text}{pv.cut ? '…' : ''}</span>
								{/if}
								{#if pv.cut}
									<button
										type="button"
										onclick={() => toggle(e.column)}
										class="ml-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
									>{isOpen ? 'Show less' : 'Show full value'}</button>
								{/if}
							</div>
							<div class="flex items-center gap-1 flex-shrink-0">
								{#if hasNote}
									<button
										type="button"
										onclick={() => openNote(notes[0].id)}
										onfocus={(ev) => showPop(ev, e.column)}
										onblur={hidePop}
										class="w-4 h-4 rounded-full bg-yellow-400 text-[9px] font-bold text-yellow-950 leading-none flex items-center justify-center"
										aria-label="Open note{notes.length === 1 ? '' : 's'} on {e.column}"
										title="Open in notes"
									>{notes.length > 1 ? notes.length : notes[0].number}</button>
								{/if}
								{#if !e.empty}
									<button
										type="button"
										onclick={() => copy(e.value, e.column)}
										class="text-[10px] px-1 rounded text-gray-400 hover:text-blue-600 dark:hover:text-blue-300 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
										aria-label="Copy {e.column} value"
										title="Copy full value"
									>{copiedKey === e.column ? '✓' : 'Copy'}</button>
								{/if}
							</div>
						</div>
					</div>
				{:else}
					<p class="text-xs text-gray-400 dark:text-gray-600 py-1">No matching columns.</p>
				{/each}
			</div>
		{/if}
	</div>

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

