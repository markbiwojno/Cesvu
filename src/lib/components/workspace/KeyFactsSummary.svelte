<script lang="ts">
	/**
	 * KeyFactsSummary: a collapsible strip above the chat input, shown in the document lens for a PDF, txt, md or DOCX.
	 * It lists the dates, money amounts, percentages and durations found in the PDF text. Each fact
	 * shows its page, and clicking it jumps the viewer there. The first 20 facts per kind show at
	 * first; "Show all" lists the rest. The open state lives in the store and is session-only.
	 */
	import { workspace } from '$lib/stores/workspace.svelte.js';
	import { FACT_LABELS, type FactKind } from '$lib/report/key-facts.js';
	import type { StructuredText } from '$lib/types.js';
	import { getKeyFacts, getTextKeyFacts, maskImageTokens } from './key-facts-cache.js';
	import {
		KEY_FACTS_DEFAULT_H,
		clampKeyFactsHeight,
		clearKeyFactsHeight,
		loadKeyFactsHeight,
		saveKeyFactsHeight,
		viewportHeight
	} from './key-facts-height.js';

	const PREVIEW_PER_KIND = 20;

	const open = $derived(workspace.keyFactsOpen);

	const result = $derived.by(() => {
		const parsed = workspace.file?.parsedData as StructuredText | undefined;
		const file = workspace.file;
				if (file?.type === 'txt' || file?.type === 'md') return getTextKeyFacts(file.parsedData as string);
		// DOCX reads the same normalised text the highlighter draws, with its image tokens blanked.
		if (file?.type === 'docx') return getTextKeyFacts(maskImageTokens(workspace.documentText));
				return parsed ? getKeyFacts(parsed) : null;
	});

	const totalFound = $derived(result ? result.kinds.reduce((n, k) => n + k.total, 0) : 0);

	// ── Height: draggable and remembered, matching the Row Details pane. Storage is in the helper. ──
	let listH = $state<number | null>(loadKeyFactsHeight());
	const effH = $derived(clampKeyFactsHeight(listH ?? KEY_FACTS_DEFAULT_H, viewportHeight()));
	let dragging = $state(false);
	function startDrag(e: PointerEvent) {
		e.preventDefault();
		const startY = e.clientY;
		const startH = effH;
		dragging = true;
		const move = (ev: PointerEvent) => {
			// The strip sits above the chat input, so dragging its top edge UP makes it taller.
			listH = clampKeyFactsHeight(startH + (startY - ev.clientY), viewportHeight());
		};
		const up = () => {
			dragging = false;
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			if (listH !== null) saveKeyFactsHeight(listH);
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
	}
	function resetH() {
		listH = null;
		clearKeyFactsHeight();
	}

	/** txt, md and DOCX are one unit with no pages, so their facts jump by character range instead.
 * DOCX facts show no location label: its text is normalised, so line numbers would not match Word. */
const byRange = $derived(
	workspace.file?.type === 'txt' || workspace.file?.type === 'md' || workspace.file?.type === 'docx'
);

/** A PDF fact jumps to its page; a txt, md or DOCX fact jumps to its character range. */
function jumpTo(f: { page: number | null; text: string; start: number; end: number }) {
	if (byRange) workspace.requestGoToText(f.start, f.end);
	else if (f.page !== null) workspace.requestGoToPage(f.page, f.text);
}

/** Kinds whose full list is showing. */
	let expandedKinds = $state<Partial<Record<FactKind, boolean>>>({});
	function toggleKind(kind: FactKind) {
		expandedKinds = { ...expandedKinds, [kind]: !expandedKinds[kind] };
	}
</script>

{#if result}
	<div class="relative flex-shrink-0 border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-900/60">
		<div class="flex items-center gap-2 px-3 py-2">
			<button
				type="button"
				onclick={() => workspace.setKeyFactsOpen(!open)}
				class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold border border-gray-300 dark:border-slate-700 text-gray-600 dark:text-gray-300 hover:border-gray-400 hover:text-gray-900 dark:hover:border-slate-500 dark:hover:text-white transition-colors"
				aria-expanded={open}
				aria-label={open ? 'Hide key facts' : 'Show key facts'}
			>
				<span class="text-[11px]">{open ? '▾' : '▸'}</span>
				Key Facts
			</button>
			<span class="text-[10px] text-gray-500 dark:text-gray-400">{totalFound} found</span>
		</div>

		{#if open}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				onpointerdown={startDrag}
				ondblclick={resetH}
				class="absolute -top-1 left-0 right-0 h-2 cursor-row-resize z-10 group/grip"
				title="Drag to resize · double-click to reset"
			>
				<div class="mx-auto mt-0.5 h-1 w-10 rounded-full transition-colors {dragging ? 'bg-blue-500' : 'bg-gray-300 dark:bg-slate-700 group-hover/grip:bg-blue-400'}"></div>
			</div>
			<div class="overflow-y-auto px-3 pb-2 space-y-2" style="height: {effH}px;">
				{#if totalFound === 0}
					<p class="text-xs text-gray-500 dark:text-gray-400">
						No dates, money amounts, percentages or durations found in this document.
					</p>
				{:else}
					{#each result.kinds as k (k.kind)}
						{#if k.total > 0}
							{@const expanded = !!expandedKinds[k.kind]}
							{@const shown = expanded ? k.facts : k.facts.slice(0, PREVIEW_PER_KIND)}
							<div>
								<div class="flex items-center justify-between gap-2 text-[11px] font-semibold text-gray-700 dark:text-gray-200">
									<span>{FACT_LABELS[k.kind]} · {k.total}</span>
									{#if k.total > PREVIEW_PER_KIND}
										<button
											type="button"
											onclick={() => toggleKind(k.kind)}
											class="text-[11px] px-2 py-0.5 rounded-md border border-gray-300 dark:border-slate-700 text-gray-600 dark:text-gray-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-300 transition-colors"
										>
											{expanded ? 'Show fewer' : `Show all ${k.total}`}
										</button>
									{/if}
								</div>
								<ul class="mt-1 space-y-0.5">
									{#each shown as f, i (i)}
										<li>
											<button
												type="button"
												onclick={() => jumpTo(f)}
												disabled={!byRange && f.page === null}
												title={f.context}
												class="w-full flex items-baseline justify-between gap-2 rounded px-1.5 py-0.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-slate-800 disabled:cursor-default transition-colors"
											>
												<span class="min-w-0 truncate">
													{f.text}{#if f.ambiguous}<span class="ml-1 text-[10px] text-amber-600 dark:text-amber-400">(ambiguous)</span>{/if}
												</span>
												{#if workspace.file?.type !== 'docx'}
											<span class="flex-shrink-0 text-[10px] text-gray-500 dark:text-gray-400">{f.location}</span>
										{/if}
											</button>
										</li>
									{/each}
								</ul>
								{#if expanded && k.total > k.facts.length}
									<p class="mt-0.5 text-[10px] text-gray-500 dark:text-gray-400">
										Showing the first {k.facts.length} of {k.total}.
									</p>
								{/if}
							</div>
						{/if}
					{/each}
				{/if}
			</div>
		{/if}
	</div>
{/if}
