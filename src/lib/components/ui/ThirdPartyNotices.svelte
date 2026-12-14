<script lang="ts">
	/**
	 * ThirdPartyNotices - one short line plus a button that opens a popup with the full
	 * third-party licence text. The text is a same-origin static file, fetched on first open.
	 */
	import Modal from '$lib/components/common/Modal.svelte';
	import {
		THIRD_PARTY_LINE,
		THIRD_PARTY_LINK,
		THIRD_PARTY_TITLE,
		THIRD_PARTY_URL,
		THIRD_PARTY_INTRO,
		THIRD_PARTY_NOTES,
		THIRD_PARTY_WARRANTY
	} from '$lib/legal.js';

	let open = $state(false);
	let loading = $state(false);
	let error = $state(false);
	let text = $state<string | null>(null);
	let copied = $state(false);

	async function load() {
		if (text !== null || loading) return;
		loading = true;
		error = false;
		try {
			const res = await fetch(THIRD_PARTY_URL);
			if (!res.ok) throw new Error(String(res.status));
			const body = await res.text();
			// The SPA fallback serves index.html for unknown paths; treat that as a failure.
			if (/^\s*<!doctype html|^\s*<html/i.test(body)) throw new Error('not found');
			text = body;
		} catch {
			error = true;
		} finally {
			loading = false;
		}
	}

	function show() {
		open = true;
		void load();
	}

	async function copy() {
		if (!text) return;
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			/* clipboard unavailable; ignore */
		}
	}

	function download() {
		if (!text) return;
		const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = 'THIRD_PARTY_LICENSES.txt';
		a.click();
		URL.revokeObjectURL(url);
	}

	const btn =
		'rounded border border-gray-300 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-100 dark:border-slate-600 dark:text-gray-200 dark:hover:bg-slate-800';
</script>

<p class="mt-1.5 text-[10.5px] leading-relaxed text-gray-400 dark:text-gray-500">
	{THIRD_PARTY_LINE}
	<button
		type="button"
		class="font-medium underline underline-offset-2 hover:text-gray-600 dark:hover:text-gray-300"
		aria-haspopup="dialog"
		onclick={show}
	>
		{THIRD_PARTY_LINK}
	</button>
</p>

<Modal {open} title={THIRD_PARTY_TITLE} size="xl" onclose={() => (open = false)}>
	<div class="space-y-3 text-sm text-gray-700 dark:text-gray-300">
		<p>{THIRD_PARTY_INTRO}</p>
		<p class="text-xs text-gray-500 dark:text-gray-400">{THIRD_PARTY_NOTES}</p>
		<p class="text-xs font-medium text-gray-600 dark:text-gray-300">{THIRD_PARTY_WARRANTY}</p>

		{#if loading}
			<p class="text-xs text-gray-500 dark:text-gray-400">Loading notices…</p>
		{:else if error}
			<p class="text-xs text-red-600 dark:text-red-400">
				Could not load the notices.
				<button type="button" class="underline" onclick={load}>Retry</button>
			</p>
		{:else if text !== null}
			<div class="flex gap-2">
				<button type="button" class={btn} onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
				<button type="button" class={btn} onclick={download}>Download .txt</button>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<pre
				class="max-h-[50vh] overflow-auto rounded border border-gray-200 bg-gray-50 p-3 font-mono text-[11px] leading-snug whitespace-pre-wrap text-gray-700 dark:border-slate-700 dark:bg-slate-950 dark:text-gray-300"
				tabindex="0">{text}</pre>
		{/if}
	</div>
</Modal>
