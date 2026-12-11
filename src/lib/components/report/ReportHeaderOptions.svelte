<script lang="ts">
	/**
	 * "Add a header with logo" and "Company logo (PNG or JPG, optional)": two shared settings shown on
	 * every report's options screen and on the Automated Report panel. The header switch is remembered;
	 * the uploaded logo lasts for the session (it is a file, so it is not stored). With no upload the
	 * Cesvu logo is used. Independent of the footer credit checkbox.
	 */
	import { workspace } from '$lib/stores/workspace.svelte.js';
	import { sniffImageFormat, MAX_LOGO_BYTES } from '$lib/report/auto/image-format.js';

	let problem = $state('');

	async function chooseLogo(e: Event) {
		problem = '';
		const input = e.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		if (!f) return;
		if (f.size > MAX_LOGO_BYTES) {
			problem = 'That image is larger than 2 MB.';
			input.value = '';
			return;
		}
		const bytes = new Uint8Array(await f.arrayBuffer());
		const format = sniffImageFormat(bytes);
		if (!format) {
			problem = 'Only PNG and JPG images can be used.';
			input.value = '';
			return;
		}
		workspace.setReportLogo({ name: f.name, bytes, format });
	}
</script>

<div class="space-y-2">
	<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
		<input
			type="checkbox"
			checked={workspace.reportHeader}
			onchange={(e) => workspace.setReportHeader(e.currentTarget.checked)}
			class="mt-1 rounded border-gray-300 dark:border-slate-700"
		/>
		<span>
			<span class="font-medium">Add a header with logo to the first page</span>
			<span class="block text-xs text-gray-500 dark:text-gray-400">The logo and the report name above the title. Applies to all reports and is remembered.</span>
		</span>
	</label>

	{#if workspace.reportHeader}
		<div class="pl-6">
			<span class="text-xs text-gray-600 dark:text-gray-400">Company logo (PNG or JPG, optional)</span>
			<div class="mt-1 flex items-center gap-2">
				<input type="file" accept="image/png,image/jpeg" onchange={chooseLogo} class="text-xs" />
				{#if workspace.reportLogo}
					<button type="button" onclick={() => workspace.setReportLogo(null)} class="text-xs underline text-gray-500">Remove {workspace.reportLogo.name}</button>
				{/if}
			</div>
			{#if problem}<p class="text-xs text-red-600 dark:text-red-300">{problem}</p>{/if}
			{#if !workspace.reportLogo}<p class="text-xs text-gray-500 dark:text-gray-400">The Cesvu logo is used when none is added. Your logo is kept for this session only.</p>{/if}
		</div>
	{/if}
</div>
