<script lang="ts">
	/**
	 * LegalNotice - the copyright line and the disclaimer of warranties, shown quietly under the
	 * landing card. Small and muted, but readable; the wording lives in $lib/legal.ts.
	 */
	import {
		COPYRIGHT_NOTICE,
		DISCLAIMER_HEADING,
		DISCLAIMER_BODY,
		PHOTOSENSITIVITY_HEADING,
		PHOTOSENSITIVITY_BODY
	} from '$lib/legal.js';
	import ThirdPartyNotices from '$lib/components/ui/ThirdPartyNotices.svelte';
</script>

<div class="mx-auto w-full max-w-2xl border-t border-gray-200 pt-3 text-center dark:border-slate-800">
	<p class="mb-1.5 text-[10.5px] leading-relaxed text-gray-400 dark:text-gray-500">
		{PHOTOSENSITIVITY_HEADING} {PHOTOSENSITIVITY_BODY}
	</p>
	<p class="text-[11px] font-medium text-gray-500 dark:text-gray-400">{COPYRIGHT_NOTICE}</p>
	<p class="mt-1.5 text-[10.5px] leading-relaxed text-gray-400 dark:text-gray-500">
		<span class="font-medium">{DISCLAIMER_HEADING}</span>
		{DISCLAIMER_BODY}
	</p>
	<ThirdPartyNotices />
</div>
