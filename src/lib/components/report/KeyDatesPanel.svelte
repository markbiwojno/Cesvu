<script lang="ts">
	/**
	 * KeyDatesPanel.svelte - the review step for the Key Dates Calendar (contract lens only).
	 * Lists every specific calendar date found in the contract with its page and sentence. The user
	 * ticks what matters, edits labels, settles ambiguous dates, and must confirm they will check
	 * the contract before the .ics file can be downloaded.
	 */
	import { buildCandidates, toEvents, REVIEW_NOTICE, NO_DATES_MESSAGE, omittedNote, type LensDate } from '$lib/report/calendar/contract-dates.js';
	import { buildIcs } from '$lib/report/calendar/ics.js';
	import { initialEdits, reviewedRows, unresolvedCount, calendarFileName, type DateEdit } from '$lib/report/calendar/review.js';
	import type { PageInput } from '$lib/report/text-context.js';
	import KeyDateRow from './KeyDateRow.svelte';

	interface Props {
		pages: PageInput[];
		lensDates: LensDate[];
		documentName: string;
	}
	let { pages, lensDates, documentName }: Props = $props();

	const list = $derived(buildCandidates(pages, lensDates));

	// The user's edits, seeded once from the list. A different document gives a different list.
	let edits = $state<Record<string, DateEdit>>({});
	let seededFor = '';
	$effect(() => {
		const key = list.dates.map((d) => d.id + d.text + d.page).join('|');
		if (key === seededFor) return;
		seededFor = key;
		edits = initialEdits(list);
	});

	let remind30 = $state(true);
	let remind7 = $state(true);
	let confirmed = $state(false);

	const reminderDays = $derived([...(remind30 ? [30] : []), ...(remind7 ? [7] : [])]);
	const rows = $derived(reviewedRows(list, edits));
	const unresolved = $derived(unresolvedCount(list, edits));
	const omitted = $derived(omittedNote(list.omitted));
	const canDownload = $derived(confirmed && rows.length > 0);

	function download() {
		if (!canDownload) return;
		const text = buildIcs(toEvents(rows, documentName, reminderDays), { name: `Key dates: ${documentName}` });
		const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = calendarFileName(documentName);
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
</script>

<div class="space-y-4">
	<p
		class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-200"
		data-testid="review-notice"
	>
		{REVIEW_NOTICE}
	</p>

	{#if list.dates.length === 0}
		<p class="text-sm text-gray-600 dark:text-gray-300" data-testid="no-dates">{NO_DATES_MESSAGE}</p>
		{#if omitted}
			<p class="text-xs text-gray-500 dark:text-gray-400">{omitted}</p>
		{/if}
	{:else}
		<fieldset class="space-y-2">
			<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">Dates found ({list.dates.length})</legend>
			{#each list.dates as c (c.id)}
				{#if edits[c.id]}
					<KeyDateRow candidate={c} bind:edit={edits[c.id]} />
				{/if}
			{/each}
			{#if omitted}
				<p class="text-xs text-gray-500 dark:text-gray-400" data-testid="omitted-note">{omitted}</p>
			{/if}
		</fieldset>

		<fieldset class="space-y-1.5">
			<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">Reminders</legend>
			<label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
				<input type="checkbox" bind:checked={remind30} class="rounded border-gray-300 dark:border-slate-700" /> 30 days before
			</label>
			<label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
				<input type="checkbox" bind:checked={remind7} class="rounded border-gray-300 dark:border-slate-700" /> 7 days before
			</label>
		</fieldset>

		<div class="space-y-2 border-t border-gray-200 pt-3 dark:border-slate-700">
			<label class="flex items-start gap-2 text-sm text-gray-800 dark:text-gray-200">
				<input type="checkbox" bind:checked={confirmed} class="mt-1 rounded border-gray-300 dark:border-slate-700" />
				<span>I will check these dates and the rest of the contract myself.</span>
			</label>
			{#if unresolved > 0}
				<p class="text-xs text-amber-700 dark:text-amber-300">
					{unresolved} ticked row{unresolved === 1 ? '' : 's'} left out until you choose how to read the date.
				</p>
			{/if}
			<div class="flex items-center justify-between gap-2">
				<span class="text-xs text-gray-500 dark:text-gray-400">
					{rows.length} event{rows.length === 1 ? '' : 's'} will be saved. The file is made on your device and is not uploaded.
				</span>
				<button
					type="button"
					onclick={download}
					disabled={!canDownload}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:cursor-not-allowed disabled:opacity-50"
				>
					Generate
				</button>
			</div>
		</div>
	{/if}
</div>
