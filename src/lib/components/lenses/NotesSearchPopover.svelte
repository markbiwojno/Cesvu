<script lang="ts">
	import { onMount } from 'svelte';
	import type { Note } from '$lib/stores/notesStore.svelte.js';
	import { searchUnresolvedNotes, matchSnippet } from '$lib/stores/note-search.js';

	/**
	 * Dropdown opened by the magnifier in the Notes pane header. Lists the unresolved notes whose
	 * body contains the typed phrase (replies included). Picking a result calls onpick; Enter picks
	 * the first result. Styled like NotesAsPopover; position: fixed so pane overflow can't clip it.
	 * Outside press, Esc, scroll and resize close it.
	 */
	let {
		notes,
		numbers,
		anchor,
		onpick,
		onclose
	}: {
		notes: readonly Note[];
		/** Pane number of each top-level note. A reply shows the number of the note it answers. */
		numbers: Map<string, number>;
		/** Viewport rect of the magnifier button. */
		anchor: { left: number; top: number; bottom: number };
		onpick: (note: Note) => void;
		onclose: () => void;
	} = $props();

	let el = $state<HTMLDivElement | undefined>();
	let input = $state<HTMLInputElement | undefined>();
	let left = $state(0);
	let top = $state(0);
	let query = $state('');

	const phrase = $derived(query.trim());
	const results = $derived(searchUnresolvedNotes(notes, phrase));

	$effect(() => {
		// Re-run when the result count changes so the height used for flipping stays current.
		void results.length;
		if (!el) return;
		const r = el.getBoundingClientRect();
		left = Math.max(4, Math.min(anchor.left, window.innerWidth - r.width - 4));
		top = anchor.bottom + 4 + r.height > window.innerHeight - 4
			? Math.max(4, anchor.top - 4 - r.height)
			: anchor.bottom + 4;
	});

	function label(note: Note): string {
		return note.replyTo
			? `Re #${numbers.get(note.replyTo) ?? ''}`
			: `#${numbers.get(note.id) ?? ''}`;
	}

	onMount(() => {
		input?.focus();
		const down = (e: PointerEvent) => {
			if (el && !el.contains(e.target as Node)) onclose();
		};
		const key = (e: KeyboardEvent) => {
			if (e.key === 'Escape') { e.stopPropagation(); onclose(); }
		};
		const away = (e: Event) => {
			// Scrolling inside the dropdown itself must not close it.
			if (el && e.target instanceof Node && el.contains(e.target)) return;
			onclose();
		};
		window.addEventListener('pointerdown', down, true);
		window.addEventListener('keydown', key, true);
		window.addEventListener('scroll', away, true);
		window.addEventListener('resize', onclose);
		return () => {
			window.removeEventListener('pointerdown', down, true);
			window.removeEventListener('keydown', key, true);
			window.removeEventListener('scroll', away, true);
			window.removeEventListener('resize', onclose);
		};
	});
</script>

<div
	bind:this={el}
	class="notes-search"
	role="dialog"
	aria-label="Search unresolved notes"
	style="left: {left}px; top: {top}px;"
>
	<input
		bind:this={input}
		type="search"
		class="notes-search-input"
		bind:value={query}
		onkeydown={(e) => { if (e.key === 'Enter' && results[0]) onpick(results[0]); }}
		placeholder="Search unresolved notes"
		aria-label="Search unresolved notes"
	/>
	{#if !phrase}
		<div class="notes-search-hint">Type a phrase to search unresolved notes.</div>
	{:else if results.length === 0}
		<div class="notes-search-hint">No unresolved notes match “{phrase}”.</div>
	{:else}
		<div class="notes-search-count">{results.length} {results.length === 1 ? 'match' : 'matches'}</div>
		<div class="notes-search-results">
			{#each results as note (note.id)}
				<button type="button" class="notes-search-result" onclick={() => onpick(note)}>
					<span class="notes-search-meta">{label(note)} · {note.author || 'Unnamed'}</span>
					<span class="notes-search-snippet">{matchSnippet(note.body, phrase)}</span>
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.notes-search {
		position: fixed;
		z-index: 60;
		width: 260px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px;
		background: #ffffff;
		color: #1f2937;
		border: 1px solid #d1d5db;
		border-radius: 8px;
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
		transform-origin: top left;
		animation: notes-search-in 140ms ease-out;
		font-size: 12px;
	}
	.notes-search-input {
		font-size: 12px;
		padding: 3px 6px;
		color: inherit;
		background: transparent;
		border: 1px solid #d1d5db;
		border-radius: 4px;
	}
	.notes-search-input:focus { outline: none; border-color: #2563eb; }
	.notes-search-hint,
	.notes-search-count { font-size: 11px; color: #6b7280; }
	.notes-search-results { display: flex; flex-direction: column; gap: 2px; max-height: 240px; overflow-y: auto; }
	.notes-search-result {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 4px 6px;
		text-align: left;
		color: inherit;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 4px;
		cursor: pointer;
	}
	.notes-search-result:hover { background: #f3f4f6; }
	.notes-search-meta { font-size: 10px; font-weight: 600; color: #6b7280; }
	.notes-search-snippet { font-size: 12px; overflow-wrap: anywhere; }
	:global(.dark) .notes-search { background: #0f172a; color: #e5e7eb; border-color: #334155; }
	:global(.dark) .notes-search-input { border-color: #334155; }
	:global(.dark) .notes-search-hint,
	:global(.dark) .notes-search-count,
	:global(.dark) .notes-search-meta { color: #94a3b8; }
	:global(.dark) .notes-search-result:hover { background: #1e293b; }
	@keyframes notes-search-in {
		from { opacity: 0; transform: scale(0.95); }
		to { opacity: 1; transform: scale(1); }
	}
	@media (prefers-reduced-motion: reduce) {
		.notes-search { animation: none; }
	}
</style>
