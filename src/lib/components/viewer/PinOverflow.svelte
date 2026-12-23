<script lang="ts">
	import { onMount } from 'svelte';
	import type { CellPin } from './pin-stack.js';
	import { pinStyle } from '$lib/stores/note-colors.js';

	/**
	 * Popover listing EVERY note on a cell, opened from the "+N" pin. Rendered position: fixed so the
	 * grid's overflow clipping can't cut it off. Closes on outside click, Esc, scroll or resize.
	 */
	let {
		pins,
		anchor,
		onpick,
		oncontext,
		onclose
	}: {
		pins: CellPin[];
		/** Viewport rect of the "+N" pin. */
		anchor: { left: number; top: number; bottom: number };
		onpick: (id: string) => void;
		/** Right-click on a chip (used to preview just that note). */
		oncontext?: (e: MouseEvent, id: string) => void;
		onclose: () => void;
	} = $props();

	let el = $state<HTMLDivElement | undefined>();
	let left = $state(0);
	let top = $state(0);

	// Place under the pin; flip above / shift left when it would run off the viewport.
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
			const t = e.target as Element | null;
			// Clicks inside the note preview (opened from a chip) must not close this list.
			if (el && !el.contains(t as Node) && !t?.closest?.('.note-popover')) onclose();
		};
		const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onclose(); } };
		window.addEventListener('pointerdown', down, true);
		window.addEventListener('keydown', key, true);
		window.addEventListener('scroll', onclose, true);
		window.addEventListener('resize', onclose);
		el?.querySelector<HTMLElement>('button')?.focus();
		return () => {
			window.removeEventListener('pointerdown', down, true);
			window.removeEventListener('keydown', key, true);
			window.removeEventListener('scroll', onclose, true);
			window.removeEventListener('resize', onclose);
		};
	});
</script>

<div bind:this={el} class="pin-overflow" role="menu" aria-label="All notes on this cell" style="left: {left}px; top: {top}px;">
	{#each pins as p, i (p.id)}
		<button
			type="button"
			role="menuitem"
			class="pin-overflow-chip"
			style="animation-delay: {i * 20}ms; {pinStyle(p.color)}"
			title="Open note #{p.num} (right-click to preview)"
			aria-label="Open note {p.num}"
			onclick={(e) => { e.stopPropagation(); onpick(p.id); }}
			oncontextmenu={(e) => oncontext?.(e, p.id)}
		>{p.num}</button>
	{/each}
</div>

<style>
	.pin-overflow {
		position: fixed;
		z-index: 60;
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		max-width: 220px;
		padding: 6px;
		background: #ffffff;
		border: 1px solid #d1d5db;
		border-radius: 8px;
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
		transform-origin: top left;
		animation: pin-overflow-in 140ms ease-out;
	}
	.pin-overflow-chip {
		min-width: 22px;
		height: 22px;
		padding: 0 6px;
		border: 0;
		border-radius: 11px;
		background: var(--pin-bg, #f59e0b);
		color: var(--pin-fg, #fff);
		font-size: 11px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		cursor: pointer;
		animation: pin-overflow-chip-in 160ms ease-out both;
	}
	.pin-overflow-chip:hover,
	.pin-overflow-chip:focus-visible {
		filter: brightness(0.9);
		outline: 2px solid #1f2937;
		outline-offset: 1px;
	}
	@keyframes pin-overflow-in {
		from { opacity: 0; transform: scale(0.85); }
		to { opacity: 1; transform: scale(1); }
	}
	@keyframes pin-overflow-chip-in {
		from { opacity: 0; transform: translateY(-4px); }
		to { opacity: 1; transform: translateY(0); }
	}
	@media (prefers-reduced-motion: reduce) {
		.pin-overflow,
		.pin-overflow-chip { animation: none; }
	}
</style>
