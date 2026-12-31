<script lang="ts">
	/**
	 * GenerateReportModal.svelte — "Generate" popup.
	 *
	 * Step flow:
	 *   'type'    — pick a report type: Summary Report, Column Visual
	 *               Analysis, Cell Commentary Report (only when cell
	 *               notes exist), Data Duplication Report, and Data Outlier
	 *               Analysis (only when numeric columns exist).
	 *   'options' — Summary Report: sheet/group-by/aggregation/sort/detail/
	 *               page-size controls.
	 *   'generating' — spinner while report-worker.ts builds the PDF.
	 *   'done'    — PDF downloaded; offer "Download again".
	 *   'error'   — show the error with a retry.
	 */
	import { untrack } from 'svelte';
	import Modal from '$lib/components/common/Modal.svelte';
	import { selectFilteredRows, selectFilteredRowsFromFile, type FileSelection, type SelectedRows } from '$lib/report/filtered-rows.js';
	import { getCsvIndex } from '$lib/parsers/csv-index-cache.js';
	import { describeFilter, type Filter } from '$lib/pipeline/filter.js';
	import ReportOption from './ReportOption.svelte';
	import AutoReportPanel from './AutoReportPanel.svelte';
  import { IDLE_PANEL_STATE, type AutoPanelState } from '$lib/report/auto/panel-state.js';
	import { buildReportSource } from '$lib/report/report-source.js';
	import { workspace } from '$lib/stores/workspace.svelte.js';
	import BrandingCheckbox from './BrandingCheckbox.svelte';
	import ReportHeaderOptions from './ReportHeaderOptions.svelte';
	import KeyDatesPanel from './KeyDatesPanel.svelte';
	import {
		generateReport,
		generateColumnVisualReport,
		generateCellCommentaryReport,
		generateDuplicationReport,
		generateOutlierReport,
		generateBenfordReport,
		generateTextAnalysisReport,
		generateContractReport,
		generatePlaybookReport,
		generateKeyFactsReport,
		generateDocumentNotesReport,
		type GenerateReportResult,
		type GenerateReportHandle,
		type GenerateColumnVisualResult,
		type GenerateColumnVisualHandle,
		type GenerateCellCommentaryResult,
		type GenerateCellCommentaryHandle,
		type GenerateDuplicationResult,
		type GenerateDuplicationHandle,
		type GenerateOutlierResult,
		type GenerateOutlierHandle,
		type GenerateBenfordResult,
		type GenerateBenfordHandle,
		type GenerateTextAnalysisResult,
		type GenerateTextAnalysisHandle,
		type GenerateContractResult,
		type GenerateContractHandle,
		type GeneratePlaybookResult,
		type GeneratePlaybookHandle,
		type GenerateKeyFactsResult,
		type GenerateKeyFactsHandle,
		type FactKind,
		type Fuzziness,
		type GenerateDocumentNotesResult,
		type GenerateDocumentNotesHandle,
		type ContractNoteInput,
		type DocumentNoteInput,
		type DocumentNotesBuildRequest,
		type PdfTagPlacementMode,
		type ReportProgress,
		type ColumnVisualInput
	} from '$lib/report/generate-report.js';
	import { defaultColumnAggregations, type AggregationChoice, type SortOption } from '$lib/report/summary-report.js';
	import type { ReportBuildRequest } from '$lib/report/report-worker.js';
	import { CSV_DETAIL_ROW_LIMIT } from '$lib/report/csv-stream.js';
	import {
		defaultChartType,
		availableChartTypes,
		CHART_DEFAULT_COLOR,
		type ReportChartType,
		type ReportCategorySort,
		type ColumnChartConfig
	} from '$lib/report/report-chart-specs.js';
	import { renderColumnCharts } from '$lib/report/column-chart-renderer.js';
	import { formatStatSummary } from '$lib/report/column-visual-report.js';
	import { computeColumnStats } from '$lib/pipeline/columnStats.js';
	import { notesStore } from '$lib/stores/notesStore.svelte.js';
	import {
		buildCellCommentaryRows,
		buildCellCommentarySection,
	buildCellCommentaryBlocks,
	buildCellCommentaryBlockSection,
	type CellCommentaryLayout,
	type CellCommentaryOrder,
		type CellCommentarySort,
		sheetsWithCellNotes,
		commentaryRowsNeeded,
		countUnprintedRowNoteRows,
		ROW_NOTE_ROW_CAP,
		type RowSource
	} from '$lib/report/cell-commentary-report.js';
	import { loadCsvCommentaryRows } from '$lib/report/commentary-csv-rows.js';
	import type { DuplicationDetail } from '$lib/report/duplication-report.js';
	import type { OutlierSensitivity, OutlierReportDetail } from '$lib/report/outlier-report.js';
import { MAX_OUTLIER_PAIRS } from '$lib/report/pair-outliers.js';
	import { classifyColumn, type ColumnKind } from '$lib/report/column-kind.js';
	import { MIN_GROUP_ROWS, labelOf } from '$lib/report/group-types.js';
	import {
		buildDocumentNoteRows,
		buildDocumentNoteSection,
		buildDocumentSegments,
		buildNoteListEntries
	} from '$lib/report/document-notes-report.js';
import { threadRoots } from '$lib/report/note-threads.js';
	import { computePdfPlacements } from '$lib/report/pdf-note-extract.js';
	import { FACT_KINDS, FACT_LABELS } from '$lib/report/key-facts.js';
	import { noTextHint } from '$lib/report/text-context.js';
	import { parsePhraseList, DEFAULT_FUZZINESS, FUZZINESS_LEVELS, FUZZINESS_LABELS, FUZZINESS_HELP, MAX_PHRASES, type PageInput } from '$lib/report/playbook-search.js';
	import { extractDocxImages } from '$lib/report/docx-images.js';

	interface Props {
		onclose: () => void;
	}
	let { onclose }: Props = $props();

	type ReportType = 'summary' | 'column-visual' | 'filtered-visual' | 'cell-commentary' | 'duplication' | 'outlier' | 'benford' | 'text-analysis' | 'contract' | 'playbook-search' | 'key-facts' | 'key-dates' | 'document-notes';
	type Phase =
		| 'type'
		| 'auto'
		| 'options'
		| 'column-visual-options'
		| 'cell-commentary-options'
		| 'duplication-options'
		| 'outlier-options'
		| 'benford-options'
		| 'text-analysis-options'
		| 'contract-options'
		| 'playbook-search-options'
		| 'key-facts-options'
		| 'key-dates-options'
		| 'document-notes-options'
		| 'generating'
		| 'done'
		| 'error';

	let phase = $state<Phase>('type');
  let autoState = $state<AutoPanelState>(IDLE_PANEL_STATE);
	let reportType = $state<ReportType>('summary');
	let error = $state('');

	// ── Data source (CSV = single implicit sheet; Excel = pick a tab) ───────
	// A streamed CSV leaves workspace.workbook null (its rows live in csvRows), so
	// the columns and previews come from reportSource, which builds a one-sheet
	// stand-in for a CSV and passes an Excel workbook straight through. The
	// reports themselves re-read the original file bytes in the worker.
	const reportSource = $derived(
		buildReportSource({
			fileType: workspace.file?.type,
			fileName: workspace.file?.name ?? '',
			workbook: workspace.workbook,
			workbookProfile: workspace.workbookProfile,
			csvRows: workspace.csvRows,
			csvColumns: (workspace.file?.parsedData as { columns?: string[] } | undefined)?.columns,
			csvProfiles: workspace.summary?.columnProfiles,
			csvTotalRows: workspace.streamingTotal > 0 ? workspace.streamingTotal : undefined
		})
	);
	const workbook = $derived(reportSource.workbook);
	// A CSV's string rows are built lazily on first read. Build them in idle time just after the
	// modal has painted, so the first preview doesn't pause (and opening doesn't wait on them).
	$effect(() => {
		if (workspace.file?.type !== 'csv') return;
		const sheet = workbook?.sheets[0];
		if (!sheet) return;
		const warm = () => void untrack(() => sheet.rows.length);
		const w = window as Window & { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
		if (w.requestIdleCallback) {
			const id = w.requestIdleCallback(warm);
			return () => w.cancelIdleCallback?.(id);
		}
		const t = setTimeout(warm, 50);
		return () => clearTimeout(t);
	});
	const isExcel = $derived(workspace.file?.type === 'excel');
	let selectedSheetName = $state<string | null>(null);
	$effect(() => {
		if (workbook && selectedSheetName === null) {
			selectedSheetName = workbook.activeSheet || workbook.sheets[0]?.name || null;
		}
	});
	const activeSheetProfile = $derived(
		reportSource.profile?.sheets.find((s) => s.name === selectedSheetName) ?? null
	);
	/** True when a CSV is larger than the rows loaded for the live previews. */
	const previewIsPartial = $derived(reportSource.previewIsPartial);
	const previewRowCount = $derived(reportSource.previewRowCount);
	const headers = $derived(
		workbook?.sheets.find((s) => s.name === selectedSheetName)?.headers ?? []
	);
	const numericHeaders = $derived(
		(activeSheetProfile?.columns ?? []).filter((c) => c.type === 'numeric').map((c) => c.name)
	);

	// ── Contract Risk Report availability ────────────────────────────────
	// Only offered in the contract lens, and only once a profile has been
	// built (mirrors the "only show when relevant" pattern used for the
	// Cell Commentary / Outlier cards above).
	const isContractLens = $derived(workspace.effectiveLens === 'contract');
	/** CSV/Excel — gates the five spreadsheet-only report cards. */
	const isTabularFile = $derived(
		workspace.file?.type === 'csv' || workspace.file?.type === 'excel'
	);
	const contractProfile = $derived(workspace.contractProfile);

	// ── Document Notes Report availability ───────────────────────────────
	// Offered whenever the DOCUMENT lens is active (txt/md/docx, or a PDF
	// NOT classified as a contract) — i.e. neither the tabular workbench
	// nor the contract lens. Mirrors the Contract Risk Report's own
	// isContractLens gating, just for the sibling lens. Only prose notes
	// qualify (cell notes have no document-text offset); at least one must
	// exist for the card to be enabled (same pattern as hasCellNotes).
	const isDocumentLens = $derived(!isContractLens && !isTabularFile);
	const documentProseNotes = $derived(notesStore.notes.filter((n) => n.anchor.kind === 'prose'));
	const hasDocumentNotes = $derived(documentProseNotes.length > 0);
	/** PDF page count, when the open file is a PDF — drives the report's
	 *  approximate "Page (approx.)" column (null for txt/md/docx). */
	const documentPageCount = $derived(
		workspace.file?.type === 'pdf'
			? ((workspace.file.parsedData as { pageCount?: number })?.pageCount ?? null)
			: null
	);

	// ── Column Visual Analysis state ─────────────────────────────────────
	// Any column can be added fresh (not tied to the dashboard's "loaded"
	// set) and gets a fully independent chart config — more configuration
	// than the dashboard's fixed one-chart-type-per-column-type behavior.
	interface VisualColumnEntry {
		column: string;
		columnType: 'numeric' | 'categorical' | 'datetime' | 'text';
		chartType: ReportChartType;
		title: string;
		color: string;
		topN: number;
		sort: ReportCategorySort;
		binCount: number;
	}
	let visualColumns = $state<VisualColumnEntry[]>([]);
	let visualColumnToAdd = $state<string>('');

	// ── Filtered Row Visual Analysis ─────────────────────────────────────
	// Same chart options as Column Visual Analysis, but only over the rows the spreadsheet view's
	// filter currently shows. The selection is made there, never in this modal; if there is none
	// the report cannot start and a dialog says so.
	const isVisualType = $derived(reportType === 'column-visual' || reportType === 'filtered-visual');
	interface FilterDialogInfo {
		title: string;
		body: string;
	}
	let filterDialog = $state<FilterDialogInfo | null>(null);
	type SelectionResult =
		| { status: 'ok'; selection: SelectedRows<Record<string, string>>; description: string }
		| { status: 'no-filter' }
		| { status: 'no-match'; description: string }
		| { status: 'error'; message: string };

	/** A CSV bigger than the in-memory preview: the filter must read the original file to find every match. */
	const needsFileScan = $derived(workspace.file?.type === 'csv' && previewIsPartial);
	let fileSel = $state.raw<{ key: string; result: FileSelection } | null>(null);
	let fileScan = $state<{ stage: 'index' | 'filter'; fraction: number } | null>(null);
	let scanCtl: AbortController | null = null;

	function cancelFileScan() {
		scanCtl?.abort();
		scanCtl = null;
		fileScan = null;
	}

	/** Every row of the file that matches, cached per filter. Resolves null if cancelled or unreadable. */
	async function ensureFileSelection(tree: Filter, headers: string[]): Promise<FileSelection | null> {
		const file = workspace.file;
		if (!file || file.type !== 'csv') return null;
		const key = JSON.stringify(tree);
		if (fileSel && fileSel.key === key) return fileSel.result;
		const ctl = new AbortController();
		scanCtl = ctl;
		fileScan = { stage: 'index', fraction: 0 };
		try {
			const ix = await getCsvIndex(file.rawContent, {
				signal: ctl.signal,
				onProgress: (f) => (fileScan = { stage: 'index', fraction: f })
			});
			if (!ix || ctl.signal.aborted) return null;
			fileScan = { stage: 'filter', fraction: 0 };
			const result = await selectFilteredRowsFromFile(file.rawContent, ix, headers, tree, {
				signal: ctl.signal,
				onProgress: (f) => (fileScan = { stage: 'filter', fraction: f })
			});
			if (!result || ctl.signal.aborted) return null;
			fileSel = { key, result };
			return result;
		} catch (err) {
			filterDialog = { title: 'Could not read the file', body: err instanceof Error ? err.message : String(err) };
			return null;
		} finally {
			if (scanCtl === ctl) {
				scanCtl = null;
				fileScan = null;
			}
		}
	}

	function computeSelection(tree: Filter | null): SelectionResult {
		if (!tree) return { status: 'no-filter' };
		const sheet = workbook?.sheets.find((s) => s.name === selectedSheetName) ?? workbook?.sheets[0];
		if (!sheet) return { status: 'no-filter' };
		const description = describeFilter(tree);
		try {
			const isCsv = workspace.file?.type === 'csv';
			const selection = selectFilteredRows(
				sheet.rows,
				isCsv ? workspace.csvRows : sheet.rows,
				tree,
				isCsv ? 'csv' : 'excel',
				sheet.headers
			);
			return selection.matched === 0 ? { status: 'no-match', description } : { status: 'ok', selection, description };
		} catch (err) {
			return { status: 'error', message: err instanceof Error ? err.message : String(err) };
		}
	}

	/** The banner on the options step. Re-read when the filter or the sheet changes. */
	const filteredSelection = $derived.by(() => {
		if (reportType !== 'filtered-visual' || phase !== 'column-visual-options') return null;
		const tree = workspace.activeFilter?.filterTree ?? null;
		void selectedSheetName;
		if (untrack(() => needsFileScan)) {
			const cached = fileSel;
			if (!tree || !cached || cached.key !== JSON.stringify(tree)) return null;
			const r = cached.result;
			return {
				status: 'ok' as const,
				selection: { rows: r.rows, matched: r.matched, total: r.total } as SelectedRows<Record<string, string>>,
				description: describeFilter(tree),
				truncated: r.truncated,
				kept: r.rows.length
			};
		}
		return untrack(() => computeSelection(tree));
	});

	/** The rows to chart plus the lines for the PDF, or null after showing the dialog that says why not. */
	async function prepareFilteredSelection(): Promise<{ selection: SelectedRows<Record<string, string>>; notes: string[] } | null> {
		const tree = workspace.activeFilter?.filterTree ?? null;
		let r: SelectionResult;
		let truncated = false;
		if (tree && needsFileScan) {
			const sheet = workbook?.sheets.find((s) => s.name === selectedSheetName) ?? workbook?.sheets[0];
			const description = describeFilter(tree);
			const res = sheet ? await ensureFileSelection(tree, sheet.headers) : null;
			if (!res) return null;
			truncated = res.truncated;
			r =
				res.matched === 0
					? { status: 'no-match', description }
					: { status: 'ok', selection: { rows: res.rows, matched: res.matched, total: res.total }, description };
		} else {
			r = computeSelection(tree);
		}
		if (r.status === 'ok') {
			const notes = [
				`Rows selected by the filter applied in the spreadsheet view: ${r.description}`,
				`${r.selection.matched.toLocaleString()} of ${r.selection.total.toLocaleString()} rows in the file match this filter${truncated ? '' : ' and are charted'}.`
			];
			if (truncated) {
				notes.push(`Only the first ${r.selection.rows.length.toLocaleString()} matching rows (in file order) are charted.`);
			}
			return { selection: r.selection, notes };
		}
		filterDialog =
			r.status === 'no-filter'
				? {
						title: 'Select rows first',
						body: 'Filtered Row Visual Analysis charts only the rows you have filtered. Filter the rows in the CSV/Excel view (use the filter bar, or ask in chat), then generate this report.'
					}
				: r.status === 'no-match'
					? {
							title: 'No rows match the filter',
							body: `The current filter (${r.description}) matches no rows, so there is nothing to chart. Change the filter in the CSV/Excel view and try again.`
						}
					: { title: 'Could not read the filtered rows', body: r.message };
		return null;
	}

	async function openFilteredVisual() {
		if (!(await prepareFilteredSelection())) return;
		reportType = 'filtered-visual';
		phase = 'column-visual-options';
	}

	const availableColumnsToAdd = $derived(
		(activeSheetProfile?.columns ?? []).filter(
			(c) => !visualColumns.some((v) => v.column === c.name)
		)
	);

	/** Shared default-config construction so addVisualColumn() and
	 *  addAllVisualColumns() never drift out of sync. */
	function makeVisualColumnEntry(profile: { name: string; type: VisualColumnEntry['columnType'] }): VisualColumnEntry {
		return {
			column: profile.name,
			columnType: profile.type,
			chartType: defaultChartType(profile.type),
			title: profile.name,
			color: CHART_DEFAULT_COLOR,
			topN: 10,
			sort: 'count-desc',
			binCount: 20
		};
	}

	function addVisualColumn(name: string) {
		const profile = activeSheetProfile?.columns.find((c) => c.name === name);
		if (!profile) return;
		visualColumns = [...visualColumns, makeVisualColumnEntry(profile)];
		visualColumnToAdd = '';
	}

	/** Add every column not already added, each with its own default chart
	 *  config (same defaults as adding one-by-one) — in a single state
	 *  update so the UI doesn't re-render once per column. */
	function addAllVisualColumns() {
		if (availableColumnsToAdd.length === 0) return;
		visualColumns = [...visualColumns, ...availableColumnsToAdd.map(makeVisualColumnEntry)];
		visualColumnToAdd = '';
	}

	function removeVisualColumn(name: string) {
		visualColumns = visualColumns.filter((v) => v.column !== name);
	}

	// ── Cell Commentary Report state ─────────────────────────────────────
	// Only cell-anchored notes qualify (prose notes have no sheet/column/row
	// to report). Column-level notes (rowIndex === -1) are included per
	// requirement. Sheet picker: 'all' or one specific sheet name.
	const cellNotes = $derived(notesStore.notes.filter((n) => n.anchor.kind === 'cell' || n.anchor.kind === 'range' || n.anchor.kind === 'row'));
	const hasCellNotes = $derived(cellNotes.length > 0);
	const cellNoteSheets = $derived(sheetsWithCellNotes(cellNotes));
	let cellCommentarySheetFilter = $state<string>('all');
	// 'context' (default): each commented row in full, the commented cell in yellow, the comment
	// beneath. 'compact': the original one-line-per-note table.
	let cellCommentaryLayout = $state<CellCommentaryLayout>('context');
	// 'newest' (default): latest comment first. 'row': lowest commented row first, to the last.
	let cellCommentaryOrder = $state<CellCommentaryOrder>('newest');
	// 'none' (default): the order alone. 'color' (red, yellow, green) or 'author' (A to Z) sorts first.
	let cellCommentarySort = $state<CellCommentarySort>('none');

	const cellCommentaryPreviewCount = $derived.by(() => {
		const filter = cellCommentarySheetFilter === 'all' ? null : cellCommentarySheetFilter;
		const inScope = cellNotes.filter((n) => filter === null || (n.anchor.kind !== 'prose' && 'sheet' in n.anchor && n.anchor.sheet === filter));
		// A whole-row note prints one block per row, so count its rows (up to the report's cap), not 1.
		let rowNoteRows = 0;
		let rowNotes = 0;
		for (const n of inScope) {
			if (n.anchor.kind !== 'row') continue;
			rowNotes++;
			for (const r of n.anchor.runs) rowNoteRows += r[1] - r[0] + 1;
		}
		return inScope.length - rowNotes + Math.min(rowNoteRows, ROW_NOTE_ROW_CAP);
	});
	const cellCommentaryUnprinted = $derived(
		countUnprintedRowNoteRows(cellNotes, cellCommentarySheetFilter === 'all' ? null : cellCommentarySheetFilter)
	);

	// ── Data Duplication Report state ────────────────────────────────────
	// Key columns are selected via checkboxes (at least one required).
	// Case/whitespace normalization default ON. Detail defaults to compact
	// (key columns + row count + row numbers); "full row detail" expands
	// each group to show every column for every duplicated row.
	let duplicationKeyColumns = $state<Set<string>>(new Set());
	let duplicationCaseInsensitive = $state(true);
	let duplicationTrimWhitespace = $state(true);
	let duplicationDetail = $state<DuplicationDetail>('compact');

	function toggleDuplicationKeyColumn(name: string) {
		const next = new Set(duplicationKeyColumns);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		duplicationKeyColumns = next;
	}

	/** Live preview over the already-loaded display buffer — same
	 *  instant-feedback pattern as groupCountPreview below. Re-parses
	 *  nothing; just enough to tell the user roughly what to expect before
	 *  they commit to the full (worker-side, original-bytes) build. */
	const duplicationPreview = $derived.by(() => {
		const sheet = workbook?.sheets.find((s) => s.name === selectedSheetName);
		const keyColumns = [...duplicationKeyColumns];
		if (!sheet || keyColumns.length === 0) return { groupCount: 0, rowCount: 0 };
		const normalize = (v: string) => {
			let s = v;
			if (duplicationTrimWhitespace) s = s.trim().replace(/\s+/g, ' ');
			if (duplicationCaseInsensitive) s = s.toLowerCase();
			return s;
		};
		const byKey = new Map<string, number>();
		for (const row of sheet.rows) {
			const key = keyColumns.map((c) => normalize(row[c] ?? '')).join('\u0001');
			byKey.set(key, (byKey.get(key) ?? 0) + 1);
		}
		let groupCount = 0;
		let rowCount = 0;
		for (const count of byKey.values()) {
			if (count > 1) {
				groupCount++;
				rowCount += count;
			}
		}
		return { groupCount, rowCount };
	});

	// ── Data Outlier Analysis state ──────────────────────────────────────
	// Only numeric columns are selectable (checkboxes, at least one
	// required). Sensitivity defaults to 'standard' (1.5x IQR, the classic
	// Tukey fence — matches the Data Workbench dashboard's own "Show
	// outliers" callout). Detail defaults to "summary-and-detail" so the
	// user immediately sees which rows to look at, not just counts.
	let outlierColumns = $state<Set<string>>(new Set());
	let outlierSensitivity = $state<OutlierSensitivity>('standard');
	let outlierDetail = $state<OutlierReportDetail>('summary-and-detail');
	// Linked columns: pairs tested together (Y against X) for rows that are unusual as a PAIR.
	let outlierPairs = $state<{ x: string; y: string }[]>([]);
	let pairX = $state('');
	let pairY = $state('');
	let pairsLog = $state(true);
	const pairDuplicate = $derived(outlierPairs.some((p) => p.x === pairX && p.y === pairY));
	const canAddPair = $derived(
		pairX !== '' && pairY !== '' && pairX !== pairY && !pairDuplicate && outlierPairs.length < MAX_OUTLIER_PAIRS
	);
	function addPair() {
		if (!canAddPair) return;
		outlierPairs = [...outlierPairs, { x: pairX, y: pairY }];
		// Reset the pickers so the pair just added isn't flagged as a duplicate and the next one can be chosen.
		pairX = '';
		pairY = '';
	}
	function removePair(i: number) {
		outlierPairs = outlierPairs.filter((_, j) => j !== i);
	}
	// The pair currently chosen in the dropdowns counts without pressing Add.
	const effectivePairs = $derived(canAddPair ? [...outlierPairs, { x: pairX, y: pairY }] : outlierPairs);
	// Three ways to look for outliers; only the chosen one's choices are shown and used.
	type OutlierMode = 'column' | 'category' | 'pair';
	let outlierMode = $state<OutlierMode>('column');
	let showCodeColumns = $state(false);

	// Column kinds: an AMOUNT is a quantity; a CODE (NAICS, ZIP, an id) is a label whose digits mean
	// nothing as a size. Detected from the header and the values; codes are not offered as amounts.
	const detectedKinds = $derived.by(() => {
		const sheet = workbook?.sheets.find((s) => s.name === selectedSheetName);
		const out: Record<string, ColumnKind> = {};
		for (const h of headers) {
			const sample: unknown[] = [];
			if (sheet) for (let i = 0; i < Math.min(sheet.rows.length, 2000); i++) sample.push(sheet.rows[i][h]);
			out[h] = classifyColumn(h, sample);
		}
		return out;
	});
	const amountHeaders = $derived(numericHeaders.filter((h) => showCodeColumns || detectedKinds[h] !== 'code'));
	const hiddenCodeHeaders = $derived(showCodeColumns ? [] : numericHeaders.filter((h) => detectedKinds[h] === 'code'));

	// Unusual for its category: each chosen amount is judged only against rows with the same label.
	let groupColumn = $state('');
	let groupMode = $state<'auto' | '2' | '3' | '4' | 'exact'>('auto');
	let groupLog = $state(true);
	const groupChoices = $derived([...headers].sort((a, b) => Number(detectedKinds[b] === 'code') - Number(detectedKinds[a] === 'code')));
	function selectOutlierMode(m: OutlierMode) {
		outlierMode = m;
		if (m === 'category' && groupColumn === '') groupColumn = headers.find((h) => detectedKinds[h] === 'code') ?? '';
	}
	const groupPreview = $derived.by(() => {
		const sheet = workbook?.sheets.find((s) => s.name === selectedSheetName);
		if (outlierMode !== 'category' || !sheet || groupColumn === '') return null;
		const len = groupMode === 'auto' || groupMode === 'exact' ? null : Number(groupMode);
		const counts = new Map<string, number>();
		for (const row of sheet.rows) {
			const key = labelOf(String(row[groupColumn] ?? ''), len);
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		let big = 0;
		let small = 0;
		let smallRows = 0;
		for (const n of counts.values()) {
			if (n >= MIN_GROUP_ROWS) big++;
			else {
				small++;
				smallRows += n;
			}
		}
		return { total: counts.size, big, small, smallRows };
	});

	const canGenerateOutlier = $derived(
		outlierMode === 'pair'
			? effectivePairs.length > 0
			: outlierMode === 'category'
				? outlierColumns.size > 0 && groupColumn !== '' && !outlierColumns.has(groupColumn)
				: outlierColumns.size > 0
	);
	const outlierMissing = $derived(
		outlierMode === 'pair'
			? 'Choose two amount columns to compare.'
			: outlierMode === 'category'
				? groupColumn === ''
					? 'Choose the category column (step 1).'
					: outlierColumns.has(groupColumn)
						? 'The category column cannot also be the amount being checked.'
						: 'Tick the amount to check (step 2).'
				: 'Tick at least one column to check.'
	);

	function toggleOutlierColumn(name: string) {
		const next = new Set(outlierColumns);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		outlierColumns = next;
	}

	/** Live preview over the already-loaded display buffer — same
	 *  instant-feedback pattern as duplicationPreview above. Mirrors
	 *  findOutliers()'s IQR-fence math exactly (same simple-statistics
	 *  quantile() call), just without the row-number/display bookkeeping
	 *  the full worker-side build needs. */
	const outlierPreview = $derived.by(() => {
		const sheet = workbook?.sheets.find((s) => s.name === selectedSheetName);
		const columns = [...outlierColumns];
		if (!sheet || columns.length === 0) return { columnCount: 0, outlierCount: 0 };
		const multiplier = outlierSensitivity === 'extreme' ? 3 : 1.5;
		let columnCount = 0;
		let outlierCount = 0;
		for (const col of columns) {
			const values: number[] = [];
			for (const row of sheet.rows) {
				const raw = row[col];
				if (raw === null || raw === undefined || raw === '') continue;
				const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[, $]/g, ''));
				if (Number.isFinite(n)) values.push(n);
			}
			if (values.length === 0) continue;
			const sorted = [...values].sort((a, b) => a - b);
			const q1 = sorted[Math.floor((sorted.length - 1) * 0.25)];
			const q3 = sorted[Math.floor((sorted.length - 1) * 0.75)];
			const iqr = q3 - q1;
			const lo = q1 - multiplier * iqr;
			const hi = q3 + multiplier * iqr;
			const flagged = values.filter((v) => v < lo || v > hi).length;
			if (flagged > 0) columnCount++;
			outlierCount += flagged;
		}
		return { columnCount, outlierCount };
	});

	// ── Benford's Law Analysis state ─────────────────────────────────────
	// Numeric columns only (checkboxes, at least one required). Detail
	// defaults to "summary-and-detail" so the reader can see the rows behind
	// any digit that appears more often than expected.
	let benfordColumns = $state<Set<string>>(new Set());
	let benfordDetail = $state<OutlierReportDetail>('summary');
	// Opt-in TEXT columns: every column the profile did not call numeric. The
	// first number in each value is used. Unchecked by default, because
	// identifier-like columns (zip, phone, account numbers) aren't expected to
	// follow the pattern and a result for them can mislead.
	let benfordTextColumns = $state<Set<string>>(new Set());
	const textHeaders = $derived(headers.filter((h) => !numericHeaders.includes(h)));
	const benfordSelectionCount = $derived(benfordColumns.size + benfordTextColumns.size);

	function toggleBenfordTextColumn(name: string) {
		const next = new Set(benfordTextColumns);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		benfordTextColumns = next;
	}

	function toggleBenfordColumn(name: string) {
		const next = new Set(benfordColumns);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		benfordColumns = next;
	}

	// ── Options state ────────────────────────────────────────────────────
	let groupByColumn = $state<string | null>(null);
	let aggregations = $state<Record<string, AggregationChoice>>({});
	$effect(() => {
		// Re-derive defaults whenever the numeric column SET changes (sheet
		// switch) — but only overwrite entries the user hasn't already set
		// for THIS sheet, so flipping a toggle doesn't get clobbered by this
		// effect re-running for unrelated reasons.
		//
		// IMPORTANT: reading `aggregations` here (even just to preserve the
		// user's existing choices) makes it a tracked dependency of this
		// effect — and the effect's own `aggregations = next` write at the
		// end then re-triggers it, forever (Svelte throws
		// effect_update_depth_exceeded once the re-run limit is hit, which is
		// what froze the tab). `untrack()` reads the CURRENT value without
		// subscribing to it, so this effect only re-runs when `numericHeaders`
		// itself changes, never because of its own write.
		const defaults = defaultColumnAggregations(numericHeaders);
		const next: Record<string, AggregationChoice> = {};
		const current = untrack(() => aggregations);
		for (const { column, aggregation } of defaults) {
			next[column] = current[column] ?? aggregation;
		}
		aggregations = next;
	});

	let sortBy = $state<'group-key' | 'row-count' | 'column-subtotal'>('group-key');
	let sortDirection = $state<'asc' | 'desc'>('asc');
	let sortColumn = $state<string | null>(null);
	let detail = $state<'summary' | 'summary-and-detail'>('summary-and-detail');
	let pageSize = $state<'Letter' | 'A4'>(
		// A4 is the default for every report type (Letter stays selectable).
		'A4'
	);

	const groupCountPreview = $derived.by(() => {
		if (!groupByColumn) return 1;
		const sheet = workbook?.sheets.find((s) => s.name === selectedSheetName);
		if (!sheet) return 0;
		return new Set(sheet.rows.map((r) => String(r[groupByColumn!] ?? '').trim() || '(blank)')).size;
	});
	const manyGroupsWarning = $derived(groupCountPreview > 500);

	/** A CSV big enough that full-row detail pages are capped (see CSV_DETAIL_ROW_LIMIT). */
	const csvTotalRows = $derived(workspace.file?.type === 'csv' ? Math.max(workspace.streamingTotal, previewRowCount) : 0);
	const isHugeCsv = $derived(csvTotalRows > CSV_DETAIL_ROW_LIMIT);
	let hugeCsvDefaulted = false;
	$effect(() => {
		// Start big files on the cheap option once; the user can still switch back.
		if (isHugeCsv && !hugeCsvDefaulted) {
			hugeCsvDefaulted = true;
			detail = 'summary';
		}
	});

	function buildSortOption(): SortOption | null {
		if (sortBy === 'column-subtotal') {
			if (!sortColumn) return null;
			return { by: 'column-subtotal', column: sortColumn, direction: sortDirection };
		}
		return { by: sortBy, direction: sortDirection };
	}

	function sortDescription(): string {
		if (sortBy === 'group-key') return `Group key (${sortDirection})`;
		if (sortBy === 'row-count') return `Row count (${sortDirection})`;
		return `${sortColumn ?? '—'} subtotal (${sortDirection})`;
	}

	let result = $state<GenerateReportResult | null>(null);

	// ── Progress UI state (shown during the 'generating' phase) ────────────
	const STAGE_LABELS: Record<ReportProgress['stage'], string> = {
		reading: 'Reading file…',
		preparing: 'Preparing rows…',
		grouping: 'Grouping rows…',
		drawing: 'Drawing pages…',
		saving: 'Saving PDF…'
	};
	let progressStage = $state<ReportProgress['stage']>('reading');
	let progressProcessed = $state(0);
	let progressTotal = $state(0);
	const progressLabel = $derived(
		progressTotal > 0
			? `${STAGE_LABELS[progressStage]} (${progressProcessed.toLocaleString()} of ${progressTotal.toLocaleString()})`
			: STAGE_LABELS[progressStage]
	);
	const progressPercent = $derived(progressTotal > 0 ? Math.round((progressProcessed / progressTotal) * 100) : null);

	let activeHandle:
		| GenerateReportHandle
		| GenerateColumnVisualHandle
		| GenerateCellCommentaryHandle
		| GenerateDuplicationHandle
		| GenerateOutlierHandle
		| GenerateBenfordHandle
		| GenerateTextAnalysisHandle
		| GenerateContractHandle
		| GeneratePlaybookHandle
		| GenerateKeyFactsHandle
		| GenerateDocumentNotesHandle
		| null = null;
	let visualResult = $state<GenerateColumnVisualResult | null>(null);

	/**
	 * The header option every report request carries: whether to draw it, and the user's own logo
	 * (the Cesvu logo is used when there is none). The logo bytes are copied so the worker never
	 * takes the bytes the settings keep.
	 */
	function reportHeaderOption(): { show: boolean; logo?: { bytes: Uint8Array; format: 'png' | 'jpg' } } {
		const logo = workspace.reportLogo;
		return {
			show: workspace.reportHeader,
			logo: logo ? { bytes: logo.bytes.slice(), format: logo.format } : undefined
		};
	}

	async function generate() {
		if (!workbook || !selectedSheetName) return;
		const file = workspace.file;
		if (!file) return;

		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		phase = 'generating';
		try {
			const request: ReportBuildRequest = {
				fileName: file.name,
				sourceType: isExcel ? 'excel' : 'csv',
				fileBytes: file.rawContent,
				sheetName: selectedSheetName,
				title: `${file.name} — Summary Report`,
				groupByColumn,
				columnAggregations: Object.entries(aggregations).map(([column, aggregation]) => ({
					column,
					aggregation
				})),
				sort: buildSortOption(),
				sortDescription: sortDescription(),
				detail,
				pageSize,
				branding: workspace.reportBranding,
				header: reportHeaderOption(),
				generatedAtDisplay: new Date().toLocaleString()
			};
			const handle = generateReport(request, (progress) => {
				progressStage = progress.stage;
				progressProcessed = progress.processed;
				progressTotal = progress.total;
			});
			activeHandle = handle;
			result = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			// A user-initiated cancel also lands here (the worker is
			// terminated, which the browser surfaces as a rejection) — show
			// the options screen again rather than an error for that case.
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	/** Rendering stage shown before the worker even starts (main-thread chart
	 *  rasterization) — distinct from the worker's own progress stages. */
	let renderingCharts = $state(false);
	let renderedCount = $state(0);
	let renderTotal = $state(0);

	async function generateColumnVisual() {
		const file = workspace.file;
		if (!file || visualColumns.length === 0) return;
		const sheet = workbook?.sheets.find((s) => s.name === selectedSheetName);
		if (!sheet) return;

		let selection: SelectedRows<Record<string, string>> | null = null;
		let filteredNotes: string[] | undefined;
		if (reportType === 'filtered-visual') {
			const prepared = await prepareFilteredSelection();
			if (!prepared) return;
			selection = prepared.selection;
			filteredNotes = prepared.notes;
		}
		const rowsForCharts = selection ? selection.rows : sheet.rows;

		phase = 'generating';
		renderingCharts = true;
		renderedCount = 0;
		renderTotal = visualColumns.length;
		try {
			const configs: ColumnChartConfig[] = visualColumns.map((v) => ({
				column: v.column,
				columnType: v.columnType,
				chartType: v.chartType,
				title: v.title,
				color: v.color,
				topN: v.topN,
				sort: v.sort,
				binCount: v.binCount
			}));
			const rendered = await renderColumnCharts(rowsForCharts, configs, (n, total) => {
				renderedCount = n;
				renderTotal = total;
			});
			renderingCharts = false;

			const columns: ColumnVisualInput[] = rendered.map((r) => {
				const entry = visualColumns.find((v) => v.column === r.column)!;
				const stats = computeColumnStats(entry.column, rowsForCharts, entry.columnType, 'full');
				return {
					column: r.column,
					title: entry.title,
					chartPng: r.pngBytes,
					chartWidth: r.width,
					chartHeight: r.height,
					statSummary: formatStatSummary(stats)
				};
			});

			progressStage = 'reading';
			progressProcessed = 0;
			progressTotal = 0;
			const handle = generateColumnVisualReport(
				{
					fileName: file.name,
					title: `${file.name} — ${selection ? 'Filtered Row' : 'Column'} Visual Analysis`,
					notes: filteredNotes,
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString(),
					fileBytes: file.rawContent,
					columns
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			visualResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			renderingCharts = false;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	let cellCommentaryResult = $state<GenerateCellCommentaryResult | null>(null);

	async function generateCellCommentary() {
		const file = workspace.file;
		if (!file || !hasCellNotes) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			const filter = cellCommentarySheetFilter === 'all' ? null : cellCommentarySheetFilter;
			// A CSV's notes point at ORIGINAL file rows, but only part of a big file is loaded in the
			// viewer, so read exactly the rows the report needs from the file itself.
			let rowSource: RowSource | undefined;
			if (file.type === 'csv') {
				const headers = workbook?.sheets[0]?.headers ?? [];
				const needed = commentaryRowsNeeded(cellNotes, filter);
				if (needed.length > 0 && headers.length > 0) {
					const ix = await getCsvIndex(file.rawContent, {
						onProgress: (f) => {
							progressTotal = 100;
							progressProcessed = Math.round(f * 100);
						}
					});
					if (ix) rowSource = await loadCsvCommentaryRows(file.rawContent, ix, headers, needed);
				}
			}
			const sheets = workbook?.sheets ?? [];
			const section =
				cellCommentaryLayout === 'context'
					? buildCellCommentaryBlockSection(buildCellCommentaryBlocks(cellNotes, sheets, filter, cellCommentaryOrder, { rowSource, sort: cellCommentarySort }))
					: buildCellCommentarySection(buildCellCommentaryRows(cellNotes, sheets, filter, cellCommentaryOrder, { rowSource, sort: cellCommentarySort }));

			const handle = generateCellCommentaryReport(
				{
					fileName: file.name,
					title: `${file.name} — Cell Commentary Report`,
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString(),
					fileBytes: file.rawContent,
					section
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			cellCommentaryResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	let duplicationResult = $state<GenerateDuplicationResult | null>(null);

	async function generateDuplication() {
		const file = workspace.file;
		if (!file || !selectedSheetName || duplicationKeyColumns.size === 0) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			const handle = generateDuplicationReport(
				{
					fileName: file.name,
					sourceType: isExcel ? 'excel' : 'csv',
					fileBytes: file.rawContent,
					sheetName: selectedSheetName,
					title: `${file.name} — Data Duplication Report`,
					keyColumns: [...duplicationKeyColumns],
					caseInsensitive: duplicationCaseInsensitive,
					trimWhitespace: duplicationTrimWhitespace,
					detail: duplicationDetail,
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString()
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			duplicationResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	let outlierResult = $state<GenerateOutlierResult | null>(null);

	async function generateOutlier() {
		const file = workspace.file;
		if (!file || !selectedSheetName || !canGenerateOutlier) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			const handle = generateOutlierReport(
				{
					fileName: file.name,
					sourceType: isExcel ? 'excel' : 'csv',
					fileBytes: file.rawContent,
					sheetName: selectedSheetName,
					title: `${file.name} — Data Outlier Analysis`,
					columns: outlierMode === 'pair' ? [] : [...outlierColumns],
					sensitivity: outlierSensitivity,
					detail: outlierDetail,
					pairs: outlierMode === 'pair' ? effectivePairs.map((p) => ({ ...p })) : [],
					pairsLog,
					groupBy:
						outlierMode === 'category'
							? { column: groupColumn, digits: groupMode === '2' || groupMode === '3' || groupMode === '4' ? Number(groupMode) : undefined, rollup: groupMode === 'auto' }
							: undefined,
					groupLog,
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString()
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			outlierResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	// -- Text Column Analysis state ----------------------------------------
	// Any column that is not numeric can be analysed. Nothing is pre-selected,
	// because the user knows which column holds the descriptions.
	let textAnalysisColumns = $state<Set<string>>(new Set());
	let textAnalysisSpelling = $state(true);
	let textAnalysisIgnore = $state('');
	let textAnalysisCloud = $state(true);
	let textAnalysisResult = $state<GenerateTextAnalysisResult | null>(null);

	function toggleTextAnalysisColumn(name: string) {
		const next = new Set(textAnalysisColumns);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		textAnalysisColumns = next;
	}

	async function generateTextAnalysis() {
		const file = workspace.file;
		if (!file || !selectedSheetName || textAnalysisColumns.size === 0) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			const handle = generateTextAnalysisReport(
				{
					fileName: file.name,
					sourceType: isExcel ? 'excel' : 'csv',
					fileBytes: file.rawContent,
					sheetName: selectedSheetName,
					title: `${file.name} — Text Column Analysis`,
					columns: [...textAnalysisColumns],
					spellingMerge: textAnalysisSpelling,
					wordCloud: textAnalysisCloud,
					ignoreWords: textAnalysisIgnore
						.split(/[,;\n]+/)
						.map((w) => w.trim())
						.filter(Boolean),
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString()
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			textAnalysisResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}
	let benfordResult = $state<GenerateBenfordResult | null>(null);

	async function generateBenford() {
		const file = workspace.file;
		if (!file || !selectedSheetName || benfordSelectionCount === 0) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			const handle = generateBenfordReport(
				{
					fileName: file.name,
					sourceType: isExcel ? 'excel' : 'csv',
					fileBytes: file.rawContent,
					sheetName: selectedSheetName,
					title: `${file.name} — Benford's Law Analysis`,
					columns: [...benfordColumns, ...benfordTextColumns],
					textColumns: [...benfordTextColumns],
					detail: benfordDetail,
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString()
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			benfordResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	let contractResult = $state<GenerateContractResult | null>(null);

	async function generateContract() {
		const file = workspace.file;
		if (!file || !contractProfile) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			// Prose notes only (cell notes belong to the spreadsheet lenses) —
			// mapped down to just { offset, body }, which is all
			// contract-report.ts's note-to-clause matcher needs.
			// One entry per thread: the top-level note, with its replies printed beneath it.
			const notes: ContractNoteInput[] = threadRoots(notesStore.notes.filter((n) => n.anchor.kind === 'prose')).map(
				({ root, replies }) => ({
					offset: (root.anchor as { offset: number }).offset,
					body: root.body,
					replies: replies.map((r) => ({ body: r.body }))
				})
			);
			const handle = generateContractReport(
				{
					fileName: file.name,
					title: `${file.name} — Contract Risk Report`,
					profile: contractProfile,
					notes,
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString(),
					fileBytes: file.rawContent
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			contractResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	// ── Playbook Search (contract lens only) ─────────────────────────────
	// Two lists typed or pasted by the user, one phrase per line. Nothing is saved between sessions.
	let playbookNotPresent = $state('');
	let playbookPresent = $state('');
	let playbookFuzziness = $state<Fuzziness>(DEFAULT_FUZZINESS);
	let playbookCharts = $state(true);
	let playbookResult = $state<GeneratePlaybookResult | null>(null);
	const playbookNotPresentCount = $derived(parsePhraseList(playbookNotPresent).length);
	const playbookPresentCount = $derived(parsePhraseList(playbookPresent).length);
	const playbookHasPhrases = $derived(playbookNotPresentCount + playbookPresentCount > 0);

	/** One entry per PDF page (page numbers kept), or a single entry for a Word or text document. */
	function playbookPages(): PageInput[] {
		const file = workspace.file;
		const pages = file?.type === 'pdf' ? (file.parsedData as { pages?: { pageNumber: number; text: string }[] })?.pages : undefined;
		if (pages && pages.length > 0) return pages.map((p) => ({ page: p.pageNumber, text: p.text }));
		return [{ page: null, text: workspace.documentText }];
	}

	/**
	 * Set when the open file has no text to search (a scanned or image-only PDF, an empty document):
	 * the Key Facts and Playbook Search cards are then locked and show this instead of their
	 * description. Undefined when there is readable text on at least one page.
	 */
	const noTextToSearch = $derived(noTextHint(workspace.file?.type, playbookPages()));

	async function generatePlaybook() {
		const file = workspace.file;
		if (!file || !playbookHasPhrases || noTextToSearch) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			const handle = generatePlaybookReport(
				{
					fileName: file.name,
					title: `${file.name} — Playbook Search`,
					pages: playbookPages(),
					notPresentText: playbookNotPresent,
					presentText: playbookPresent,
					fuzziness: playbookFuzziness,
					charts: playbookCharts,
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString(),
					fileBytes: file.rawContent
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			playbookResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	// ── Key Facts Report (document lens only) ────────────────────────────
	// Dates, money amounts, percentages and durations found by fixed patterns and shown as written.
	let keyFactKinds = $state<Set<FactKind>>(new Set(FACT_KINDS));
	let keyFactsCharts = $state(true);
	let keyFactsResult = $state<GenerateKeyFactsResult | null>(null);

	function toggleKeyFactKind(kind: FactKind) {
		const next = new Set(keyFactKinds);
		if (next.has(kind)) next.delete(kind);
		else next.add(kind);
		keyFactKinds = next;
	}

	async function generateKeyFacts() {
		const file = workspace.file;
		if (!file || keyFactKinds.size === 0 || noTextToSearch) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			const handle = generateKeyFactsReport(
				{
					fileName: file.name,
					title: `${file.name} — Key Facts Report`,
					pages: playbookPages(),
					kinds: FACT_KINDS.filter((k) => keyFactKinds.has(k)),
					charts: keyFactsCharts,
					pageSize,
					branding: workspace.reportBranding,
					header: reportHeaderOption(),
					generatedAtDisplay: new Date().toLocaleString(),
					fileBytes: file.rawContent
				},
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			keyFactsResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	let documentNotesResult = $state<GenerateDocumentNotesResult | null>(null);
	/** 'full' (default) = whole document with notes marked in place;
	 *  'excerpts' = just the notes table with surrounding-text excerpts. */
	let documentNotesMode = $state<'full' | 'excerpts'>('full');
	/** PDF full-document mode only: where each [n] tag sits horizontally.
	 *  'exact' (default) = on the spot the note was dropped;
	 *  'margin' = far left of the page at the note's height. */
	let pdfTagPlacement = $state<PdfTagPlacementMode>('exact');
	/** Full mode on a very long document can run to hundreds of pages. */
	const LARGE_DOCUMENT_CHARS = 500_000;
	/** A PDF is annotated in memory page by page; very large ones are slow and memory-hungry. */
	const LARGE_PDF_BYTES = 50 * 1024 * 1024;
	const isLargeDocument = $derived(
		workspace.file?.type === 'pdf'
			? (workspace.file.rawContent?.byteLength ?? 0) > LARGE_PDF_BYTES
			: workspace.documentText.length > LARGE_DOCUMENT_CHARS
	);

	async function generateDocumentNotes() {
		const file = workspace.file;
		if (!file || !hasDocumentNotes) return;

		phase = 'generating';
		progressStage = 'reading';
		progressProcessed = 0;
		progressTotal = 0;
		try {
			// One entry per thread: the top-level note, with its replies printed beneath it.
			const notes: DocumentNoteInput[] = threadRoots(documentProseNotes).map(({ root: n, replies }) => {
				const anchor = n.anchor as { offset: number; pdf?: DocumentNoteInput['pdf'] };
				return {
					offset: anchor.offset,
					body: n.body,
					author: n.author,
					createdAt: n.createdAt,
					createdInLens: n.createdInLens,
					pdf: anchor.pdf,
					color: n.color,
					replies: replies.map((r) => ({ body: r.body, author: r.author, createdAt: r.createdAt }))
				};
			});
			const common = {
				fileName: file.name,
				title: `${file.name} — Document Notes Report`,
				pageSize,
				branding: workspace.reportBranding,
				header: reportHeaderOption(),
				generatedAtDisplay: new Date().toLocaleString(),
				fileBytes: file.rawContent
			};
			const docText = workspace.documentText;
			let request: DocumentNotesBuildRequest;
			if (documentNotesMode === 'excerpts') {
				request = {
					...common,
					mode: 'excerpts',
					section: buildDocumentNoteSection(
						buildDocumentNoteRows(notes, docText, documentPageCount)
					)
				};
			} else if (file.type === 'pdf') {
				// Original pages + overlaid tags. Positions are resolved here on the
				// main thread (pdf.js); the worker only receives plain data. The text
				// reflow rides along as the fallback for a PDF pdf-lib can't open.
				const pdfPages = (file.parsedData as { pages?: { pageNumber: number; text: string }[] }).pages ?? [];
				const { placements } = await computePdfPlacements(
					file.rawContent,
					docText,
					notes,
					pdfPages
				);
				request = {
					...common,
					mode: 'pdf-overlay',
					tagPlacement: pdfTagPlacement,
					placements,
					noteList: buildNoteListEntries(notes),
					segments: buildDocumentSegments(docText, notes)
				};
			} else if (file.type === 'docx') {
				const images = await extractDocxImages(file.rawContent);
				request = {
					...common,
					mode: 'full',
					segments: buildDocumentSegments(docText, notes, { imageCount: images.length }),
					noteList: buildNoteListEntries(notes),
					images
				};
			} else {
				request = {
					...common,
					mode: 'full',
					segments: buildDocumentSegments(docText, notes),
					noteList: buildNoteListEntries(notes)
				};
			}

			const handle = generateDocumentNotesReport(
				request,
				(progress) => {
					progressStage = progress.stage;
					progressProcessed = progress.processed;
					progressTotal = progress.total;
				}
			);
			activeHandle = handle;
			documentNotesResult = await handle.promise;
			activeHandle = null;
			downloadPdf();
			phase = 'done';
		} catch (err) {
			activeHandle = null;
			if (phase === 'generating') {
				error = err instanceof Error ? err.message : String(err);
				phase = 'error';
			}
		}
	}

	function cancelGenerate() {
		cancelFileScan();
		activeHandle?.cancel();
		activeHandle = null;
		renderingCharts = false;
		phase =
			isVisualType
				? 'column-visual-options'
				: reportType === 'cell-commentary'
					? 'cell-commentary-options'
					: reportType === 'duplication'
						? 'duplication-options'
						: reportType === 'outlier'
							? 'outlier-options'
							: reportType === 'text-analysis'
							  ? 'text-analysis-options'
							: reportType === 'benford'
							? 'benford-options'
							: reportType === 'contract'
								? 'contract-options'
								: reportType === 'playbook-search'
									? 'playbook-search-options'
									: reportType === 'key-facts'
										? 'key-facts-options'
										: reportType === 'document-notes'
											? 'document-notes-options'
											: 'options';
	}

	function downloadPdf() {
		const bytes =
			isVisualType
				? visualResult?.pdfBytes
				: reportType === 'cell-commentary'
					? cellCommentaryResult?.pdfBytes
					: reportType === 'duplication'
						? duplicationResult?.pdfBytes
						: reportType === 'outlier'
							? outlierResult?.pdfBytes
							: reportType === 'text-analysis'
							  ? textAnalysisResult?.pdfBytes
							: reportType === 'benford'
							? benfordResult?.pdfBytes
							: reportType === 'contract'
								? contractResult?.pdfBytes
								: reportType === 'playbook-search'
									? playbookResult?.pdfBytes
									: reportType === 'key-facts'
										? keyFactsResult?.pdfBytes
										: reportType === 'document-notes'
											? documentNotesResult?.pdfBytes
											: result?.pdfBytes;
		if (!bytes) return;
		const suffix =
			isVisualType
				? (reportType === 'filtered-visual' ? 'filtered-row-visual-analysis' : 'column-visual-analysis')
				: reportType === 'cell-commentary'
					? 'cell-commentary-report'
					: reportType === 'duplication'
						? 'data-duplication-report'
						: reportType === 'outlier'
							? 'data-outlier-analysis'
							: reportType === 'text-analysis'
							  ? 'text-column-analysis'
							: reportType === 'benford'
							? 'benfords-law-analysis'
							: reportType === 'contract'
								? 'contract-risk-report'
								: reportType === 'playbook-search'
									? 'playbook-search'
									: reportType === 'key-facts'
										? 'key-facts-report'
										: reportType === 'document-notes'
											? 'document-notes-report'
											: 'summary-report';
		const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${(workspace.file?.name ?? 'report').replace(/\.[^.]+$/, '')}-${suffix}.pdf`;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	function isDismissiblePhase(p: Phase): boolean {
		return p !== 'generating';
	}
</script>

<Modal open={true} title={phase === 'auto' ? 'Automated Report Generator' : 'Generate'} onclose={isDismissiblePhase(phase) ? onclose : undefined} dismissible={isDismissiblePhase(phase)}>
	{#if fileScan}
		<div class="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="alertdialog" aria-modal="true" aria-labelledby="file-scan-title">
			<div class="w-full max-w-sm space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900">
				<h3 id="file-scan-title" class="text-sm font-semibold text-gray-900 dark:text-white">
					{fileScan.stage === 'index' ? 'Indexing the file…' : 'Finding every matching row in the file…'}
				</h3>
				<div class="h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-slate-800">
					<div class="h-full rounded-full bg-blue-500 transition-[width] duration-150" style={`width: ${Math.round(fileScan.fraction * 100)}%`}></div>
				</div>
				<div class="flex justify-end">
					<button
						onclick={cancelFileScan}
						class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
					>
						Cancel
					</button>
				</div>
			</div>
		</div>
	{/if}
	{#if filterDialog}
		<div class="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="alertdialog" aria-modal="true" aria-labelledby="filter-dialog-title">
			<div class="w-full max-w-sm space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900">
				<h3 id="filter-dialog-title" class="text-sm font-semibold text-gray-900 dark:text-white">{filterDialog.title}</h3>
				<p class="text-xs text-gray-600 dark:text-gray-300">{filterDialog.body}</p>
				<div class="flex justify-end">
					<button
						onclick={() => (filterDialog = null)}
						class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500"
					>
						OK
					</button>
				</div>
			</div>
		</div>
	{/if}
	{#if phase === 'auto'}
		<AutoReportPanel bind:state={autoState} />
	{:else if phase === 'type'}
		<div>
			<div class="-mx-2">
			{#if isTabularFile}
				<ReportOption
					kind="auto-report"
					title="Automated Report Generator"
					description="Detects which reports your data supports, shows how it read your columns, and generates the one you choose."
					onselect={() => { phase = 'auto'; }}
				/>
				<p class="px-3.5 pt-1 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">Summarize and visualize</p>
				<ReportOption
					kind="summary"
					title="Summary Report"
					description="Group rows by a column, add subtotals and a grand total, and get a KPI header with page-by-page tables."
					onselect={() => { reportType = 'summary'; phase = 'options'; }}
				/>
				<ReportOption
					kind="column-visual"
					title="Column Visual Analysis"
					description="Pick any columns and customize each chart (bar, pie, histogram or timeline), then export a compact PDF, 3 charts per page."
					onselect={() => { reportType = 'column-visual'; phase = 'column-visual-options'; }}
				/>
				<ReportOption
					kind="column-visual"
					title="Filtered Row Visual Analysis"
					description="Charts only the rows you have filtered in the spreadsheet view. Filter the rows first, then pick columns and chart styles."
					onselect={openFilteredVisual}
				/>

				<p class="px-3.5 pt-4 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">Review the data</p>
				<ReportOption
					kind="duplication"
					title="Data Duplication Report"
					description="Pick one or more columns to match on and find rows that are duplicates of each other."
					onselect={() => { reportType = 'duplication'; phase = 'duplication-options'; }}
				/>
				{#if numericHeaders.length > 0}
					<ReportOption
						kind="outlier"
						title="Data Outlier Analysis"
						description="Pick numeric columns and flag statistical outliers (IQR fence), with a summary table and optional row-level detail."
						onselect={() => { reportType = 'outlier'; phase = 'outlier-options'; }}
					/>
				{:else}
					<ReportOption
						kind="outlier"
						title="Data Outlier Analysis"
						description=""
						lockedHint="No numeric columns detected on this sheet."
					/>
				{/if}
				{#if headers.length > 0}
					<ReportOption
						kind="benford"
						title="Benford's Law Analysis"
						description="Compare how often each digit appears first in a column with the Benford pattern, and see how close the fit is. Text columns can be added too."
						onselect={() => { reportType = 'benford'; phase = 'benford-options'; }}
					/>
				{:else}
					<ReportOption
						kind="benford"
						title="Benford's Law Analysis"
						description=""
						lockedHint="No columns detected on this sheet."
					/>
				{/if}
				{#if textHeaders.length > 0}
					<ReportOption
						kind="text-analysis"
						title="Text Column Analysis"
						description="Dig into a descriptive text column: the most listed offerings, key terms and phrases, similar descriptions, entries that stand out, and spelling variants."
						onselect={() => { reportType = 'text-analysis'; phase = 'text-analysis-options'; }}
					/>
				{:else}
					<ReportOption
						kind="text-analysis"
						title="Text Column Analysis"
						description=""
						lockedHint="No text columns detected on this sheet."
					/>
				{/if}

				<p class="px-3.5 pt-4 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">Annotate the data</p>
				{#if hasCellNotes}
					<ReportOption
						kind="cell-commentary"
						title="Cell Commentary Report"
						description="Every cell, multi-cell and whole-row note you've left, with the row it sits on and the note, newest first."
						onselect={() => { reportType = 'cell-commentary'; phase = 'cell-commentary-options'; }}
					/>
				{:else}
					<ReportOption
						kind="cell-commentary"
						title="Cell Commentary Report"
						description=""
						lockedHint={'Right-click a cell and "Add note" to unlock this report.'}
					/>
				{/if}
			{/if}

			{#if isContractLens}
				{#if contractProfile}
					<ReportOption
						kind="contract"
						title="Contract Risk Report"
						description="Risk summary, every clause with its risk level, parties, key dates, and any missing standard clauses, in one shareable PDF."
						onselect={() => { reportType = 'contract'; phase = 'contract-options'; }}
					/>
				{:else}
					<ReportOption
						kind="contract"
						title="Contract Risk Report"
						description=""
						lockedHint="Finish marking clauses to unlock this report."
					/>
				{/if}
				<ReportOption
					kind="playbook-search"
					title="Playbook Search"
					description="Search the contract for your own list of phrases, with page numbers. Get alerted when an expected phrase is missing or an unwanted one appears."
					lockedHint={noTextToSearch}
					onselect={() => { reportType = 'playbook-search'; phase = 'playbook-search-options'; }}
				/>
				<ReportOption
					kind="key-facts"
					title="Key Facts Report"
					description="Every date, money amount, percentage and deadline in the document, shown as written with its page and the sentence around it."
					lockedHint={noTextToSearch}
					onselect={() => { reportType = 'key-facts'; phase = 'key-facts-options'; }}
				/>
				<ReportOption
					kind="key-dates"
					title="Key Dates Calendar"
					description="Pick the dates that matter in this contract, such as renewal and notice deadlines, and save them as a calendar file (.ics) you can open in your own calendar. You review every date first."
					lockedHint={noTextToSearch}
					onselect={() => { reportType = 'key-dates'; phase = 'key-dates-options'; }}
				/>
				{#if hasDocumentNotes}
					<ReportOption
						kind="document-notes"
						title="Document Notes Report"
						description="Your whole contract with each note marked in place, plus a list of all your notes. Or choose a short notes-and-excerpts table instead."
						onselect={() => { reportType = 'document-notes'; phase = 'document-notes-options'; }}
					/>
				{:else}
					<ReportOption
						kind="document-notes"
						title="Document Notes Report"
						description=""
						lockedHint="Turn on Notes and drop a pin to unlock this report."
					/>
				{/if}

			{/if}

			{#if isDocumentLens}
				<ReportOption
					kind="key-facts"
					title="Key Facts Report"
					description="Every date, money amount, percentage and deadline in the document, shown as written with its page and the sentence around it."
					lockedHint={noTextToSearch}
					onselect={() => { reportType = 'key-facts'; phase = 'key-facts-options'; }}
				/>
				{#if hasDocumentNotes}
					<ReportOption
						kind="document-notes"
						title="Document Notes Report"
						description="Your whole document with each note marked in place, plus a list of all your notes. Or choose a short notes-and-excerpts table instead."
						onselect={() => { reportType = 'document-notes'; phase = 'document-notes-options'; }}
					/>
				{:else}
					<ReportOption
						kind="document-notes"
						title="Document Notes Report"
						description=""
						lockedHint="Turn on Notes and drop a pin to unlock this report."
					/>
				{/if}
			{/if}
			</div>
		</div>
	{:else if phase === 'column-visual-options'}
		<div class="space-y-4">
			{#if reportType === 'filtered-visual' && filteredSelection?.status === 'ok'}
				<div class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
					<p class="font-medium">Charting only the filtered rows: {filteredSelection.selection.matched.toLocaleString()} of {filteredSelection.selection.total.toLocaleString()}</p>
					<p class="mt-0.5 break-words">{filteredSelection.description}</p>
					{#if 'truncated' in filteredSelection && filteredSelection.truncated}
						<p class="mt-0.5">Only the first {filteredSelection.kept.toLocaleString()} matching rows (in file order) will be charted.</p>
					{/if}
				</div>
			{/if}
			{#if isExcel && workbook && workbook.sheets.length > 1}
				<label class="block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Sheet</span>
					<select bind:value={selectedSheetName} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						{#each workbook.sheets as s (s.name)}
							<option value={s.name}>{s.name}</option>
						{/each}
					</select>
				</label>
			{/if}

			<div class="flex items-end gap-2">
				<label class="flex-1 block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Add a column</span>
					<select
						bind:value={visualColumnToAdd}
						onchange={() => visualColumnToAdd && addVisualColumn(visualColumnToAdd)}
						disabled={availableColumnsToAdd.length === 0}
						class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5 disabled:opacity-50"
					>
						<option value="">Choose a column…</option>
						{#each availableColumnsToAdd as c (c.name)}
							<option value={c.name}>{c.name} ({c.type})</option>
						{/each}
					</select>
				</label>
				<button
					type="button"
					onclick={addAllVisualColumns}
					disabled={availableColumnsToAdd.length === 0}
					class="rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 transition-colors hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
				>
					Add all columns{availableColumnsToAdd.length > 0 ? ` (${availableColumnsToAdd.length})` : ''}
				</button>
			</div>

			{#if visualColumns.length === 0}
				<p class="text-xs text-gray-500 dark:text-gray-400">
					No columns added yet. Pick one above to configure its chart.
				</p>
			{/if}

			{#each visualColumns as entry (entry.column)}
				<div class="rounded-xl border border-gray-200 dark:border-slate-800 p-3 space-y-2">
					<div class="flex items-center justify-between gap-2">
						<span class="font-semibold text-sm text-gray-900 dark:text-white">{entry.column}</span>
						<button
							type="button"
							onclick={() => removeVisualColumn(entry.column)}
							class="text-xs text-red-500 hover:text-red-600 dark:text-red-400 dark:hover:text-red-300"
						>
							Remove
						</button>
					</div>

					<label class="block">
						<span class="text-[11px] font-medium text-gray-600 dark:text-gray-400">Chart title</span>
						<input
							type="text"
							bind:value={entry.title}
							class="mt-0.5 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-2 py-1"
						/>
					</label>

					<div class="grid grid-cols-2 gap-2">
						<label class="block">
							<span class="text-[11px] font-medium text-gray-600 dark:text-gray-400">Chart type</span>
							<select bind:value={entry.chartType} class="mt-0.5 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-2 py-1">
								{#each availableChartTypes(entry.columnType) as t (t)}
									<option value={t}>{t}</option>
								{/each}
							</select>
						</label>
						<label class="block">
							<span class="text-[11px] font-medium text-gray-600 dark:text-gray-400">Color</span>
							<input type="color" bind:value={entry.color} class="mt-0.5 w-full h-7 rounded-lg border border-gray-300 dark:border-slate-700" />
						</label>
					</div>

					{#if entry.columnType === 'numeric'}
						<label class="block">
							<span class="text-[11px] font-medium text-gray-600 dark:text-gray-400">Bin count ({entry.binCount})</span>
							<input type="range" min="5" max="50" bind:value={entry.binCount} class="mt-0.5 w-full" />
						</label>
					{:else if entry.columnType === 'categorical' || entry.columnType === 'text'}
						<div class="grid grid-cols-2 gap-2">
							<label class="block">
								<span class="text-[11px] font-medium text-gray-600 dark:text-gray-400">Top N ({entry.topN})</span>
								<input type="range" min="3" max="25" bind:value={entry.topN} class="mt-0.5 w-full" />
							</label>
							<label class="block">
								<span class="text-[11px] font-medium text-gray-600 dark:text-gray-400">Sort</span>
								<select bind:value={entry.sort} class="mt-0.5 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-2 py-1">
									<option value="count-desc">By count</option>
									<option value="alpha-asc">Alphabetical</option>
								</select>
							</label>
						</div>
					{/if}
				</div>
			{/each}

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />
		</div>
	{:else if phase === 'cell-commentary-options'}
		<div class="space-y-4">
			{#if cellNoteSheets.length > 1}
				<label class="block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Sheet</span>
					<select bind:value={cellCommentarySheetFilter} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						<option value="all">All sheets</option>
						{#each cellNoteSheets as s (s)}
							<option value={s}>{s}</option>
						{/each}
					</select>
				</label>
			{/if}

			<p class="text-sm text-gray-600 dark:text-gray-400">
				{cellCommentaryPreviewCount.toLocaleString()} note{cellCommentaryPreviewCount === 1 ? '' : 's'}
				will be included, {cellCommentaryOrder === 'row' ? 'by row, lowest first' : 'newest first'}{cellCommentarySort === 'color' ? ', grouped by color (red, yellow, green)' : cellCommentarySort === 'author' ? ', grouped by author (A to Z)' : ''}.
			</p>
			{#if cellCommentaryUnprinted > 0}
				<p class="text-xs text-amber-700 dark:text-amber-400">
					Whole-row notes cover {cellCommentaryUnprinted.toLocaleString()} more row{cellCommentaryUnprinted === 1 ? '' : 's'} than the report prints
					(at most {ROW_NOTE_ROW_CAP.toLocaleString()}); the report will say so at the end.
				</p>
			{/if}

			<fieldset class="space-y-2">
				<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">Order</legend>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="cell-commentary-order" value="newest" bind:group={cellCommentaryOrder} class="mt-0.5" />
					<span>
						<span class="font-medium">Newest comment first</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">The most recent comment comes first.</span>
					</span>
				</label>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="cell-commentary-order" value="row" bind:group={cellCommentaryOrder} class="mt-0.5" />
					<span>
						<span class="font-medium">By row, lowest first</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">From the first commented row to the last, sheet by sheet.</span>
					</span>
				</label>
			</fieldset>

			<fieldset class="space-y-2">
				<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">Sort by</legend>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="cell-commentary-sort" value="none" bind:group={cellCommentarySort} class="mt-0.5" />
					<span>
						<span class="font-medium">None</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">Keep the order above.</span>
					</span>
				</label>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="cell-commentary-sort" value="color" bind:group={cellCommentarySort} class="mt-0.5" />
					<span>
						<span class="font-medium">Color</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">Red first, then yellow, then green. The order above applies within each color.</span>
					</span>
				</label>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="cell-commentary-sort" value="author" bind:group={cellCommentarySort} class="mt-0.5" />
					<span>
						<span class="font-medium">Author</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">A to Z. Notes with no author come last. The order above applies within each author.</span>
					</span>
				</label>
			</fieldset>

			<fieldset class="space-y-2">
				<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">Layout</legend>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="cell-commentary-layout" value="context" bind:group={cellCommentaryLayout} class="mt-0.5" />
					<span>
						<span class="font-medium">Show the whole row</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">Each commented row is shown in full, the commented cell in yellow, with the comment beneath it.</span>
					</span>
				</label>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="cell-commentary-layout" value="compact" bind:group={cellCommentaryLayout} class="mt-0.5" />
					<span>
						<span class="font-medium">Compact list</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">One line per comment: sheet, column, row, the cell and the comment.</span>
					</span>
				</label>
				{#if cellCommentaryLayout === 'context'}
					<p class="text-xs text-amber-700 dark:text-amber-400">This layout includes every value in each commented row, not only the commented cell.</p>
				{/if}
			</fieldset>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />
		</div>
	{:else if phase === 'duplication-options'}
		<div class="space-y-4">
			{#if isExcel && workbook && workbook.sheets.length > 1}
				<label class="block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Sheet</span>
					<select bind:value={selectedSheetName} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						{#each workbook.sheets as s (s.name)}
							<option value={s.name}>{s.name}</option>
						{/each}
					</select>
				</label>
			{/if}

			<div>
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Match on these columns</span>
				<div class="mt-1 space-y-1 max-h-40 overflow-y-auto rounded-lg border border-gray-200 dark:border-slate-800 p-2">
					{#each headers as h (h)}
						<label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
							<input
								type="checkbox"
								checked={duplicationKeyColumns.has(h)}
								onchange={() => toggleDuplicationKeyColumn(h)}
								class="rounded border-gray-300 dark:border-slate-700"
							/>
							<span class="truncate" title={h}>{h}</span>
						</label>
					{/each}
				</div>
				{#if duplicationKeyColumns.size === 0}
					<p class="text-xs text-amber-600 dark:text-amber-400 mt-1">Select at least one column.</p>
				{/if}
			</div>

			<div class="flex gap-4">
				<label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
					<input type="checkbox" bind:checked={duplicationCaseInsensitive} class="rounded border-gray-300 dark:border-slate-700" />
					Ignore case
				</label>
				<label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
					<input type="checkbox" bind:checked={duplicationTrimWhitespace} class="rounded border-gray-300 dark:border-slate-700" />
					Ignore extra whitespace
				</label>
			</div>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Report detail</span>
				<select bind:value={duplicationDetail} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="compact">Compact (key columns + row numbers)</option>
					<option value="full">Full row detail (every column for every duplicated row)</option>
				</select>
			</label>

			{#if duplicationKeyColumns.size > 0}
				<p class="text-sm text-gray-600 dark:text-gray-400">
					{duplicationPreview.groupCount.toLocaleString()} duplicate group{duplicationPreview.groupCount === 1 ? '' : 's'}
					found ({duplicationPreview.rowCount.toLocaleString()} row{duplicationPreview.rowCount === 1 ? '' : 's'} total).
					{#if previewIsPartial}
						<span class="block text-xs text-gray-500 dark:text-gray-400">
							Preview based on the first {previewRowCount.toLocaleString()} rows. The report covers the whole file.
						</span>
					{/if}
				</p>
			{/if}

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />
		</div>

	{:else if phase === 'outlier-options'}
		<div class="space-y-4">
			{#if isExcel && workbook && workbook.sheets.length > 1}
				<label class="block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Sheet</span>
					<select bind:value={selectedSheetName} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						{#each workbook.sheets as s (s.name)}
							<option value={s.name}>{s.name}</option>
						{/each}
					</select>
				</label>
			{/if}

			<div role="radiogroup" aria-label="What do you want to find?">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">What do you want to find?</span>
				<div class="mt-1 grid gap-2">
					{#each [
						{ id: 'column', title: 'Unusual values in a column', text: 'Compares every row with the rest of the file. Example: a loan far larger than the others.' },
						{ id: 'category', title: 'Unusual for its category', text: 'Compares each row only with rows that share a code or label. Example: jobs reported, compared within the same industry (NAICS).' },
						{ id: 'pair', title: 'Two amounts that don\'t fit together', text: 'Finds rows where two amount columns are each ordinary but odd as a pair. Example: a small loan with a huge undisbursed amount.' }
					] as m (m.id)}
						<button
							type="button"
							role="radio"
							aria-checked={outlierMode === m.id}
							onclick={() => selectOutlierMode(m.id as OutlierMode)}
							class="text-left rounded-lg border px-3 py-2 {outlierMode === m.id ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20' : 'border-gray-200 dark:border-slate-800 hover:bg-gray-50 dark:hover:bg-slate-800'}"
						>
							<span class="block text-sm font-medium text-gray-900 dark:text-gray-100">{m.title}</span>
							<span class="block text-xs text-gray-500 dark:text-gray-400">{m.text}</span>
						</button>
					{/each}
				</div>
			</div>

			{#if outlierMode === 'category'}
				<div class="space-y-2">
					<label class="block">
						<span class="text-xs font-medium text-gray-700 dark:text-gray-300">1. Which column is the category?</span>
						<select bind:value={groupColumn} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
							<option value="">Choose a column…</option>
							{#each groupChoices as h (h)}<option value={h}>{h}{detectedKinds[h] === 'code' ? ' (code)' : ''}</option>{/each}
						</select>
					</label>
					{#if groupColumn !== ''}
						<label class="block">
							<span class="text-xs font-medium text-gray-700 dark:text-gray-300">3. How finely should rows be grouped?</span>
							<select bind:value={groupMode} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
								<option value="auto">Automatic (recommended): full code, small groups merged into broader ones</option>
								<option value="2">Broad: first 2 digits</option>
								<option value="3">First 3 digits</option>
								<option value="4">First 4 digits</option>
								<option value="exact">Exact value only</option>
							</select>
						</label>
						{#if groupPreview}
							<p class="text-xs text-gray-600 dark:text-gray-400">
								{#if outlierColumns.size === 0}
									<span class="text-amber-600 dark:text-amber-400">Tick the amount you want to check below.</span>
								{:else}
									Each row's {[...outlierColumns].join(', ')} is compared only with rows that have the same {groupColumn}.
								{/if}
								{groupPreview.total.toLocaleString()} {groupMode === 'auto' ? 'distinct codes' : 'groups'} found;
								{groupPreview.big.toLocaleString()} {groupPreview.big === 1 ? 'has' : 'have'} enough rows (at least {MIN_GROUP_ROWS}) to compare.
								{#if groupPreview.small > 0}
									{#if groupMode === 'exact'}
										The {groupPreview.small.toLocaleString()} smaller ones ({groupPreview.smallRows.toLocaleString()} rows) will be counted but not judged.
									{:else if groupMode === 'auto'}
										The {groupPreview.small.toLocaleString()} smaller ones ({groupPreview.smallRows.toLocaleString()} rows) are merged into broader codes; any still too small are counted but not judged.
									{:else}
										The {groupPreview.small.toLocaleString()} smaller ones ({groupPreview.smallRows.toLocaleString()} rows) are merged into broader codes where possible.
									{/if}
								{/if}
							</p>
						{/if}
						<details>
							<summary class="text-xs text-gray-600 dark:text-gray-400 cursor-pointer">Advanced</summary>
							<label class="mt-2 flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300">
								<input type="checkbox" bind:checked={groupLog} class="mt-0.5 rounded border-gray-300 dark:border-slate-700" />
								<span>Compare ratios instead of differences (log scale)<span class="block text-gray-500 dark:text-gray-400">Recommended for amounts such as jobs or dollars, where "twice as large" matters more than "10 more". Rows with a zero, negative or blank value cannot be tested and are counted.</span></span>
							</label>
						</details>
					{/if}
				</div>
			{/if}

			{#if outlierMode === 'column' || outlierMode === 'category'}
				<div>
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">{outlierMode === 'category' ? '2. Which amount do you want to check?' : 'Which columns do you want to check?'}</span>
					<div class="mt-1 space-y-1 max-h-56 overflow-y-auto rounded-lg border border-gray-200 dark:border-slate-800 p-2">
						{#each amountHeaders as h (h)}
							<label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
								<input type="checkbox" checked={outlierColumns.has(h)} onchange={() => toggleOutlierColumn(h)} class="rounded border-gray-300 dark:border-slate-700" />
								<span class="truncate" title={h}>{h}</span>
							</label>
						{/each}
						{#if amountHeaders.length === 0}
							<p class="text-xs text-gray-500 dark:text-gray-400">No amount columns found.</p>
						{/if}
					</div>
					{#if hiddenCodeHeaders.length > 0}
						<p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
							Not offered because they look like codes, not amounts: {hiddenCodeHeaders.join(', ')}.
							<button type="button" class="underline" onclick={() => (showCodeColumns = true)}>Offer them anyway</button>
						</p>
					{:else if showCodeColumns && numericHeaders.some((h) => detectedKinds[h] === 'code')}
						<p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
							Code-like columns are shown. The size of a code means nothing.
							<button type="button" class="underline" onclick={() => (showCodeColumns = false)}>Hide them</button>
						</p>
					{/if}
				</div>
			{/if}

			{#if outlierMode === 'pair'}
				<div>
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Which two amounts?</span>
					<p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Only amount columns are offered; codes such as NAICS or ZIP are labels. Up to {MAX_OUTLIER_PAIRS} pairs.</p>
					<div class="mt-1 flex items-center gap-2">
						<select bind:value={pairY} aria-label="Column to test" class="min-w-0 flex-1 rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-2 py-1.5">
							<option value="">Column…</option>
							{#each amountHeaders as h (h)}<option value={h}>{h}</option>{/each}
						</select>
						<span class="text-xs text-gray-500 dark:text-gray-400">vs</span>
						<select bind:value={pairX} aria-label="Compared with column" class="min-w-0 flex-1 rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-2 py-1.5">
							<option value="">Column…</option>
							{#each amountHeaders as h (h)}<option value={h}>{h}</option>{/each}
						</select>
						<button type="button" onclick={addPair} disabled={!canAddPair} class="rounded-lg border border-gray-300 dark:border-slate-700 px-3 py-1.5 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
					</div>
					{#if pairX !== '' && pairX === pairY}
						<p class="text-xs text-amber-600 dark:text-amber-400 mt-1">Pick two different columns.</p>
					{:else if pairDuplicate}
						<p class="text-xs text-amber-600 dark:text-amber-400 mt-1">That pair is already added.</p>
					{:else if outlierPairs.length >= MAX_OUTLIER_PAIRS}
						<p class="text-xs text-amber-600 dark:text-amber-400 mt-1">Pair limit reached.</p>
					{/if}
					{#if canAddPair}
						<p class="text-xs text-gray-500 dark:text-gray-400 mt-1">This pair will be included: {pairY} vs {pairX}. Press Add only to include more pairs.</p>
					{/if}
					{#if effectivePairs.length > 0}
						<ul class="mt-2 space-y-1">
							{#each outlierPairs as pr, i (pr.x + '|' + pr.y)}
								<li class="flex items-center justify-between gap-2 rounded-lg border border-gray-200 dark:border-slate-800 px-2 py-1 text-xs text-gray-700 dark:text-gray-300">
									<span class="truncate" title="{pr.y} vs {pr.x}">{pr.y} vs {pr.x}</span>
									<button type="button" onclick={() => removePair(i)} aria-label="Remove pair {pr.y} vs {pr.x}" class="text-gray-400 hover:text-rose-600 px-1">✕</button>
								</li>
							{/each}
						</ul>
						<details>
							<summary class="mt-2 text-xs text-gray-600 dark:text-gray-400 cursor-pointer">Advanced</summary>
							<label class="mt-2 flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300">
								<input type="checkbox" bind:checked={pairsLog} class="mt-0.5 rounded border-gray-300 dark:border-slate-700" />
								<span>Compare ratios instead of differences (log scale)<span class="block text-gray-500 dark:text-gray-400">Best for money amounts. Rows with a zero, negative or blank value in either column cannot be tested and are counted in the report.</span></span>
							</label>
						</details>
					{/if}
				</div>
			{/if}

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">How strict?</span>
				<select bind:value={outlierSensitivity} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="standard">Standard: flag anything clearly out of the usual range</option>
					<option value="extreme">Strict: flag only extreme cases</option>
				</select>
			</label>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Report detail</span>
				<select bind:value={outlierDetail} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="summary">Summary only (counts)</option>
					<option value="summary-and-detail">Summary + every flagged row</option>
				</select>
			</label>

			{#if outlierMode === 'column' && outlierColumns.size > 0}
				<p class="text-sm text-gray-600 dark:text-gray-400">
					{outlierPreview.outlierCount.toLocaleString()} outlier{outlierPreview.outlierCount === 1 ? '' : 's'}
					found across {outlierPreview.columnCount.toLocaleString()} column{outlierPreview.columnCount === 1 ? '' : 's'}.
					{#if previewIsPartial}
						<span class="block text-xs text-gray-500 dark:text-gray-400">
							Preview based on the first {previewRowCount.toLocaleString()} rows. The report covers the whole file.
						</span>
					{/if}
				</p>
			{/if}
			{#if !canGenerateOutlier}
				<p class="text-xs text-amber-600 dark:text-amber-400">{outlierMissing}</p>
			{/if}

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />
		</div>

	{:else if phase === 'benford-options'}
		<div class="space-y-4">
			{#if isExcel && workbook && workbook.sheets.length > 1}
				<label class="block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Sheet</span>
					<select bind:value={selectedSheetName} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						{#each workbook.sheets as s (s.name)}
							<option value={s.name}>{s.name}</option>
						{/each}
					</select>
				</label>
			{/if}

			<div>
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Analyze these columns</span>
				<div class="mt-1 space-y-1 max-h-40 overflow-y-auto rounded-lg border border-gray-200 dark:border-slate-800 p-2">
					{#if numericHeaders.length === 0}
						<p class="text-xs text-gray-500 dark:text-gray-400">No numeric columns on this sheet.</p>
					{/if}
					{#each numericHeaders as h (h)}
						<label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
							<input
								type="checkbox"
								checked={benfordColumns.has(h)}
								onchange={() => toggleBenfordColumn(h)}
								class="rounded border-gray-300 dark:border-slate-700"
							/>
							<span class="truncate" title={h}>{h}</span>
						</label>
					{/each}
				</div>
				{#if textHeaders.length > 0}
					<div class="mt-3">
						<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Text columns (first number in each value)</span>
						<div class="mt-1 space-y-1 max-h-40 overflow-y-auto rounded-lg border border-gray-200 dark:border-slate-800 p-2">
							{#each textHeaders as h (h)}
								<label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
									<input
										type="checkbox"
										checked={benfordTextColumns.has(h)}
										onchange={() => toggleBenfordTextColumn(h)}
										class="rounded border-gray-300 dark:border-slate-700"
									/>
									<span class="truncate" title={h}>{h}</span>
								</label>
							{/each}
						</div>
						<p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
							Takes the first number found in each value. Identifier and code columns (zip codes,
							phone numbers, account numbers) are not expected to follow this pattern.
						</p>
					</div>
				{/if}
				{#if benfordSelectionCount === 0}
					<p class="text-xs text-amber-600 dark:text-amber-400 mt-1">Select at least one column.</p>
				{/if}
			</div>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Report detail</span>
				<select bind:value={benfordDetail} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="summary">Summary only (fit and digit table per column, a few pages)</option>
					<option value="summary-and-detail">Summary + most repeated values and sample rows</option>
				</select>
			</label>

			<p class="text-xs text-gray-500 dark:text-gray-400">
				Compares how often each digit appears first with the Benford pattern. Works best on
				amounts spanning several orders of magnitude, with at least 100 values. Columns that
				don't meet this are reported as such rather than given a fit.
			</p>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />
		</div>

	{:else if phase === 'text-analysis-options'}
		<div class="space-y-4">
			{#if isExcel && workbook && workbook.sheets.length > 1}
				<label class="block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Sheet</span>
					<select bind:value={selectedSheetName} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						{#each workbook.sheets as s (s.name)}
							<option value={s.name}>{s.name}</option>
						{/each}
					</select>
				</label>
			{/if}

			<div>
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Analyze these description columns</span>
				<div class="mt-1 space-y-1 max-h-40 overflow-y-auto rounded-lg border border-gray-200 dark:border-slate-800 p-2">
					{#each textHeaders as h (h)}
						<label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
							<input
								type="checkbox"
								checked={textAnalysisColumns.has(h)}
								onchange={() => toggleTextAnalysisColumn(h)}
								class="rounded border-gray-300 dark:border-slate-700"
							/>
							<span class="truncate" title={h}>{h}</span>
						</label>
					{/each}
				</div>
				{#if textAnalysisColumns.size === 0}
					<p class="text-xs text-amber-600 dark:text-amber-400 mt-1">Select at least one column.</p>
				{/if}
				<p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
					Each column is analysed on its own. Works best on descriptive text, from a short list of
					services to a few sentences.
				</p>
			</div>

			<label class="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300">
				<input type="checkbox" bind:checked={textAnalysisSpelling} class="mt-0.5 rounded border-gray-300 dark:border-slate-700" />
				<span>
					Count likely misspellings with the common spelling
					<span class="block text-gray-500 dark:text-gray-400">Only rare words that closely match a much more common word. Every change is listed in the report.</span>
				</span>
			</label>

			<label class="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300">
				<input type="checkbox" bind:checked={textAnalysisCloud} class="mt-0.5 rounded border-gray-300 dark:border-slate-700" />
				<span>
					Include a word cloud
					<span class="block text-gray-500 dark:text-gray-400">A picture of the key terms, sized by how many rows use each word. Skipped for columns with very few terms.</span>
				</span>
			</label>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Words to ignore (optional)</span>
				<input
					type="text"
					bind:value={textAnalysisIgnore}
					placeholder="e.g. inc, llc, services"
					class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5"
				/>
				<span class="text-xs text-gray-500 dark:text-gray-400">Separate with commas. Leaves them out of terms and phrases.</span>
			</label>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />
		</div>
	{:else if phase === 'contract-options'}
		<div class="space-y-4">
			{#if contractProfile}
				<p class="text-sm text-gray-600 dark:text-gray-400">
					{contractProfile.clauses.length.toLocaleString()} clause{contractProfile.clauses.length === 1 ? '' : 's'},
					{contractProfile.parties.length.toLocaleString()} part{contractProfile.parties.length === 1 ? 'y' : 'ies'},
					{contractProfile.dates.length.toLocaleString()} date{contractProfile.dates.length === 1 ? '' : 's'}.
				</p>
				<p class="text-sm text-gray-600 dark:text-gray-400">
					<span class="text-red-600 dark:text-red-400 font-medium">{contractProfile.riskSummary.high}</span> high ·
					<span class="text-amber-600 dark:text-amber-400 font-medium">{contractProfile.riskSummary.medium}</span> medium ·
					<span class="text-emerald-600 dark:text-emerald-400 font-medium">{contractProfile.riskSummary.low}</span> low risk.
				</p>
			{/if}

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />
		</div>
	{:else if phase === 'playbook-search-options'}
		<div class="space-y-4">
			<p class="text-sm text-gray-600 dark:text-gray-400">
				Type or paste one phrase per line. Put <span class="font-mono">|</span> between alternatives (for example <span class="font-mono">force majeure | act of god</span>). Lines that start with <span class="font-mono">#</span> are ignored.
			</p>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Alert if Not Present</span>
				<span class="block text-xs text-gray-500 dark:text-gray-400">Phrases you expect in the document. Each one that isn't found is listed.</span>
				<textarea
					bind:value={playbookNotPresent}
					rows="6"
					spellcheck="false"
					placeholder={'Governing law\nForce majeure | act of god\nLimitation of liability'}
					class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5 font-mono"
				></textarea>
				<span class="block text-xs text-gray-400 dark:text-gray-500">{playbookNotPresentCount.toLocaleString()} phrase{playbookNotPresentCount === 1 ? '' : 's'} (up to {MAX_PHRASES.toLocaleString()})</span>
			</label>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Alert if Present</span>
				<span class="block text-xs text-gray-500 dark:text-gray-400">Phrases you don't want to see. Each one that is found is listed with its page.</span>
				<textarea
					bind:value={playbookPresent}
					rows="6"
					spellcheck="false"
					placeholder={'Unlimited liability\nSummary judgment\nAutomatically renews'}
					class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5 font-mono"
				></textarea>
				<span class="block text-xs text-gray-400 dark:text-gray-500">{playbookPresentCount.toLocaleString()} phrase{playbookPresentCount === 1 ? '' : 's'} (up to {MAX_PHRASES.toLocaleString()})</span>
			</label>

			<fieldset class="space-y-1.5">
				<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">Matching</legend>
				{#each FUZZINESS_LEVELS as level (level)}
					<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
						<input type="radio" name="playbook-fuzziness" value={level} bind:group={playbookFuzziness} class="mt-1" />
						<span>
							<span class="font-medium">{FUZZINESS_LABELS[level]}{level === DEFAULT_FUZZINESS ? ' (recommended)' : ''}</span>
							<span class="block text-xs text-gray-500 dark:text-gray-400">{FUZZINESS_HELP[level]}</span>
						</span>
					</label>
				{/each}
			</fieldset>

			<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
				<input type="checkbox" bind:checked={playbookCharts} class="mt-1 rounded border-gray-300 dark:border-slate-700" />
				<span>
					<span class="font-medium">Include charts</span>
					<span class="block text-xs text-gray-500 dark:text-gray-400">The results at a glance, and the pages with the most flagged hits.</span>
				</span>
			</label>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />

			<p class="text-xs text-gray-500 dark:text-gray-400">
				Your lists stay in this window and are not saved or sent anywhere. An alert is a prompt for you to check the document, not a finding.
			</p>
		</div>
	{:else if phase === 'key-facts-options'}
		<div class="space-y-4">
			<fieldset class="space-y-1.5">
				<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">What to look for</legend>
				{#each FACT_KINDS as kind (kind)}
					<label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
						<input type="checkbox" checked={keyFactKinds.has(kind)} onchange={() => toggleKeyFactKind(kind)} class="rounded border-gray-300 dark:border-slate-700" />
						<span>{FACT_LABELS[kind]}</span>
					</label>
				{/each}
				{#if keyFactKinds.size === 0}
					<p class="text-xs text-amber-700 dark:text-amber-300">Choose at least one.</p>
				{/if}
			</fieldset>

			<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
				<input type="checkbox" bind:checked={keyFactsCharts} class="mt-1 rounded border-gray-300 dark:border-slate-700" />
				<span>
					<span class="font-medium">Include charts</span>
					<span class="block text-xs text-gray-500 dark:text-gray-400">Facts by kind, and the pages with the most facts.</span>
				</span>
			</label>

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />

			<p class="text-xs text-gray-500 dark:text-gray-400">
				Found by pattern matching and shown exactly as written, with the page and the sentence around each one. Dates are not converted; a date written as numbers such as 03/04/2026 is marked when it could be read two ways. Check each item against the page.
			</p>
		</div>
	{:else if phase === 'key-dates-options'}
		<KeyDatesPanel pages={playbookPages()} lensDates={contractProfile?.dates ?? []} documentName={workspace.file?.name ?? 'contract'} />
	{:else if phase === 'document-notes-options'}
		<div class="space-y-4">
			<fieldset class="space-y-2">
				<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">Report content</legend>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="document-notes-mode" value="full" bind:group={documentNotesMode} class="mt-1" />
					<span>
						<span class="font-medium">Full document with notes highlighted</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">
							The whole document, with a yellow [n] tag at each note and every note listed in
							full at the end.
							{#if workspace.file?.type === 'pdf'}
								Your original pages are kept exactly as they are, with the tags drawn on top;
								choose below whether each tag sits in the page margin or on the exact spot.
							{:else if workspace.file?.type === 'docx'}
								Rebuilt as text with the document's images in place — other formatting
								(fonts, tables, columns) isn't preserved.
							{:else if workspace.file?.type === 'md'}
								Rebuilt as plain text — Markdown formatting isn't rendered and linked images
								aren't included.
							{:else}
								Rebuilt as plain text.
							{/if}
						</span>
					</span>
				</label>
				<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
					<input type="radio" name="document-notes-mode" value="excerpts" bind:group={documentNotesMode} class="mt-1" />
					<span>
						<span class="font-medium">Notes with excerpts only</span>
						<span class="block text-xs text-gray-500 dark:text-gray-400">
							A short table: each note with a snippet of the surrounding text, in reading order.
						</span>
					</span>
				</label>
			</fieldset>

			{#if documentNotesMode === 'full' && workspace.file?.type === 'pdf'}
				<fieldset class="space-y-2">
					<legend class="text-xs font-medium text-gray-700 dark:text-gray-300">Tag position</legend>
					<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
						<input type="radio" name="pdf-tag-placement" value="exact" bind:group={pdfTagPlacement} class="mt-1" />
						<span>
							<span class="font-medium">Exact position</span>
							<span class="block text-xs text-gray-500 dark:text-gray-400">
								Each tag sits on the spot where you dropped the note, and may cover the content
								underneath. A note with no saved spot is placed as near as the app can tell, at
								the left edge of its page.
							</span>
						</span>
					</label>
					<label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
						<input type="radio" name="pdf-tag-placement" value="margin" bind:group={pdfTagPlacement} class="mt-1" />
						<span>
							<span class="font-medium">Far left of the page</span>
							<span class="block text-xs text-gray-500 dark:text-gray-400">
								Each tag sits at the left edge of its page, level with the note, clear of the
								content on most pages. Use this if tags covering the page content is a problem.
							</span>
						</span>
					</label>
				</fieldset>
			{/if}

			<p class="text-sm text-gray-600 dark:text-gray-400">
				{documentProseNotes.length.toLocaleString()} note{documentProseNotes.length === 1 ? '' : 's'}
				will be included. Tags and the notes list use the same numbers as the pins on screen.
				{#if documentNotesMode === 'excerpts' && documentPageCount !== null}
					Page numbers are approximate — matching the proportional position
					used by the viewer's note pins.
				{/if}
			</p>
			{#if documentNotesMode === 'full' && isLargeDocument}
				<p class="text-xs text-amber-600 dark:text-amber-400">
					{#if workspace.file?.type === 'pdf'}
						⚠ This PDF is very large (over 50 MB) — annotating it uses a lot of memory and may be
						slow or fail; if it does, a text-only copy is produced instead.
					{:else}
						⚠ This is a long document ({workspace.documentText.length.toLocaleString()} characters) —
						the report may run to hundreds of pages and take a while to build.
					{/if}
				</p>
			{/if}

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
				<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value="Letter">Letter</option>
					<option value="A4">A4</option>
				</select>
			</label>

			<ReportHeaderOptions />
			<BrandingCheckbox />
		</div>
	{:else if phase === 'options'}
		<div class="space-y-4">
			{#if isExcel && workbook && workbook.sheets.length > 1}
				<label class="block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Sheet</span>
					<select bind:value={selectedSheetName} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						{#each workbook.sheets as s (s.name)}
							<option value={s.name}>{s.name}</option>
						{/each}
					</select>
				</label>
			{/if}

			<label class="block">
				<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Group by</span>
				<select bind:value={groupByColumn} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
					<option value={null}>No grouping (all rows in one group)</option>
					{#each headers as h (h)}
						<option value={h}>{h}</option>
					{/each}
				</select>
			</label>

			{#if isHugeCsv}
				<p class="text-xs text-amber-600 dark:text-amber-400">
					⚠ This file has about {csvTotalRows.toLocaleString()} rows. Totals cover every row, but detail pages are limited to the first {CSV_DETAIL_ROW_LIMIT.toLocaleString()}. Building a very large report can take a while.
				</p>
			{/if}

			{#if manyGroupsWarning}
				<p class="text-xs text-amber-600 dark:text-amber-400">
					⚠ This would create {groupCountPreview.toLocaleString()} groups, which is a lot — consider a different column.
				</p>
			{/if}

			{#if numericHeaders.length > 0}
				<div>
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Column aggregation</span>
					<div class="mt-1 space-y-1 max-h-40 overflow-y-auto rounded-lg border border-gray-200 dark:border-slate-800 p-2">
						{#each numericHeaders as h (h)}
							<div class="flex items-center justify-between gap-2 text-xs">
								<span class="truncate text-gray-700 dark:text-gray-300" title={h}>{h}</span>
								<select bind:value={aggregations[h]} class="rounded border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-1 py-0.5">
									<option value="sum">Sum</option>
									<option value="average">Average</option>
									<option value="none">None</option>
								</select>
							</div>
						{/each}
					</div>
				</div>
			{/if}

			<div class="flex gap-2">
				<label class="flex-1 block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Sort</span>
					<select bind:value={sortBy} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						<option value="group-key">Group name</option>
						<option value="row-count">Row count</option>
						<option value="column-subtotal">Column subtotal</option>
					</select>
				</label>
				{#if sortBy === 'column-subtotal'}
					<label class="flex-1 block">
						<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Column</span>
						<select bind:value={sortColumn} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
							{#each numericHeaders as h (h)}
								<option value={h}>{h}</option>
							{/each}
						</select>
					</label>
				{/if}
				<label class="flex-1 block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Direction</span>
					<select bind:value={sortDirection} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						<option value="asc">Ascending</option>
						<option value="desc">Descending</option>
					</select>
				</label>
			</div>

			<div class="flex gap-2">
				<label class="flex-1 block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Detail</span>
					<select bind:value={detail} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						<option value="summary-and-detail">Summary + detail</option>
						<option value="summary">Summary only</option>
					</select>
				</label>
				<label class="flex-1 block">
					<span class="text-xs font-medium text-gray-700 dark:text-gray-300">Page size</span>
					<select bind:value={pageSize} class="mt-1 w-full rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm px-2 py-1.5">
						<option value="Letter">Letter</option>
						<option value="A4">A4</option>
					</select>
				</label>
		</div>

		<ReportHeaderOptions />
		<BrandingCheckbox />

			</div>
	{:else if phase === 'generating'}
		<div class="flex flex-col items-center justify-center gap-4 py-10 text-center">
			<div class="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 dark:border-slate-700 border-t-blue-500"></div>
			{#if renderingCharts}
				<p class="text-sm text-gray-500 dark:text-gray-400">
					Rendering chart {renderedCount} of {renderTotal}…
				</p>
				<div class="w-full max-w-xs h-1.5 rounded-full bg-gray-200 dark:bg-slate-800 overflow-hidden">
					<div
						class="h-full rounded-full bg-blue-500 transition-[width] duration-150"
						style={`width: ${renderTotal > 0 ? Math.round((renderedCount / renderTotal) * 100) : 0}%`}
					></div>
				</div>
			{:else}
				<p class="text-sm text-gray-500 dark:text-gray-400">{progressLabel}</p>
				{#if progressPercent !== null}
					<div class="w-full max-w-xs h-1.5 rounded-full bg-gray-200 dark:bg-slate-800 overflow-hidden">
						<div
							class="h-full rounded-full bg-blue-500 transition-[width] duration-150"
							style={`width: ${progressPercent}%`}
						></div>
					</div>
				{/if}
			{/if}
			<p class="text-xs text-gray-400 dark:text-gray-500">Large sheets can take several seconds to build.</p>
			<button
				onclick={cancelGenerate}
				class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
			>
				Cancel
			</button>
		</div>
	{:else if phase === 'error'}
		<div class="space-y-4 py-4">
			<p class="text-sm text-red-600 dark:text-red-300">{error}</p>
			<button
				onclick={
					isVisualType
						? generateColumnVisual
						: reportType === 'cell-commentary'
							? generateCellCommentary
							: reportType === 'duplication'
								? generateDuplication
								: reportType === 'outlier'
									? generateOutlier
									: reportType === 'text-analysis'
									  ? generateTextAnalysis
									: reportType === 'benford'
									? generateBenford
									: reportType === 'contract'
										? generateContract
										: reportType === 'playbook-search'
											? generatePlaybook
											: reportType === 'key-facts'
												? generateKeyFacts
												: reportType === 'document-notes'
													? generateDocumentNotes
													: generate
				}
				class="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-200 dark:bg-slate-800 dark:text-gray-200 dark:hover:bg-slate-700"
			>
				Try again
			</button>
		</div>
	{:else if phase === 'done'}
		<div class="flex flex-col items-center justify-center gap-3 py-8 text-center">
			<div class="flex h-12 w-12 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/40 text-2xl">✓</div>
			<p class="text-sm font-medium text-gray-900 dark:text-white">Your report is downloading.</p>
			{#if duplicationResult && reportType === 'duplication'}
				<p class="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
					{duplicationResult.groupCount.toLocaleString()} duplicate group{duplicationResult.groupCount === 1 ? '' : 's'}
					({duplicationResult.duplicateRowCount.toLocaleString()} row{duplicationResult.duplicateRowCount === 1 ? '' : 's'}).
				</p>
			{/if}
			{#if outlierResult && reportType === 'outlier'}
				<p class="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
					{outlierResult.totalOutlierCount.toLocaleString()} outlier{outlierResult.totalOutlierCount === 1 ? '' : 's'}
					found across {outlierResult.columnsAnalyzed.toLocaleString()} column{outlierResult.columnsAnalyzed === 1 ? '' : 's'}.
				</p>
			{/if}
			{#if benfordResult && reportType === 'benford'}
				<p class="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
					{benfordResult.columnsTested.toLocaleString()} of {benfordResult.columnsAnalyzed.toLocaleString()}
					column{benfordResult.columnsAnalyzed === 1 ? '' : 's'} could be compared with the Benford pattern.
				</p>
			{/if}
			{#if benfordResult && reportType === 'benford' && benfordResult.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{benfordResult.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were
					replaced with "?" — likely a non-Latin script this report doesn't yet support.
				</p>
			{/if}
			{#if textAnalysisResult && reportType === 'text-analysis'}
				<p class="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
					{textAnalysisResult.descriptionsAnalyzed.toLocaleString()} description{textAnalysisResult.descriptionsAnalyzed === 1 ? '' : 's'}
					analysed across {textAnalysisResult.columnsAnalyzed.toLocaleString()} column{textAnalysisResult.columnsAnalyzed === 1 ? '' : 's'}.
				</p>
			{/if}
			{#if textAnalysisResult && reportType === 'text-analysis' && textAnalysisResult.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{textAnalysisResult.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were
					replaced with "?" — likely a non-Latin script this report doesn't yet support.
				</p>
			{/if}
			{#if contractResult && reportType === 'contract'}
				<p class="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
					{contractResult.clauseCount.toLocaleString()} clause{contractResult.clauseCount === 1 ? '' : 's'} included.
				</p>
			{/if}
			{#if documentNotesResult && reportType === 'document-notes'}
				<p class="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
					{documentProseNotes.length.toLocaleString()} note{documentProseNotes.length === 1 ? '' : 's'} included.
				</p>
				{#if documentNotesResult.fallback === 'reflow'}
					<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
						This PDF couldn't be annotated directly (it may be encrypted or damaged), so the
						report is a text-only copy with your notes marked — the original pages and images
						aren't included.
					</p>
				{/if}
			{/if}
			{#if result && !isVisualType && reportType !== 'cell-commentary' && reportType !== 'duplication' && reportType !== 'outlier' && reportType !== 'benford' && reportType !== 'contract' && reportType !== 'document-notes' && result.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{result.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were replaced
					with "?" — likely a non-Latin script (e.g. Japanese, Arabic) this report doesn't yet support.
				</p>
			{/if}
			{#if visualResult && isVisualType && visualResult.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{visualResult.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were replaced
					with "?" — likely a non-Latin script this report doesn't yet support.
				</p>
			{/if}
			{#if cellCommentaryResult && reportType === 'cell-commentary' && cellCommentaryResult.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{cellCommentaryResult.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were
					replaced with "?" — likely a non-Latin script this report doesn't yet support.
				</p>
			{/if}
			{#if documentNotesResult && reportType === 'document-notes' && documentNotesResult.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{documentNotesResult.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were
					replaced with "?" — likely a non-Latin script this report doesn't yet support.
				</p>
			{/if}
			{#if duplicationResult && reportType === 'duplication' && duplicationResult.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{duplicationResult.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were
					replaced with "?" — likely a non-Latin script this report doesn't yet support.
				</p>
			{/if}
			{#if outlierResult && reportType === 'outlier' && outlierResult.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{outlierResult.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were
					replaced with "?" — likely a non-Latin script this report doesn't yet support.
				</p>
			{/if}
			{#if contractResult && reportType === 'contract' && contractResult.replacedCharacterCount > 0}
				<p class="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
					{contractResult.replacedCharacterCount.toLocaleString()} character(s) could not be displayed and were
					replaced with "?" — likely a non-Latin script this report doesn't yet support.
				</p>
			{/if}
			{#if result && !isVisualType && reportType !== 'cell-commentary' && reportType !== 'duplication' && reportType !== 'outlier' && reportType !== 'benford' && reportType !== 'contract'}
				{#each result.warnings as w (w)}
					<p class="text-xs text-gray-500 dark:text-gray-400 max-w-sm">⚠ {w}</p>
				{/each}
			{/if}
		</div>
	{/if}

	{#snippet footer()}
		{#if phase === 'auto'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={autoState.generate}
					disabled={!autoState.canGenerate || autoState.generating}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					{autoState.generating ? 'Generating...' : 'Generate'}
				</button>
			</div>
		{:else if phase === 'column-visual-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateColumnVisual}
					disabled={visualColumns.length === 0}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'cell-commentary-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateCellCommentary}
					disabled={cellCommentaryPreviewCount === 0}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'duplication-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateDuplication}
					disabled={duplicationKeyColumns.size === 0}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'outlier-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateOutlier}
					disabled={!canGenerateOutlier}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'benford-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateBenford}
					disabled={benfordSelectionCount === 0}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'text-analysis-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateTextAnalysis}
					disabled={textAnalysisColumns.size === 0}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'contract-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateContract}
					disabled={!contractProfile}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'playbook-search-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generatePlaybook}
					disabled={!playbookHasPhrases}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'key-facts-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateKeyFacts}
					disabled={keyFactKinds.size === 0}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'key-dates-options'}
			<div class="flex justify-start gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
			</div>
		{:else if phase === 'document-notes-options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button
					onclick={generateDocumentNotes}
					disabled={!hasDocumentNotes}
					class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					Generate
				</button>
			</div>
		{:else if phase === 'options'}
			<div class="flex justify-between gap-2">
				<button onclick={() => (phase = 'type')} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Back
				</button>
				<button onclick={generate} class="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-green-500">
					Generate
				</button>
			</div>
		{:else if phase === 'done'}
			<div class="flex justify-end gap-2">
				<button onclick={downloadPdf} class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
					Download again
				</button>
				<button onclick={onclose} class="rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-600">
					Done
				</button>
			</div>
		{/if}
	{/snippet}
</Modal>
