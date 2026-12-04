<script lang="ts">
	import ReportThumb, { type ThumbKind } from './ReportThumb.svelte';

	interface Props {
		kind: ThumbKind;
		title: string;
		description: string;
		/** When set, the row is locked: not clickable, and this text says how to unlock it. */
		lockedHint?: string;
		onselect?: () => void;
	}
	let { kind, title, description, lockedHint, onselect }: Props = $props();
	const locked = $derived(lockedHint !== undefined);
</script>

<!--
	One report choice: an open row (hairline separator, no box or fill) with a
	small drawn preview of the output. Tilted preview + uneven corners keep it
	from reading as a stock card. The accent is warm ink-red/terracotta, not the
	default blue.
-->
<div class="report-option" class:locked>
	{#if locked}
		<div class="row" aria-disabled="true">
			<div class="thumb">
				<ReportThumb {kind} />
				<span class="lock" aria-hidden="true">
					<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
						<path d="M8 1a3.5 3.5 0 0 0-3.5 3.5V6H4a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-.5V4.5A3.5 3.5 0 0 0 8 1Zm2 5H6V4.5a2 2 0 1 1 4 0V6Z" />
					</svg>
				</span>
			</div>
			<div class="text">
				<div class="title">{title}</div>
				<p class="desc">{lockedHint}</p>
			</div>
		</div>
	{:else}
		<button type="button" class="row" onclick={onselect}>
			<div class="thumb">
				<ReportThumb {kind} />
			</div>
			<div class="text">
				<div class="title">{title}</div>
				<p class="desc">{description}</p>
			</div>
			<span class="arrow" aria-hidden="true">
				<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
					<path d="M4 10h11M11 5.5 15.5 10 11 14.5" />
				</svg>
			</span>
		</button>
	{/if}
</div>

<style>
	.report-option {
		--accent: #c2410c;
		--ink: #1c1917;
		--muted: #78716c;
		--hair: #e7e5e4;
		--paper: #fbf8f3;
		border-bottom: 1px solid var(--hair);
	}
	.report-option:last-child {
		border-bottom: 0;
	}
	:global(.dark) .report-option {
		--accent: #fb923c;
		--ink: #f5f5f4;
		--muted: #a8a29e;
		--hair: #292524;
		--paper: #1c1917;
	}

	.row {
		position: relative;
		display: flex;
		width: 100%;
		align-items: center;
		gap: 1rem;
		padding: 0.9rem 0.5rem 0.9rem 0.9rem;
		text-align: left;
		background: transparent;
		border: 0;
		color: var(--ink);
		cursor: pointer;
		transition: background-color 160ms ease;
	}
	/* Left edge bar, drawn only on hover/focus. */
	.row::before {
		content: '';
		position: absolute;
		left: 0;
		top: 18%;
		bottom: 18%;
		width: 3px;
		border-radius: 2px;
		background: var(--accent);
		transform: scaleY(0);
		transition: transform 180ms ease;
	}
	button.row:hover,
	button.row:focus-visible {
		background: color-mix(in srgb, var(--accent) 6%, transparent);
		outline: none;
	}
	button.row:hover::before,
	button.row:focus-visible::before {
		transform: scaleY(1);
	}

	.thumb {
		position: relative;
		flex: none;
		width: 3.4rem;
		height: 4.4rem;
		padding: 0.25rem;
		color: var(--ink);
		background: var(--paper);
		border: 1px solid var(--hair);
		/* uneven corners: big on two opposite corners, nearly square on the others */
		border-radius: 1rem 0.25rem 1rem 0.25rem;
		transform: rotate(-2.5deg);
		box-shadow: 0 1px 0 var(--hair), 2px 3px 0 color-mix(in srgb, var(--ink) 6%, transparent);
		transition: transform 200ms ease;
	}
	.report-option:nth-child(even) .thumb {
		transform: rotate(2deg);
	}
	button.row:hover .thumb,
	button.row:focus-visible .thumb {
		transform: rotate(0deg) translateY(-2px);
	}

	.text {
		min-width: 0;
		flex: 1;
	}
	.title {
		font-size: 0.95rem;
		font-weight: 600;
		letter-spacing: -0.01em;
		line-height: 1.25;
	}
	.desc {
		margin: 0.2rem 0 0;
		font-size: 0.78rem;
		line-height: 1.45;
		color: var(--muted);
	}

	.arrow {
		flex: none;
		color: var(--accent);
		opacity: 0;
		transform: translateX(-6px);
		transition: opacity 160ms ease, transform 180ms ease;
	}
	button.row:hover .arrow,
	button.row:focus-visible .arrow {
		opacity: 1;
		transform: translateX(0);
	}

	/* Locked: same shape, drawn faint, with a small lock on the preview. */
	.locked .row {
		cursor: not-allowed;
	}
	.locked .thumb {
		opacity: 0.5;
		filter: grayscale(1);
		border-style: dashed;
		transform: rotate(0deg);
		box-shadow: none;
	}
	.locked .title {
		color: var(--muted);
	}
	.locked .desc {
		font-style: italic;
	}
	.lock {
		position: absolute;
		right: -0.35rem;
		bottom: -0.35rem;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.35rem;
		height: 1.35rem;
		border-radius: 50%;
		color: var(--paper);
		background: var(--muted);
	}

	@media (prefers-reduced-motion: reduce) {
		.row,
		.row::before,
		.thumb,
		.arrow {
			transition: none;
		}
	}
</style>
