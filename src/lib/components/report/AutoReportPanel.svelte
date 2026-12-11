<script lang="ts">
	/**
		* AutoReportPanel.svelte - the Automated Report Generator.
		*
		* Flow: read the open spreadsheet in a worker -> show every report the data
		* supports with a 0-100 confidence score -> let the user review (and correct)
		* the column mapping, the figures that will be calculated, what is missing and
		* the data quality warnings -> customise -> generate and download a PDF.
		*
		* All numbers come from deterministic calculations in the worker; nothing is
		* estimated. Mounted by GenerateReportModal.svelte; it adds no global state.
		*/
	import { onMount, onDestroy } from 'svelte';
	import { workspace } from '$lib/stores/workspace.svelte.js';
	import BrandingCheckbox from './BrandingCheckbox.svelte';
	import { createAutoClient, type AutoClient } from '$lib/report/auto/auto-client.js';
	import type { AutoSheetInfo, UiPreview } from '$lib/report/auto/auto-service.js';
	import type { Mapping } from '$lib/report/auto/data-quality.js';
	import { ALL_SECTIONS, SECTION_LABELS, type ReportSettings, type SectionToggles } from '$lib/report/auto/settings.js';
	import { CURRENCIES, DEFAULT_CURRENCY, formatDate } from '$lib/report/auto/format.js';
	import { sniffImageFormat, MAX_LOGO_BYTES } from '$lib/report/auto/image-format.js';
	import { listTemplates, buildTemplate, TEMPLATE_MIME, type TemplateInfo } from '$lib/report/auto/templates.js';
  import type { AutoPanelState } from '$lib/report/auto/panel-state.js';

  interface Props {
    /** Kept up to date for the modal footer, which shows the Generate button. */
    state?: AutoPanelState;
  }
  let { state: panelState = $bindable() }: Props = $props();

	type Stage = 'loading' | 'ready' | 'error';

	let client: AutoClient | null = null;
	let stage = $state<Stage>('loading');
	let loadError = $state('');
	let sheets = $state<AutoSheetInfo[]>([]);
	let previews = $state<UiPreview[]>([]);
	let selectedKey = $state<string | null>(null);
	let showUnsupported = $state(false);
	let busy = $state(false);
	let generating = $state(false);
	let message = $state('');
	let problem = $state('');

	// The user's corrections and choices
	let overrides = $state<Record<string, Mapping>>({});
	let confirmed = $state<Record<string, boolean>>({});
	let currency = $state(DEFAULT_CURRENCY);
	let pageSize = $state<'Letter' | 'A4'>('A4');
	let orientation = $state<'portrait' | 'landscape'>('portrait');
	let periodOverride = $state('');
	let asOfText = $state('');
	let sections = $state<SectionToggles>({ ...ALL_SECTIONS });
	let logo = $state<{ name: string; bytes: Uint8Array; format: 'png' | 'jpg' } | null>(null);
	let logoProblem = $state('');

	const keyOf = (p: { sheetIndex: number; reportId: string }) => p.sheetIndex + ':' + p.reportId;
	const selected = $derived(previews.find((p) => keyOf(p) === selectedKey) ?? null);
	const visible = $derived(previews.filter((p) => p.status !== 'unsupported'));
	const hidden = $derived(previews.filter((p) => p.status === 'unsupported'));
	const asOfMs = $derived(asOfText !== '' && !Number.isNaN(Date.parse(asOfText + 'T00:00:00Z')) ? Date.parse(asOfText + 'T00:00:00Z') : null);
	// Reports that measure against a date (aging, overdue tasks) let the user choose it.
	const usesAsOf = $derived(selected?.reportId === 'accounts-receivable' || selected?.reportId === 'accounts-payable' || selected?.reportId === 'project-status');

	function settings(): Partial<ReportSettings> {
		return {
			currency,
			pageSize,
			orientation,
			periodOverride: periodOverride.trim() === '' ? undefined : periodOverride.trim(),
			sections: { ...sections },
			asOf: asOfMs,
			logo: logo ? { bytes: logo.bytes, format: logo.format } : undefined,
			branding: workspace.reportBranding
		};
	}

	function items() {
		return previews.map((p) => ({ sheetIndex: p.sheetIndex, reportId: p.reportId, overrides: overrides[keyOf(p)], confirmed: confirmed[keyOf(p)] === true }));
	}

	let analyzeSeq = 0;
	async function refresh() {
		if (!client || previews.length === 0) return;
		const seq = ++analyzeSeq;
		busy = true;
		try {
			const next = await client.analyze(items(), settings());
			if (seq === analyzeSeq) previews = next;
		} catch (err) {
			if (seq === analyzeSeq) problem = err instanceof Error ? err.message : String(err);
		} finally {
			if (seq === analyzeSeq) busy = false;
		}
	}

	// Re-run the preview whenever a choice that affects the figures changes.
	let first = true;
	$effect(() => {
		void [currency, asOfText, periodOverride, JSON.stringify(overrides), JSON.stringify(confirmed)];
		if (first) {
			first = false;
			return;
		}
		void refresh();
	});

  // Tell the modal footer whether Generate is available, and give it the action.
  $effect(() => {
    panelState = { canGenerate: selected?.canGenerate === true, generating, generate };
  });

	onMount(async () => {
		try {
			const file = workspace.file;
			const raw = file?.rawContent;
			if (!file || raw === null || raw === undefined) throw new Error('The original file is not available, so reports cannot be generated from it.');
			client = createAutoClient();
			const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
			const loaded = await client.load(bytes);
			sheets = loaded.sheets;
			previews = await client.analyze(null, settings());
			const best = previews.find((p) => p.status !== 'unsupported');
			selectedKey = best ? keyOf(best) : null;
			stage = 'ready';
		} catch (err) {
			loadError = err instanceof Error ? err.message : String(err);
			stage = 'error';
		}
	});
	onDestroy(() => client?.dispose());

	function setMapping(field: string, value: string) {
		if (!selected) return;
		const key = keyOf(selected);
		overrides = { ...overrides, [key]: { ...(overrides[key] ?? {}), [field]: value === '' ? null : Number(value) } };
		confirmed = { ...confirmed, [key]: false };
	}

	function resetMapping() {
		if (!selected) return;
		const next = { ...overrides };
		delete next[keyOf(selected)];
		overrides = next;
	}

	async function chooseLogo(e: Event) {
		logoProblem = '';
		const input = e.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		if (!f) return;
		if (f.size > MAX_LOGO_BYTES) {
			logoProblem = 'That image is larger than 2 MB.';
			input.value = '';
			return;
		}
		const bytes = new Uint8Array(await f.arrayBuffer());
		const format = sniffImageFormat(bytes);
		if (!format) {
			logoProblem = 'Only PNG and JPG images can be used.';
			input.value = '';
			return;
		}
		logo = { name: f.name, bytes, format };
	}

	// Example workbooks, one per report. Built here from the report catalog, so they always match what detection looks for.
	const templates: TemplateInfo[] = listTemplates();
	let templateProblem = $state('');
	let templateBusy = $state<string | null>(null);

	async function downloadTemplate(t: TemplateInfo) {
		templateProblem = '';
		templateBusy = t.reportId;
		try {
			const XLSX = await import('xlsx');
			const bytes = buildTemplate(XLSX, t.reportId);
			const blob = new Blob([bytes as BlobPart], { type: TEMPLATE_MIME });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = t.fileName;
			document.body.appendChild(a);
			a.click();
			a.remove();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch (err) {
			templateProblem = 'Could not make the template: ' + (err instanceof Error ? err.message : String(err));
		} finally {
			templateBusy = null;
		}
	}

	async function generate() {
		if (!client || !selected || !selected.canGenerate) return;
		const file = workspace.file;
		if (!file) return;
		generating = true;
		problem = '';
		message = '';
		try {
			const key = keyOf(selected);
			const out = await client.generate(
				{ sheetIndex: selected.sheetIndex, reportId: selected.reportId, overrides: overrides[key], confirmed: confirmed[key] === true, fileName: file.name, generatedAtDisplay: new Date().toLocaleString() },
				settings()
			);
			const blob = new Blob([out.pdfBytes as BlobPart], { type: 'application/pdf' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = file.name.replace(/\.[^.]+$/, '') + '-' + selected.reportId + '.pdf';
			document.body.appendChild(a);
			a.click();
			a.remove();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			message = selected.title + ' downloaded (' + out.pageCount + ' page' + (out.pageCount === 1 ? '' : 's') + ').' + (out.replacedCharacterCount > 0 ? ' ' + out.replacedCharacterCount + ' character(s) could not be shown and were replaced with "?".' : '');
		} catch (err) {
			problem = err instanceof Error ? err.message : String(err);
		} finally {
			generating = false;
		}
	}

	const badge: Record<string, string> = {
		ready: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
		confirm: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
		unsupported: 'bg-gray-100 text-gray-600 dark:bg-slate-800 dark:text-gray-400'
	};
	const statusText: Record<string, string> = { ready: 'Ready', confirm: 'Please confirm', unsupported: 'Not supported' };
	const selectClass = 'w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-2 py-1';
</script>

{#snippet row(p: UiPreview)}
	<button
		onclick={() => (selectedKey = keyOf(p))}
		class="w-full text-left rounded-lg border px-3 py-2 transition-colors {keyOf(p) === selectedKey ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-slate-800 hover:bg-gray-50 dark:hover:bg-slate-800/60'}"
	>
		<div class="flex items-center justify-between gap-2">
			<span class="text-sm font-medium text-gray-900 dark:text-white">{p.title}</span>
			<span class="flex items-center gap-2 text-xs">
				<span class="font-semibold text-gray-700 dark:text-gray-300">{p.score}/100</span>
				<span class="rounded-full px-2 py-0.5 {badge[p.status]}">{statusText[p.status]}</span>
			</span>
		</div>
		<div class="text-xs text-gray-500 dark:text-gray-400">Worksheet: {p.sheetName}</div>
	</button>
{/snippet}

{#if stage === 'loading'}
	<p class="py-8 text-center text-sm text-gray-500 dark:text-gray-400">Reading the workbook and checking which reports it supports...</p>
{:else if stage === 'error'}
	<p class="py-6 text-sm text-red-600 dark:text-red-300">{loadError}</p>
{:else}
	<div class="space-y-4">
		<p class="text-xs text-gray-600 dark:text-gray-400">
			These reports were detected from your column names, data types, worksheet names and how the columns relate. Every figure is calculated
			from your data with fixed formulas. Review the match before generating.
		</p>

		{#if visible.length === 0}
			<p class="text-sm text-amber-700 dark:text-amber-300">No report is sufficiently supported by this workbook yet.</p>
		{/if}
		<div class="space-y-2">
			{#each visible as p (keyOf(p))}
				{@render row(p)}
			{/each}
		</div>
		{#if hidden.length > 0}
			<button onclick={() => (showUnsupported = !showUnsupported)} class="text-xs text-gray-500 underline hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
				{showUnsupported ? 'Hide' : 'Show'} {hidden.length} report{hidden.length === 1 ? '' : 's'} that are not supported
			</button>
			{#if showUnsupported}
				<div class="space-y-2">
					{#each hidden as p (keyOf(p))}
						{@render row(p)}
					{/each}
				</div>
			{/if}
		{/if}

		<details open={visible.length === 0} class="rounded-xl border border-gray-200 dark:border-slate-800 px-4 py-3">
			<summary class="cursor-pointer text-sm font-medium text-gray-900 dark:text-white">Example templates</summary>
			<p class="mt-2 text-xs text-gray-600 dark:text-gray-400">
				Each template is an Excel file with the exact column names a report looks for and a few made-up sample rows. Download one, replace the sample rows with your own data, keep the column names in row 1, then open it here and generate the report. A Read me sheet explains each column.
			</p>
			<ul class="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
				{#each templates as t (t.reportId)}
					<li class="flex items-center justify-between gap-2 rounded-lg bg-gray-50 dark:bg-slate-800/60 px-3 py-1.5">
						<span class="text-xs text-gray-800 dark:text-gray-200">{t.title}</span>
						<button type="button" onclick={() => downloadTemplate(t)} disabled={templateBusy !== null} class="text-xs rounded border border-blue-500/60 px-2 py-0.5 text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-blue-700/60 dark:text-blue-300 dark:hover:bg-blue-900/30" aria-label="Download the {t.title} template">
							{templateBusy === t.reportId ? 'Preparing...' : 'Download'}
						</button>
					</li>
				{/each}
			</ul>
			{#if templateProblem}<p class="mt-2 text-xs text-red-600 dark:text-red-300">{templateProblem}</p>{/if}
		</details>
		{#if selected}
			<div class="rounded-xl border border-gray-200 dark:border-slate-800 p-4 space-y-4">
				<div class="flex items-center justify-between gap-2">
					<h3 class="text-sm font-semibold text-gray-900 dark:text-white">{selected.title}: review</h3>
					{#if busy}<span class="text-xs text-gray-400">Updating...</span>{/if}
				</div>

				{#each selected.detection.evidence as e}
					<p class="text-xs text-gray-600 dark:text-gray-400">{e}</p>
				{/each}

				<!-- Mapped columns -->
				<div>
					<div class="mb-1 flex items-center justify-between">
						<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Mapped columns</span>
						{#if overrides[keyOf(selected)]}
							<button onclick={resetMapping} class="text-xs text-gray-500 underline hover:text-gray-800 dark:text-gray-400">Reset to detected</button>
						{/if}
					</div>
					<div class="space-y-1.5">
						{#each selected.detection.matches as m (m.field)}
							<div class="grid grid-cols-5 items-center gap-2">
								<label for={'map-' + m.field} class="col-span-2 text-xs text-gray-700 dark:text-gray-300">
									{m.label}{#if m.required}<span class="text-red-500"> *</span>{/if}
								</label>
								<select id={'map-' + m.field} class="col-span-3 {selectClass}" value={m.column === null ? '' : String(m.column)} onchange={(e) => setMapping(m.field, e.currentTarget.value)}>
									<option value="">(no column)</option>
									{#each sheets[selected.sheetIndex]?.headers ?? [] as h, i}
										<option value={String(i)}>{h === '' ? '(column ' + (i + 1) + ')' : h}</option>
									{/each}
								</select>
								{#if m.ambiguous}
									<p class="col-span-5 text-xs text-amber-700 dark:text-amber-300">More than one column fits. Please check this one.</p>
								{:else if m.column !== null && m.method !== 'exact' && m.method !== 'user'}
									<p class="col-span-5 text-xs text-gray-500 dark:text-gray-400">Matched by {m.method} name ({Math.round(m.confidence * 100)}% sure).</p>
								{/if}
							</div>
						{/each}
					</div>
					<p class="mt-1 text-xs text-gray-500 dark:text-gray-400">* required</p>
				</div>

				<!-- Figures -->
				{#if selected.figures.length > 0}
					<div>
						<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Figures that will be calculated</span>
						<div class="mt-1 grid grid-cols-2 gap-2">
							{#each selected.figures as f}
								<div class="rounded-lg bg-gray-50 dark:bg-slate-800/60 px-3 py-2">
									<div class="text-xs text-gray-500 dark:text-gray-400">{f.label}</div>
									<div class="text-sm font-semibold text-gray-900 dark:text-white">{f.value}</div>
									{#if f.note}<div class="text-xs text-gray-500 dark:text-gray-400">{f.note}</div>{/if}
								</div>
							{/each}
						</div>
						<p class="mt-1 text-xs text-gray-500 dark:text-gray-400">Reporting period: {selected.periodText}</p>
					</div>
				{/if}

				{#if selected.missingInformation.length > 0}
					<div>
						<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Missing information</span>
						<ul class="mt-1 list-disc pl-4 text-xs text-gray-600 dark:text-gray-400">
							{#each selected.missingInformation as m}<li>{m}</li>{/each}
						</ul>
					</div>
				{/if}

				<!-- Data quality -->
				<div>
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Data quality</span>
					<p class="mt-1 text-xs text-gray-600 dark:text-gray-400">
						{selected.detection.quality.scannedRows.toLocaleString()} rows read, {selected.detection.quality.validCount.toLocaleString()} valid,
						{selected.detection.quality.excluded.length.toLocaleString()} excluded, {selected.detection.quality.totals.length.toLocaleString()} totals row(s) used as a cross-check.
					</p>
					{#if selected.warnings.length > 0}
						<ul class="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-700 dark:text-amber-300">
							{#each selected.warnings as w}<li>{w}</li>{/each}
						</ul>
					{/if}
					{#if selected.detection.quality.excluded.length > 0}
						<details class="mt-1 text-xs text-gray-600 dark:text-gray-400">
							<summary class="cursor-pointer">Excluded rows and why</summary>
							<ul class="mt-1 list-disc pl-4">
								{#each selected.detection.quality.excluded.slice(0, 25) as ex}
									<li>Row {ex.rowNumber}: {ex.reasons.join('; ')}</li>
								{/each}
								{#if selected.detection.quality.excluded.length > 25}<li>and {selected.detection.quality.excluded.length - 25} more</li>{/if}
							</ul>
						</details>
					{/if}
				</div>

				{#if selected.status === 'confirm'}
					<label class="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300">
						<input type="checkbox" checked={confirmed[keyOf(selected)] === true} onchange={(e) => (confirmed = { ...confirmed, [keyOf(selected)]: e.currentTarget.checked })} class="mt-0.5 rounded border-gray-300 dark:border-slate-700" />
						<span>I have checked the mapped columns above and want to generate this report.</span>
					</label>
				{/if}

				<!-- Customisation -->
				<div class="space-y-3 border-t border-gray-200 dark:border-slate-800 pt-3">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Customise</span>
					<div class="grid grid-cols-2 gap-3">
						<label class="block text-xs text-gray-600 dark:text-gray-400">Currency
							<select bind:value={currency} class="mt-1 {selectClass}">
								{#each CURRENCIES as c}<option value={c.code}>{c.label}</option>{/each}
							</select>
						</label>
						<label class="block text-xs text-gray-600 dark:text-gray-400">Page orientation
							<select bind:value={orientation} class="mt-1 {selectClass}">
								<option value="portrait">Portrait</option>
								<option value="landscape">Landscape</option>
							</select>
						</label>
						<label class="block text-xs text-gray-600 dark:text-gray-400">Page size
							<select bind:value={pageSize} class="mt-1 {selectClass}">
								<option value="A4">A4</option>
								<option value="Letter">Letter</option>
							</select>
						</label>
						<label class="block text-xs text-gray-600 dark:text-gray-400">Reporting period (optional)
							<input type="text" bind:value={periodOverride} placeholder={selected.periodText} class="mt-1 {selectClass}" />
						</label>
					</div>

					{#if usesAsOf}
						<label class="block text-xs text-gray-600 dark:text-gray-400">As-of date
							<input type="date" bind:value={asOfText} class="mt-1 {selectClass}" />
						</label>
						<p class="text-xs text-gray-500 dark:text-gray-400">
							Selected: <span class="font-medium">{formatDate(selected.asOf)}</span>
							{selected.asOfIsDefault ? '(default: the latest date in the data that is not a due date)' : '(chosen by you)'}.
							Due dates are always used to work out what is overdue.
							{#if asOfText !== ''}<button onclick={() => (asOfText = '')} class="underline">Use the default</button>{/if}
						</p>
					{/if}

					<div>
						<span class="text-xs text-gray-600 dark:text-gray-400">Optional sections</span>
						<div class="mt-1 grid grid-cols-2 gap-1">
							{#each Object.keys(SECTION_LABELS) as k}
								<label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
									<input type="checkbox" bind:checked={sections[k as keyof SectionToggles]} class="rounded border-gray-300 dark:border-slate-700" />
									{SECTION_LABELS[k as keyof SectionToggles]}
								</label>
							{/each}
						</div>
						<p class="mt-1 text-xs text-gray-500 dark:text-gray-400">The report details, key figures and page numbers are always included.</p>
					</div>

					<div>
						<span class="text-xs text-gray-600 dark:text-gray-400">Company logo (PNG or JPG, optional)</span>
						<div class="mt-1 flex items-center gap-2">
							<input type="file" accept="image/png,image/jpeg" onchange={chooseLogo} class="text-xs" />
							{#if logo}<button onclick={() => (logo = null)} class="text-xs underline text-gray-500">Remove {logo.name}</button>{/if}
						</div>
						{#if logoProblem}<p class="text-xs text-red-600 dark:text-red-300">{logoProblem}</p>{/if}
						{#if !logo}<p class="text-xs text-gray-500 dark:text-gray-400">The Cesvu logo is used when none is added, unless the Cesvu credit below is switched off.</p>{/if}
					</div>

					<BrandingCheckbox />
				</div>

				{#if problem}<p class="text-xs text-red-600 dark:text-red-300">{problem}</p>{/if}
				{#if message}<p class="text-xs text-green-700 dark:text-green-300">{message}</p>{/if}

				{#if !selected.canGenerate}
					<p class="text-xs text-gray-500 dark:text-gray-400">
						{selected.status === 'unsupported' ? 'This report is not sufficiently supported.' : 'Confirm the mapped columns to enable Generate.'}
					</p>
				{/if}
			</div>
		{/if}
	</div>
{/if}
