<script lang="ts">
	/**
	 * In-pane empty state shown when a shared .cesvu spreadsheet (csv | excel)
	 * arrived without its source file. The recipient can add their own copy so
	 * the notes line up with the real rows. The file never leaves the device.
	 */
	import {
		matchSource,
		sha256Hex,
		type SourceFingerprint,
		type SourceMatchResult
	} from '$lib/export/source-match.js';
	import type { SourceType } from '$lib/schema.js';

	interface Props {
		sourceType: SourceType;
		fileName: string;
		fingerprint: SourceFingerprint | null;
		/** Called once the user has accepted a file. `result` is the hash verdict. */
		onattach: (bytes: Uint8Array, result: 'match' | 'mismatch' | 'unverifiable') => void;
	}

	let { sourceType, fileName, fingerprint, onattach }: Props = $props();

	let inputEl = $state<HTMLInputElement | null>(null);
	let busy = $state(false);
	let dragging = $state(false);
	let error = $state('');
	let pending = $state<{
		bytes: Uint8Array;
		name: string;
		result: 'mismatch' | 'unverifiable';
	} | null>(null);

	const accept = $derived(sourceType === 'csv' ? '.csv,.tsv,.txt' : '.xlsx,.xls,.xlsm,.xlsb,.ods');
	const kindLabel = $derived(sourceType === 'csv' ? 'CSV' : 'Excel');

	async function handleFile(file: File) {
		error = '';
		pending = null;
		busy = true;
		try {
			const bytes = new Uint8Array(await file.arrayBuffer());
			const sha256 = await sha256Hex(bytes);
			const result: SourceMatchResult = matchSource(
				fingerprint,
				{ sha256, name: file.name },
				sourceType
			);
			if (result === 'wrong-type') {
				error = `That doesn't look like a ${kindLabel} file. Please pick the original ${kindLabel} file.`;
			} else if (result === 'match') {
				onattach(bytes, 'match');
			} else {
				pending = { bytes, name: file.name, result };
			}
		} catch (e) {
			error = `Couldn't read that file. (${(e as Error).message})`;
		} finally {
			busy = false;
		}
	}

	function onPicked(e: Event) {
		const input = e.target as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (f) void handleFile(f);
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		const f = e.dataTransfer?.files?.[0];
		if (f) void handleFile(f);
	}
</script>

<div
	class="h-full flex items-center justify-center p-6"
	role="region"
	aria-label="Add source file"
	ondragover={(e) => {
		e.preventDefault();
		dragging = true;
	}}
	ondragleave={() => (dragging = false)}
	ondrop={onDrop}
>
	<div
		class="w-full max-w-md rounded-lg border-2 border-dashed p-6 text-center space-y-3 transition-colors {dragging
			? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
			: 'border-gray-300 dark:border-slate-600'}"
	>
		{#if pending}
			<div class="text-2xl" aria-hidden="true">⚠️</div>
			<h3 class="text-base font-semibold text-gray-900 dark:text-white">
				{pending.result === 'mismatch'
					? "This isn't the same file the sender used"
					: "Couldn't verify this file"}
			</h3>
			<p class="text-sm text-gray-600 dark:text-gray-300">
				{#if pending.result === 'mismatch'}
					<strong>{pending.name}</strong> has different contents from the original (its SHA-256
					doesn't match). Notes may point at the wrong rows if the data has changed.
				{:else}
					This archive has no fingerprint of the original file, so <strong>{pending.name}</strong>
					can't be checked. Notes will point at row numbers in this file.
				{/if}
			</p>
			<div class="flex justify-center gap-2 pt-1">
				<button
					type="button"
					class="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100 dark:border-slate-600 dark:text-gray-200 dark:hover:bg-slate-800"
					onclick={() => (pending = null)}
				>Cancel</button>
				<button
					type="button"
					class="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-500"
					onclick={() => {
						if (pending) onattach(pending.bytes, pending.result);
					}}
				>Use this file anyway</button>
			</div>
		{:else}
			<div class="text-2xl" aria-hidden="true">📄</div>
			<h3 class="text-base font-semibold text-gray-900 dark:text-white">
				Source file not included
			</h3>
			<p class="text-sm text-gray-600 dark:text-gray-300">
				The sender shared their notes without the original spreadsheet. Add the {kindLabel} file
				{#if fileName}(<strong>{fileName}</strong>){/if} to see the rows they refer to.
			</p>
			<button
				type="button"
				disabled={busy}
				class="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
				onclick={() => inputEl?.click()}
			>{busy ? 'Checking…' : 'Add source file…'}</button>
			<p class="text-xs text-gray-500 dark:text-gray-400">
				or drop it here. Stays on your device. Nothing is uploaded.
			</p>
			{#if error}
				<p class="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>
			{/if}
		{/if}
		<input
			bind:this={inputEl}
			type="file"
			{accept}
			class="hidden"
			onchange={onPicked}
		/>
	</div>
</div>
