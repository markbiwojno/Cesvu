<script lang="ts">
	import { onMount } from 'svelte';
	import type { PopoverNote } from './note-popover.js';
	import { pinStyle } from '$lib/stores/note-colors.js';

	/**
	 * Read-only popover with the full text of the notes on a pin, opened by RIGHT-clicking the pin
	 * (left-click still opens the Notes pane). position: fixed so grid overflow can't clip it.
	 * Closes on outside click, Esc, scroll or resize.
	 */
	let {
		notes,
		more = 0,
		anchor,
		onopen,
		onclose
	}: {
		notes: PopoverNote[];
		/** Notes beyond the cap that aren't listed. */
		more?: number;
		/** Viewport rect of the pin. */
		anchor: { left: number; top: number; bottom: number };
		onopen: (id: string) => void;
		onclose: () => void;
	} = $props();

	let el = $state<HTMLDivElement | undefined>();
	let left = $state(0);
	let top = $state(0);

	// Under the pin; flipped above / shifted left when it would run off the viewport.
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
			// A right-click on another pin re-opens elsewhere; either way close this one first.
			if (el && !el.contains(e.target as Node)) onclose();
		};
		const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onclose(); } };
		window.addEventListener('pointerdown', down, true);
		window.addEventListener('keydown', key, true);
		window.addEventListener('scroll', onclose, true);
		window.addEventListener('resize', onclose);
		return () => {
			window.removeEventListener('pointerdown', down, true);
			window.removeEventListener('keydown', key, true);
			window.removeEventListener('scroll', onclose, true);
			window.removeEventListener('resize', onclose);
		};
	});
</script>

<div bind:this={el} class="note-popover" role="dialog" aria-label="Note text" style="left: {left}px; top: {top}px;">
	{#each notes as n (n.id)}
		<section class="note-popover-item">
			<header class="note-popover-head" style={pinStyle(n.color)}>
				<span class="note-popover-num">#{n.num}</span>
				<span class="note-popover-meta">{n.author}{n.when ? ` \u00b7 ${n.when}` : ''}</span>
			</header>
			{#if n.scope}<div class="note-popover-scope">{n.scope}</div>{/if}
			<div class="note-popover-body">{n.body.trim() === '' ? '(empty note)' : n.body}</div>
			<button type="button" class="note-popover-open" onclick={() => onopen(n.id)}>Open in Notes</button>
		</section>
	{/each}
	{#if more > 0}<div class="note-popover-more">+{more} more note{more === 1 ? '' : 's'} — open the Notes pane to see them</div>{/if}
</div>

<style>
	.note-popover {
		position: fixed;
		z-index: 60;
		width: 320px;
		max-width: calc(100vw - 8px);
		max-height: 60vh;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 6px;
		background: #ffffff;
		color: #1f2937;
		border: 1px solid #d1d5db;
		border-radius: 8px;
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
		transform-origin: top left;
		animation: note-popover-in 140ms ease-out;
		font-size: 12px;
	}
	.note-popover-item {
		border: 1px solid #e5e7eb;
		border-radius: 6px;
		overflow: hidden;
	}
	.note-popover-head {
		display: flex;
		align-items: baseline;
		gap: 6px;
		padding: 3px 8px;
		background: var(--pin-bg, #f59e0b);
		color: var(--pin-fg, #fff);
		font-weight: 600;
	}
	.note-popover-num { font-variant-numeric: tabular-nums; }
	.note-popover-meta { font-weight: 400; font-size: 11px; opacity: 0.9; }
	.note-popover-scope {
		padding: 3px 8px 0;
		font-size: 11px;
		color: #6b7280;
	}
	.note-popover-body {
		padding: 4px 8px 6px;
		max-height: 240px;
		overflow-y: auto;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		line-height: 1.4;
		user-select: text;
	}
	.note-popover-open {
		display: block;
		margin: 0 8px 6px auto;
		padding: 1px 8px;
		font-size: 11px;
		color: #2563eb;
		background: transparent;
		border: 1px solid #93c5fd;
		border-radius: 4px;
		cursor: pointer;
	}
	.note-popover-open:hover { background: #eff6ff; }
	.note-popover-more { padding: 0 4px; font-size: 11px; color: #6b7280; }
	:global(.dark) .note-popover {
		background: #0f172a;
		color: #e5e7eb;
		border-color: #334155;
	}
	:global(.dark) .note-popover-item { border-color: #334155; }
	:global(.dark) .note-popover-scope,
	:global(.dark) .note-popover-more { color: #94a3b8; }
	:global(.dark) .note-popover-open { color: #93c5fd; border-color: #1d4ed8; }
	:global(.dark) .note-popover-open:hover { background: #1e293b; }
	@keyframes note-popover-in {
		from { opacity: 0; transform: scale(0.95); }
		to { opacity: 1; transform: scale(1); }
	}
	@media (prefers-reduced-motion: reduce) {
		.note-popover { animation: none; }
	}
</style>
