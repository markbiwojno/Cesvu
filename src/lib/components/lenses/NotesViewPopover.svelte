<script lang="ts">
	import { onMount } from 'svelte';
	import { NOTE_VIEWS, NOTE_VIEW_LABELS, type NoteView } from '$lib/stores/note-views.js';

	/**
	 * Dropdown opened by the chevron beside the Notes total in the Notes pane header. Picks which
	 * notes the list shows: the default open+resolved view, unresolved only, resolved only, or
	 * hidden only. Styled like NotesAsPopover; position: fixed so pane overflow can't clip it.
	 * Outside click, Esc, scroll and resize close it.
	 */
	let {
		view,
		anchor,
		onpick,
		onclose
	}: {
		/** The view currently shown. */
		view: NoteView;
		/** Viewport rect of the chevron. */
		anchor: { left: number; top: number; bottom: number };
		onpick: (view: NoteView) => void;
		onclose: () => void;
	} = $props();

	let el = $state<HTMLDivElement | undefined>();
	let left = $state(0);
	let top = $state(0);

	$effect(() => {
		if (!el) return;
		const r = el.getBoundingClientRect();
		left = Math.max(4, Math.min(anchor.left, window.innerWidth - r.width - 4));
		top = anchor.bottom + 4 + r.height > window.innerHeight - 4
			? Math.max(4, anchor.top - 4 - r.height)
			: anchor.bottom + 4;
	});

	onMount(() => {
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

<div bind:this={el} class="notes-view" role="dialog" aria-label="Show notes" style="left: {left}px; top: {top}px;">
	<div class="notes-view-label">Show</div>
	<div class="notes-view-choices" role="radiogroup" aria-label="Show notes">
		{#each NOTE_VIEWS as option (option)}
			{@const selected = view === option}
			<button
				type="button"
				role="radio"
				aria-checked={selected}
				class="notes-view-choice"
				class:selected
				onclick={() => onpick(option)}
			>
				<span>{NOTE_VIEW_LABELS[option]}</span>
				{#if selected}<span class="notes-view-check" aria-hidden="true">&#10003;</span>{/if}
			</button>
		{/each}
	</div>
</div>

<style>
	.notes-view {
		position: fixed;
		z-index: 60;
		width: 200px;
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
		animation: notes-view-in 140ms ease-out;
		font-size: 12px;
	}
	.notes-view-label { font-size: 11px; color: #6b7280; }
	.notes-view-choices { display: flex; flex-direction: column; gap: 2px; }
	.notes-view-choice {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 3px 6px;
		text-align: left;
		color: inherit;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 4px;
		cursor: pointer;
	}
	.notes-view-choice:hover { background: #f3f4f6; }
	.notes-view-choice.selected { border-color: #93c5fd; }
	.notes-view-check { margin-left: auto; color: #2563eb; }
	:global(.dark) .notes-view { background: #0f172a; color: #e5e7eb; border-color: #334155; }
	:global(.dark) .notes-view-label { color: #94a3b8; }
	:global(.dark) .notes-view-choice:hover { background: #1e293b; }
	:global(.dark) .notes-view-choice.selected { border-color: #1d4ed8; }
	:global(.dark) .notes-view-check { color: #93c5fd; }
	@keyframes notes-view-in {
		from { opacity: 0; transform: scale(0.95); }
		to { opacity: 1; transform: scale(1); }
	}
	@media (prefers-reduced-motion: reduce) {
		.notes-view { animation: none; }
	}
</style>
