<script lang="ts">
	/**
	 * "Add Cesvu credit to report footer": one shared, remembered setting (workspace.reportBranding),
	 * shown on every report's options screen so it can be switched off wherever the user is.
	 * The disclaimer, hash and timestamp in the footer are not affected by it.
	 */
	import { workspace } from '$lib/stores/workspace.svelte.js';
</script>

<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
	<input
		type="checkbox"
		checked={workspace.reportBranding}
		onchange={(e) => workspace.setReportBranding(e.currentTarget.checked)}
		class="mt-1 rounded border-gray-300 dark:border-slate-700"
	/>
	<span>
		<span class="font-medium">Add Cesvu credit to report footer</span>
		<span class="block text-xs text-gray-500 dark:text-gray-400">Adds a 'Generated with Cesvu.com' line to each page footer, next to the file hash and time, so readers can tell where the report came from.</span>
	</span>
</label>
