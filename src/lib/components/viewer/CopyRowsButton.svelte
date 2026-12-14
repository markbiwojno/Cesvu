<script lang="ts">
	/**
	 * "Copy matching rows" - copies every row the table is currently showing (filter AND sort
	 * applied), header first, as tab-separated text for pasting into Excel and similar.
	 * Sits under "Clear filter" in both spreadsheet viewers.
	 */
	import { workspace } from '$lib/stores/workspace.svelte.js';
	import { copyText } from './cellMenuActions.js';
	import { rowsToTSV, MAX_COPY_ROWS } from './copy-rows.js';

	interface Props {
		/** The rows as displayed: already filtered and sorted. */
		rows: readonly Record<string, unknown>[];
		columns: readonly string[];
		/** Excel only: full date-time text per original row index. */
		fullValues?: Record<string, string>[];
	}

	let { rows, columns, fullValues }: Props = $props();

	async function copyRows() {
		const result = rowsToTSV(rows, columns, fullValues);
		const n = result.rowCount.toLocaleString();
		const msg = result.truncated
			? `Copied the first ${n} of ${rows.length.toLocaleString()} rows (limit ${MAX_COPY_ROWS.toLocaleString()}). Narrow the filter to copy the rest.`
			: `Copied ${n} ${result.rowCount === 1 ? 'row' : 'rows'}`;
		const ok = await copyText(result.text, msg);
		if (!ok) workspace.showToast('Could not copy. Your browser blocked clipboard access.');
	}
</script>

<button
	type="button"
	onclick={copyRows}
	disabled={rows.length === 0}
	title="Copy every row shown here, in the current sort order, with a header row. Paste into Excel or Google Sheets."
	class="text-xs text-amber-700 hover:text-amber-900 dark:text-amber-500 dark:hover:text-amber-300 transition-colors px-2 py-0.5 rounded border border-amber-400 dark:border-amber-800 hover:border-amber-600 disabled:opacity-50 disabled:cursor-not-allowed"
>Copy matching rows</button>
