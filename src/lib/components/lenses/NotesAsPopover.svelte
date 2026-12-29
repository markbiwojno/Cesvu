<script lang="ts">
	import { onMount } from 'svelte';
	import { notePalette, type NoteColor } from '$lib/stores/note-colors.js';
	import { DEFAULT_CHOICES } from '$lib/stores/note-default-choices.js';
	import {
		NOTE_SORTS,
		NOTE_SORT_LABELS,
		COLOR_SORT_ORDERS,
		type NoteSort
	} from '$lib/stores/note-sort.js';

	/**
	 * Popup opened by clicking the "Notes as: ..." chip in the Notes pane header. Sets the name
	 * stamped on new notes and the colour new notes start with (yellow unless changed). Styled like
	 * NotePopover; position: fixed so pane overflow can't clip it. Outside click saves the name and
	 * closes; Esc closes without saving the name; scroll / resize close it.
	 */
	let {
		name,
		color,
		sort,
		anchor,
		onname,
		onpick,
		onsort,
		onclose
	}: {
		name: string;
		/** Current default colour; undefined is yellow. */
		color: NoteColor | undefined;
		/** Viewport rect of the chip. */
		anchor: { left: number; top: number; bottom: number };
		onname: (name: string) => void;
		onpick: (color: NoteColor | undefined) => void;
		/** Current Notes pane sort order. */
		sort: NoteSort;
		onsort: (sort: NoteSort) => void;
		onclose: () => void;
	} = $props();

	let el = $state<HTMLDivElement | undefined>();
	let left = $state(0);
	let top = $state(0);
	// svelte-ignore state_referenced_locally
	let draft = $state(name);

	$effect(() => {
		if (!el) return;
		const r = el.getBoundingClientRect();
		left = Math.max(4, Math.min(anchor.left, window.innerWidth - r.width - 4));
		top = anchor.bottom + 4 + r.height > window.innerHeight - 4
			? Math.max(4, anchor.top - 4 - r.height)
			: anchor.bottom + 4;
	});

	function saveAndClose() {
		onname(draft);
		onclose();
	}

	onMount(() => {
		const down = (e: PointerEvent) => {
			if (el && !el.contains(e.target as Node)) saveAndClose();
		};
		const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onclose(); } };
		const away = (e: Event) => {
			// Scrolling inside the popup itself must not close it.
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

<div bind:this={el} class="notes-as" role="dialog" aria-label="Notes as" style="left: {left}px; top: {top}px;">
	<label class="notes-as-label" for="notes-as-name">Your name</label>
	<input
		id="notes-as-name"
		class="notes-as-input"
		value={draft}
		oninput={(e) => (draft = e.currentTarget.value)}
		onkeydown={(e) => { if (e.key === 'Enter') saveAndClose(); }}
		maxlength={64}
		placeholder="Your name"
	/>
	<div class="notes-as-label">Colour for new notes</div>
	<div class="notes-as-choices" role="radiogroup" aria-label="Colour for new notes">
		{#each DEFAULT_CHOICES as c (c.value)}
			{@const selected = (color ?? 'yellow') === c.value}
			<button
				type="button"
				role="radio"
				aria-checked={selected}
				class="notes-as-choice"
				class:selected
				onclick={() => onpick(c.value === 'yellow' ? undefined : c.value)}
			>
				<span class="notes-as-swatch" style="background: {notePalette(c.value === 'yellow' ? undefined : c.value).bg}"></span>
				<span>{c.label}</span>
				{#if selected}<span class="notes-as-check" aria-hidden="true">&#10003;</span>{/if}
			</button>
		{/each}
	</div>
	<div class="notes-as-label">Sort notes</div>
	<div class="notes-as-choices" role="radiogroup" aria-label="Sort notes">
		{#each NOTE_SORTS as option (option)}
			{@const selected = sort === option}
			<button
				type="button"
				role="radio"
				aria-checked={selected}
				class="notes-as-choice"
				class:selected
				onclick={() => onsort(option)}
			>
				<span>{NOTE_SORT_LABELS[option]}</span>
				{#if COLOR_SORT_ORDERS[option]}
					{@const order = COLOR_SORT_ORDERS[option] ?? []}
					<!-- Colour priority: the swatches in the order this colour sort ranks them. -->
					<span class="notes-as-priority" title="Colour priority" aria-label={`Colour priority: ${order.join(', ')}`}>
						{#each order as c, rank (c)}
							<span class="notes-as-priority-item">
								<span class="notes-as-swatch" style="background: {notePalette(c === 'yellow' ? undefined : c).bg}"></span>
								<span class="notes-as-rank">{rank + 1}</span>
							</span>
						{/each}
					</span>
				{/if}
				{#if selected}<span class="notes-as-check" aria-hidden="true">&#10003;</span>{/if}
			</button>
		{/each}
	</div>
</div>

<style>
	.notes-as {
		position: fixed;
		z-index: 60;
		width: 220px;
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
		animation: notes-as-in 140ms ease-out;
		font-size: 12px;
	}
	.notes-as-label { font-size: 11px; color: #6b7280; }
	.notes-as-input {
		font-size: 12px;
		padding: 3px 6px;
		color: inherit;
		background: transparent;
		border: 1px solid #d1d5db;
		border-radius: 4px;
	}
	.notes-as-input:focus { outline: none; border-color: #2563eb; }
	.notes-as-choices { display: flex; flex-direction: column; gap: 2px; }
	.notes-as-choice {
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
	.notes-as-choice:hover { background: #f3f4f6; }
	.notes-as-choice.selected { border-color: #93c5fd; }
	.notes-as-swatch { width: 12px; height: 12px; border-radius: 2px; flex-shrink: 0; }
	.notes-as-check { margin-left: auto; color: #2563eb; }
	.notes-as-priority { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; }
	.notes-as-priority-item { display: inline-flex; align-items: center; gap: 1px; }
	.notes-as-rank { font-size: 10px; color: #6b7280; }
	:global(.dark) .notes-as-rank { color: #94a3b8; }
	:global(.dark) .notes-as { background: #0f172a; color: #e5e7eb; border-color: #334155; }
	:global(.dark) .notes-as-label { color: #94a3b8; }
	:global(.dark) .notes-as-input { border-color: #334155; }
	:global(.dark) .notes-as-choice:hover { background: #1e293b; }
	:global(.dark) .notes-as-choice.selected { border-color: #1d4ed8; }
	:global(.dark) .notes-as-check { color: #93c5fd; }
	@keyframes notes-as-in {
		from { opacity: 0; transform: scale(0.95); }
		to { opacity: 1; transform: scale(1); }
	}
	@media (prefers-reduced-motion: reduce) {
		.notes-as { animation: none; }
	}
</style>
