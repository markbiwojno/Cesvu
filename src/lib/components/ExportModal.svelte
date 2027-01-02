<script lang="ts">
	/**
	 * ExportModal.svelte — turn a saved document into a portable `_cesvu.zip`
	 * archive.
	 *
	 * Flow:
	 *   1. "options" — the sender chooses whether the ORIGINAL SOURCE FILE is
	 *      embedded in the archive. Default is INCLUDE for every source-bearing
	 *      type (PDF/DOCX/CSV/XLSX): "Include the original file" is checked, and
	 *      the sender can opt out. Opting out still ships the extracted text +
	 *      analysis; for CSV/XLSX it also means the recipient can't rebuild the
	 *      interactive table (we say so). TXT/MD have no separate source, so the
	 *      step is skipped entirely (goes straight to "generating").
	 *   2. "generating" — build the plain `_cesvu.zip` archive (see
	 *      exportAsCesvu): manifest.json + README.txt + an optional source/
	 *      entry. It's a standard zip with no confidentiality (see
	 *      cesvu-zip-export.ts's top doc comment).
	 *   3. "sharing" / "done" — the file is ready to share (Web Share API) or
	 *      has already downloaded.
	 */
	import { onMount } from 'svelte';
	import Modal from '$lib/components/common/Modal.svelte';
	import ShareSheet from '$lib/components/ShareSheet.svelte';
	import {
		exportAsCesvu,
		getDocument,
		describeExportError
	} from '$lib/stores/contract-store.svelte.js';

	import { DEFAULT_CESVU_DOWNLOAD_NAME } from '$lib/utils/cesvu-filename.js';
	import { notesStore } from '$lib/stores/notesStore.svelte.js';
import type { SourceType } from '$lib/schema.js';
import { workspace } from '$lib/stores/workspace.svelte.js';

	interface Props {
		documentId: string;
		/**
		 * True when THIS session was opened by unlocking a .cesvu file. Kept as
		 * a prop for callers/tests that still pass it, but no longer drives any
		 * UI in this modal — the "recover original file" affordance that used
		 * to live here (gated on this + hasSource) has been removed.
		 */
		openedFromCesvu?: boolean;
		onclose: () => void;
	}
	let { documentId, openedFromCesvu = false, onclose }: Props = $props();

	type Phase = 'options' | 'generating' | 'sharing' | 'done' | 'error';
	let phase = $state<Phase>('options');
	let error = $state('');

	let blob: Blob | null = null;

	/**
	 * Phases during which a real build/write operation is actively in
	 * flight — the modal must be non-dismissible (backdrop click, Escape,
	 * header ✕) for these. See Modal.svelte's `dismissible` prop.
	 */
	function isDismissiblePhase(p: Phase): boolean {
		return p !== 'generating' && p !== 'sharing';
	}

	// ── Source-inclusion choice ────────────────────────────────────────────────
	// `excludeSource` is the user-facing opt-out state (checked = "Don't include
	// source file"). It defaults to FALSE for every source-bearing type, so the
	// original file is INCLUDED by default and the sender can opt out. TXT/MD have
	// no separate source so the options step is skipped.
	let sourceType = $state<SourceType | null>(null);
	let excludeSource = $state(false);
	/** This session's opened doc actually carries the original bytes. */
let hasSource = $state(false);
/** Sheets that carry a saved filter (0 = none, so the checkbox is hidden). */
let filterSheetCount = $state(0);
/** Sum of the saved filters' row counts, shown next to the checkbox. */
let filterRowCount = $state(0);
/** Opt-in: off by default so filters are never shared unless asked for. */
let includeFilters = $state(false);

	/** CSV/XLSX rebuild their interactive viewer from the raw bytes; excluding the
	 *  source means the recipient only gets the extracted data (no live table). */
	const isTabular = $derived(sourceType === 'csv' || sourceType === 'excel');
	/** TXT/MD: the text IS the content, there's no separate binary to exclude. */
	const noSourceConcept = $derived(sourceType === 'txt' || sourceType === 'md');
	/** What we actually pass to the builder — include by default, opt-out aware. */
	const includeSource = $derived(!excludeSource);

	/** Human label for the file kind, used in the helper text. */
	const typeLabel = $derived(
		sourceType === 'pdf'
			? 'PDF'
			: sourceType === 'docx'
				? 'Word'
				: sourceType === 'csv'
					? 'CSV'
					: sourceType === 'excel'
						? 'spreadsheet'
						: 'source'
	);

	onMount(() => {
		void init();
	});

	/** Inspect the document so we can pick the right options UI (or skip it). */
	async function init() {
		try {
			const doc = await getDocument(documentId);
			sourceType = doc?.sourceType ?? null;
			hasSource =
				(typeof doc?.rawContent === 'string' && doc.rawContent.length > 0) ||
				(doc?.rawContent instanceof Uint8Array && doc.rawContent.length > 0);
		} catch {
			sourceType = null;
		}

		// Skip the options step when there's no source choice to make:
		//   - TXT/MD have no separate source binary, and
		//   - any document re-exported WITHOUT its source bytes (e.g. opened from
		//     a .cesvu whose sender excluded the source) has nothing to include,
		//     so offering "Include original source file" would be redundant.
		// In both cases go straight to generating.
const savedFilters = workspace.getSheetFiltersForExport();
filterSheetCount = savedFilters.length;
filterRowCount = savedFilters.reduce((n, s) => n + s.matchCount, 0);
if ((noSourceConcept || !hasSource) && filterSheetCount === 0) {
			void prepare();
		} else {
			phase = 'options';
		}
	}

	// Progress for the "generating" phase (streamed build — see cesvu-zip-stream.ts).
	let progress = $state({ done: 0, total: 0, entry: '' });
	let abortCtl: AbortController | null = null;
	const percent = $derived(
		progress.total > 0 ? Math.min(100, Math.floor((progress.done / progress.total) * 100)) : 0
	);
	/** Only show the determinate bar when there's a meaningful amount of work. */
	const showBar = $derived(progress.total > 8 * 1024 * 1024);
	const stageLabel = $derived(
		progress.entry.startsWith('source/')
			? 'Packaging the original file…'
			: progress.entry
				? 'Packaging notes and text…'
				: 'Preparing your file…'
	);
	function fmtMB(n: number): string {
		return `${(n / (1024 * 1024)).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1)} MB`;
	}

	function cancelPrepare() {
		abortCtl?.abort();
	}

	async function prepare() {
		phase = 'generating';
		progress = { done: 0, total: 0, entry: '' };
		abortCtl = new AbortController();
		const ctl = abortCtl;
		try {
			// Notes changed since the last export get a history entry. This runs before the file is
			// built, so the archive carries the new history.
			notesStore.recordExportHistory();
			const result = await exportAsCesvu(documentId, {
includeSource,
filters: includeFilters ? workspace.getSheetFiltersForExport() : undefined,
signal: ctl.signal,
				onProgress: (p) => (progress = { done: p.doneBytes, total: p.totalBytes, entry: p.entry })
			});
			blob = result.blob;
			download();
			phase = 'done';
		} catch (e) {
			if (e instanceof Error && e.name === 'AbortError') {
				// User cancelled: go back to the options (or close if there were none).
phase = (hasSource && !noSourceConcept) || filterSheetCount > 0 ? 'options' : 'error';
				if (phase === 'error') error = 'Cancelled.';
				return;
			}
			const oom =
				e instanceof RangeError ||
				(e instanceof DOMException && e.name === 'QuotaExceededError') ||
				(e instanceof Error && /memory|allocation/i.test(e.message));
			error = oom
				? 'This file is too large to package in the browser. Try again without the original file.'
				: e instanceof Error
					? e.message
					: describeExportError(e);
			phase = 'error';
		} finally {
			abortCtl = null;
		}
	}

	/** The exported .cesvu is ALWAYS named generically, never after the
	 *  document it came from.
	 *
	 *  This file is the artifact the sender hands to someone else, so its
	 *  outer name is the one part of the export that is readable by anyone
	 *  who merely sees it — in an inbox, a cloud drive, or a Finder window.
	 *  Deriving it from the document (e.g. "quarterly-layoffs-plan.cesvu")
	 *  leaks the subject matter to exactly those observers. Stripping just
	 *  the extension isn't enough; the base name is usually the more
	 *  revealing half.
	 *
	 *  Nothing is lost by this. The real filename and extension travel
	 *  inside the envelope's metadata (exportAsCesvu sets metadata.filename),
	 *  and the web importer restores from there. The recipient still gets
	 *  the correct name; only passive observers are kept in the dark.
	 */
	function exportFileName(): string {
		return DEFAULT_CESVU_DOWNLOAD_NAME;
	}

	function download() {
		if (!blob) return;
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = exportFileName();
		document.body.appendChild(a);
		a.click();
		a.remove();
		// Revoking immediately can truncate large downloads in some browsers.
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
	}

	/**
	 * The file exists in memory as `blob` at this point, so this is the hook
	 * point for the Web Share API flow (see ShareSheet.svelte). `shareFile`
	 * is built fresh each time this phase is entered, wrapping the same blob
	 * the "Download again" button already uses.
	 */
	let shareFile: File | null = $state(null);
	function share() {
		if (!blob) return;
		shareFile = new File([blob], DEFAULT_CESVU_DOWNLOAD_NAME, {
			type: 'application/zip'
		});
		phase = 'sharing';
	}

	/** ShareSheet's fallback — restores the pre-Share-API default behavior
	 *  exactly (download the file, show the "done" screen). Reached when
	 *  the file is too large, canShare() reports unsupported, or
	 *  navigator.share() rejects with anything other than a user cancel. */
	function shareFallback() {
		download();
		phase = 'done';
	}

	/** The user cancelled the OS share sheet — silently return to the
	 *  done screen with no toast, no error, no fallback. */
	function shareCancelled() {
		phase = 'done';
	}
</script>

<Modal open={true} title="Share document" {onclose} dismissible={isDismissiblePhase(phase)}>

	{#if phase === 'options'}
		<div class="space-y-4">
			<p class="text-sm text-gray-700 dark:text-gray-300">
				Your notes and the document text are always included, so the recipient can pick up where you left off.
			</p>

{#if hasSource && !noSourceConcept}
<!-- Every source-bearing type (PDF / DOCX / CSV / XLSX) INCLUDES the
			     original file by default. Unchecking opts out and ships only the
			     extracted text + analysis. -->
			<label
				class="flex cursor-pointer items-start gap-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-3 dark:border-slate-700 dark:bg-slate-800/40"
			>
				<input
					type="checkbox"
					checked={includeSource}
					onchange={(e) => (excludeSource = !e.currentTarget.checked)}
					class="mt-0.5 h-4 w-4 rounded border-gray-300 bg-white text-blue-600 dark:border-gray-600 dark:bg-slate-800"
				/>

				<span class="space-y-1">
					<span class="block text-sm font-medium text-gray-900 dark:text-gray-100">
						Include the original file
					</span>
					<span class="block text-xs text-gray-500 dark:text-gray-400">
						{#if includeSource}
							{#if isTabular}
								The recipient gets the original {typeLabel} file too, so they can open it as an interactive table straight away.
								If they already have this file, you can leave it out. They can add their own copy afterwards, and we’ll check it matches yours.
							{:else}
								The recipient also gets the original {typeLabel} file, so they have the full document alongside your notes.
							{/if}
						{:else}
							{#if isTabular}
								Smaller to send. The recipient gets your notes and the extracted text. To see the interactive table, they add their own copy of the {typeLabel} file after opening it. We’ll check it’s the same file you used.
							{:else}
								The recipient gets your notes and the extracted text only, not the original {typeLabel} file.
							{/if}
						{/if}
					</span>
				</span>
</label>
{/if}
{#if filterSheetCount > 0}
<label class="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 px-3 py-3 dark:border-slate-700">
<input
type="checkbox"
bind:checked={includeFilters}
class="mt-0.5 h-4 w-4 rounded border-gray-300 bg-white text-blue-600 dark:border-gray-600 dark:bg-slate-800"
/>
<span class="space-y-1">
<span class="block text-sm font-medium text-gray-900 dark:text-gray-100">Export filter settings</span>
<span class="block text-xs text-gray-500 dark:text-gray-400">
Saves the filter conditions on {filterSheetCount} {filterSheetCount === 1 ? 'sheet' : 'sheets'} ({filterRowCount.toLocaleString()} matching rows). The recipient gets them back when they open the file.
</span>
</span>
</label>
{/if}
</div>
{:else if phase === 'generating'}
		<div class="flex flex-col items-center justify-center gap-3 py-10 text-center" role="status" aria-live="polite">
			<div class="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 dark:border-slate-700 border-t-blue-500"></div>
			<p class="text-sm text-gray-500 dark:text-gray-400">{stageLabel}</p>
			{#if showBar}
				<div class="w-full max-w-xs">
					<div class="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-slate-700" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
						<div class="h-full bg-blue-500 transition-[width] duration-150" style="width: {percent}%"></div>
					</div>
					<p class="mt-1 text-xs text-gray-500 dark:text-gray-400">{fmtMB(progress.done)} of {fmtMB(progress.total)} ({percent}%)</p>
				</div>
				<p class="text-xs text-gray-400 dark:text-gray-500">Large file — this can take a moment. Nothing is uploaded.</p>
			{/if}
		</div>
	{:else if phase === 'error'}
		<div class="space-y-4 py-4">
			<p class="text-sm text-red-600 dark:text-red-300">{error}</p>
			<button
				onclick={prepare}
				class="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-200 dark:bg-slate-800 dark:text-gray-200 dark:hover:bg-slate-700"
			>
				Try again
			</button>
		</div>
	{:else if phase === 'sharing'}
		<!-- Web Share API flow — see ShareSheet.svelte. Handles size/canShare
		     gating, the iOS clipboard workaround, and the success banner
		     itself; falls back to the plain download ("done" screen) below
		     via shareFallback() whenever sharing isn't possible. -->
		{#if shareFile}
			<ShareSheet
				file={shareFile}
				onFallback={shareFallback}
				onCancel={shareCancelled}
				onDone={onclose}
			/>
		{/if}
	{:else}
		<!-- done -->
		<div class="flex flex-col items-center justify-center gap-3 py-8 text-center">
			<div class="flex h-12 w-12 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/40 text-2xl">
				✓
			</div>
			<p class="text-sm font-medium text-gray-900 dark:text-white">Your file is downloading.</p>
			<p class="text-xs text-gray-500 dark:text-gray-400">
				This is a plain .zip file, not encrypted — anyone with it can open it.
			</p>
		</div>
	{/if}

	{#snippet footer()}
		{#if phase === 'options'}
			<div class="flex justify-end gap-2">
				<button
					onclick={onclose}
					class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
				>
					Cancel
				</button>
				<button
					onclick={prepare}
					class="rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-600"
				>
					Continue
				</button>
			</div>
		{:else if phase === 'generating'}
			<div class="flex justify-end">
				<button
					onclick={cancelPrepare}
					class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
				>
					Cancel
				</button>
			</div>
		{:else if phase === 'sharing'}
			<!-- No footer buttons — ShareSheet.svelte renders its own
			     in-body actions for each of its internal states. -->
		{:else if phase === 'done'}
			<div class="flex justify-end gap-2">
				<button
					onclick={download}
					class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
				>
					Download again
				</button>
				<button
					onclick={share}
					class="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-200 dark:bg-slate-800 dark:text-gray-200 dark:hover:bg-slate-700"
				>
					Share
				</button>
				<button
					onclick={onclose}
					class="rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-600"
				>
					Done
				</button>
			</div>
		{/if}
	{/snippet}
</Modal>
