<script lang="ts">
	/** One date found in the contract, in the Key Dates review list. */
	import type { DateCandidate } from '$lib/report/calendar/contract-dates.js';
	import { formatIso } from '$lib/report/calendar/parse-date.js';
	import { resolveIso, type DateEdit } from '$lib/report/calendar/review.js';

	interface Props {
		candidate: DateCandidate;
		edit: DateEdit;
	}
	let { candidate: c, edit = $bindable() }: Props = $props();

	const iso = $derived(resolveIso(c, edit.choice));
	const where = $derived(c.page === null ? c.location : `Page ${c.page}`);
</script>

<div class="rounded-lg border border-gray-200 p-2 dark:border-slate-700">
	<label class="flex items-start gap-2 text-sm text-gray-800 dark:text-gray-200">
		<input type="checkbox" bind:checked={edit.checked} class="mt-1 rounded border-gray-300 dark:border-slate-700" />
		<span class="min-w-0 flex-1">
			<span class="font-medium">{c.text}</span>
			<span class="text-xs text-gray-500 dark:text-gray-400"> · {where}</span>
			{#if iso}
				<span class="text-xs text-gray-500 dark:text-gray-400"> · {formatIso(iso)}</span>
			{/if}
		</span>
	</label>
	<p class="ml-6 mt-1 text-xs text-gray-500 dark:text-gray-400">"{c.context}"</p>
	<div class="ml-6 mt-1.5 flex flex-wrap items-center gap-2">
		<input
			type="text"
			bind:value={edit.label}
			aria-label="Label for {c.text}"
			class="w-44 rounded border border-gray-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
		/>
		{#if c.ambiguous && c.readings}
			<select
				bind:value={edit.choice}
				aria-label="Which way to read {c.text}"
				class="rounded border border-amber-400 bg-white px-2 py-1 text-xs dark:bg-slate-900"
			>
				<option value="">Choose how to read it</option>
				<option value="monthFirst">{formatIso(c.readings.monthFirst)} (month first)</option>
				<option value="dayFirst">{formatIso(c.readings.dayFirst)} (day first)</option>
			</select>
		{:else if !c.iso}
			<span class="text-xs text-amber-700 dark:text-amber-300">Not a real calendar date. It cannot be exported.</span>
		{/if}
	</div>
</div>
