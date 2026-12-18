/**
 * src/lib/report/report-worker.ts — off-main-thread Summary Report builder.
 *
 * Mirrors excel.worker.ts's protocol shape. Takes the ORIGINAL file bytes
 * (not the possibly-capped MAX_DISPLAY_ROWS display buffer) and re-parses
 * them here with SheetJS (`cellNF: true, cellDates: true`) so totals cover
 * every row the source file actually has (req. #4) — this worker never
 * reads from the app's display buffer at all.
 *
 * Protocol:
 *   main → worker : { type: 'build', id, request: ReportBuildRequest }
 *   worker → main : { type: 'progress', id, stage, processed, total }
 *                   { type: 'done', id, pdfBytes, replacedCharacterCount, landscape, groupCount, warnings }
 *                   { type: 'error', id, message }
 *
 * `xlsx`, `pdf-lib`, and `@pdf-lib/fontkit` are all imported dynamically so
 * none of them land in the main bundle.
 */

import { buildSummaryReport, type SortOption, type ReportDetail, type ColumnAggSpec, type ParsedRow } from './summary-report.js';
import { adaptExcelCell, adaptCsvCell, columnLooksLikeDate, type Xlsxish } from './report-cells.js';
import { readCsvRows, CSV_DETAIL_ROW_LIMIT } from './csv-stream.js';
import { reportDisclaimer } from './disclaimer.js';
import type { ReportHeader } from './report-header.js';
import { countSectionNotes } from './cell-commentary-report.js';
import { buildSettingsLines, buildKpiLines, buildGroupSummarySection, buildDetailSection, type FormatTotalFn } from './report-pdf-input.js';
import { findDuplicateGroups, buildDuplicationSection, type DuplicationDetail } from './duplication-report.js';
import {
	findOutliers,
	buildOutlierSections,
	type OutlierSensitivity,
	type OutlierReportDetail
} from './outlier-report.js';
import { findPairOutliers, type ColumnPair } from './pair-outliers.js';
import { buildPairSections } from './pair-sections.js';
import { findGroupOutliers, MIN_GROUP_ROWS, type GroupSpec } from './group-outliers.js';
import { buildGroupSections, describeGroup } from './group-sections.js';
import {
	analyzeBenford,
	buildBenfordSections,
	buildBenfordVisuals,
	BENFORD_METHOD_LINES,
	BENFORD_TEXT_CAUTION,
	type BenfordReportDetail
} from './benford-report.js';
import { analyzeTextColumn } from './text-analysis.js';
import {
	buildTextAnalysisSections,
	buildTextAnalysisKpis,
	buildTextAnalysisWarnings,
	buildTextAnalysisVisuals,
	TEXT_ANALYSIS_METHOD_LINES,
	type ColumnAnalysis
} from './text-analysis-report.js';
import {
	buildReportPdf,
	buildColumnVisualPdf,
	buildDocumentNotesPdf,
	buildPdfNotesOverlay,
	type ReportPdfInput,
	type ReportTableSection,
	type ColumnVisualInput,
	type DocumentSegment,
	type DocumentImage,
	type PdfTagPlacement,
	type PdfTagPlacementMode,
	type NoteListEntry
} from './pdf-writer.js';
import {
	buildContractSettingsLines,
	buildContractKpiLines,
	buildContractWarnings,
	buildContractSections,
	matchNotesToClauses,
	type ContractNoteInput
} from './contract-report.js';
import type { ContractProfile } from '$lib/lenses/contract/types.js';
import { parsePhraseList, searchPlaybook, type Fuzziness, type PageInput } from './playbook-search.js';
import {
	buildPlaybookSettingsLines,
	buildPlaybookKpiLines,
	buildPlaybookWarnings,
	buildPlaybookSections
} from './playbook-search-report.js';
import { extractKeyFacts, type FactKind } from './key-facts.js';
import { buildKeyFactsVisuals } from './key-facts-visuals.js';
import { buildPlaybookVisuals } from './playbook-search-visuals.js';
import {
	buildKeyFactsSettingsLines,
	buildKeyFactsKpiLines,
	buildKeyFactsWarnings,
	buildKeyFactsSections
} from './key-facts-report.js';

// Fonts are bundled static assets — resolved to their final hashed URL at
// build time via Vite's `?url` import, then fetched (works identically in
// dev and prod, and inside a module Worker).
// eslint-disable-next-line import/no-unresolved
import notoRegularUrl from './fonts/NotoSans-Regular.ttf?url';
// eslint-disable-next-line import/no-unresolved
import notoBoldUrl from './fonts/NotoSans-Bold.ttf?url';

export interface ReportBuildRequest {
	fileName: string;
	/** 'excel' re-parses with SheetJS; 'csv' re-parses with PapaParse. */
	sourceType: 'excel' | 'csv';
	/** Original, uncapped file bytes — see the module doc comment. */
	fileBytes: ArrayBuffer;
	/** Which worksheet tab to report on (ignored for CSV, which has one). */
	sheetName?: string;
	title: string;
	groupByColumn: string | null;
	columnAggregations: ColumnAggSpec[];
	sort: SortOption | null;
	sortDescription: string;
	detail: ReportDetail;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
}

export interface ReportBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	landscape: boolean;
	groupCount: number;
	warnings: string[];
	sha256Full: string;
}

/**
 * Request for the "Column Visual Analysis" report. Unlike
 * {@link ReportBuildRequest}, the chart images are ALREADY rendered
 * (column-chart-renderer.ts does that on the main thread, where vega-embed
 * can mount a real DOM) — this worker only lays out + draws + saves the PDF,
 * same division of labor as the Summary Report's worker-side PDF assembly.
 */
export interface ColumnVisualBuildRequest {
	fileName: string;
	title: string;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
	/** Original, uncapped file bytes — used only for the SHA-256 footer hash. */
	fileBytes: ArrayBuffer;
	columns: ColumnVisualInput[];
	/** Short paragraphs under the title, e.g. which filtered rows were charted. */
	notes?: string[];
}

export interface ColumnVisualBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	sha256Full: string;
}

/**
 * Request for "Cell Commentary Report". The caller (generate-report.ts)
 * has already built the table rows via cell-commentary-report.ts's pure
 * helpers (cheap — no DOM, no Worker needed for that part); this worker
 * only lays out, draws, and saves the PDF, same division of labor as the
 * other two report types.
 */
export interface CellCommentaryBuildRequest {
	fileName: string;
	title: string;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
	/** Original, uncapped file bytes — used only for the SHA-256 footer hash. */
	fileBytes: ArrayBuffer;
	section: ReportTableSection;
}

export interface CellCommentaryBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	sha256Full: string;
}

/**
 * Request for the "Data Duplication Report". Unlike the other two
 * post-processing reports, this one needs the ORIGINAL full row set (not a
 * pre-built section) — duplicate detection must run over every row the
 * source file actually has, so this worker re-parses the file itself via
 * the same reparseSource()/buildRows() pipeline the Summary Report uses.
 */
export interface DuplicationBuildRequest {
	fileName: string;
	/** 'excel' re-parses with SheetJS; 'csv' re-parses with PapaParse. */
	sourceType: 'excel' | 'csv';
	/** Original, uncapped file bytes — see the module doc comment. */
	fileBytes: ArrayBuffer;
	/** Which worksheet tab to report on (ignored for CSV, which has one). */
	sheetName?: string;
	title: string;
	/** Columns whose values together form the duplicate-match key (checked
	 *  via checkboxes in the modal — at least one required). */
	keyColumns: string[];
	caseInsensitive: boolean;
	trimWhitespace: boolean;
	detail: DuplicationDetail;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
}

export interface DuplicationBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	groupCount: number;
	duplicateRowCount: number;
	sha256Full: string;
}

/**
 * Request for the "Data Outlier Analysis" report. Same re-parse-the-ORIGINAL-
 * file division of labor as the Duplication Report — outlier detection must
 * see every row, not a capped display buffer.
 */
export interface OutlierBuildRequest {
	fileName: string;
	/** 'excel' re-parses with SheetJS; 'csv' re-parses with PapaParse. */
	sourceType: 'excel' | 'csv';
	/** Original, uncapped file bytes — see the module doc comment. */
	fileBytes: ArrayBuffer;
	/** Which worksheet tab to report on (ignored for CSV, which has one). */
	sheetName?: string;
	title: string;
	/** Numeric columns to analyze (checked via checkboxes in the modal —
	 *  at least one required). */
	columns: string[];
	sensitivity: OutlierSensitivity;
	detail: OutlierReportDetail;
	/** Linked-column pairs to test together (Y against X); at most MAX_OUTLIER_PAIRS. Omitted = none. */
	pairs?: ColumnPair[];
	/** Fit pairs on log10 values (default true) — right for skewed money columns. */
	pairsLog?: boolean;
	/** Judge each selected column only against rows with the same label in this column (a code or
	 *  category, never an amount) instead of against the whole file. Omitted = whole file. */
	groupBy?: GroupSpec;
	/** Compare categories on log10 values (default true) — right for skewed amounts. */
	groupLog?: boolean;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
}

export interface OutlierBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	columnsAnalyzed: number;
	totalOutlierCount: number;
	sha256Full: string;
}

/** Request for the "Text Column Analysis" report (same re-parse division of labor as Outlier). */
export interface TextAnalysisBuildRequest {
	fileName: string;
	sourceType: 'excel' | 'csv';
	fileBytes: ArrayBuffer;
	sheetName?: string;
	title: string;
	/** Description columns to analyse (at least one), each analysed on its own. */
	columns: string[];
	/** Count rare misspellings with a much more common close spelling (default true). */
	spellingMerge?: boolean;
	/** Extra words to leave out of terms and phrases. */
	ignoreWords?: string[];
	/** Draw a word cloud of the key terms for each column (default: no). */
	wordCloud?: boolean;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
}

export interface TextAnalysisBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	columnsAnalyzed: number;
	descriptionsAnalyzed: number;
	sha256Full: string;
}

/** Request for the "Benford's Law Analysis" report (same re-parse division of labor as Outlier). */
export interface BenfordBuildRequest {
	fileName: string;
	sourceType: 'excel' | 'csv';
	fileBytes: ArrayBuffer;
	sheetName?: string;
	title: string;
	/** Subset of `columns` read as text: the first number in each value is used. */
	textColumns?: string[];
	/** Columns to test (at least one): numeric ones, plus any text columns the user opted into. */
	columns: string[];
	detail: BenfordReportDetail;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
}

export interface BenfordBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	columnsAnalyzed: number;
	/** Columns that received a fit label (the rest were too small or unsuited). */
	columnsTested: number;
	sha256Full: string;
}

/**
 * Request for the "Contract Risk Report". Unlike the spreadsheet reports,
 * there is no file to re-parse — `profile` is the already-computed
 * {@link ContractProfile} (same object ContractSidebar.svelte renders
 * live), and `fileBytes` is used only for the footer's SHA-256 hash, same
 * role it plays in ColumnVisualBuildRequest/CellCommentaryBuildRequest.
 */
export interface ContractBuildRequest {
	fileName: string;
	title: string;
	profile: ContractProfile;
	/** Prose notes the user left on this contract — rendered inline under
	 *  the clause each one is anchored to (see contract-report.ts). */
	notes: ContractNoteInput[];
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
	/** Original file bytes — used only for the SHA-256 footer hash. */
	fileBytes: ArrayBuffer;
}

export interface ContractBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	clauseCount: number;
	sha256Full: string;
}

/**
 * Request for the "Playbook Search" report (contract lens). The document text comes from the open
 * file (one entry per PDF page, or one entry for a Word/text file); the two phrase lists are the raw
 * text the user typed, parsed here. `fileBytes` is used only for the footer's SHA-256 hash.
 */
export interface PlaybookBuildRequest {
	fileName: string;
	title: string;
	pages: PageInput[];
	/** "Alert if Not Present" box, one phrase per line. */
	notPresentText: string;
	/** "Alert if Present" box, one phrase per line. */
	presentText: string;
	fuzziness: Fuzziness;
	/** Draw the charts (default true). */
	charts?: boolean;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
	fileBytes: ArrayBuffer;
}

export interface PlaybookBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	/** Expected phrases not found (alerts, not present). */
	notPresentAlerts: number;
	/** Flagged phrases that were found (alerts, present). */
	presentAlerts: number;
	sha256Full: string;
}

/**
 * Request for the "Key Facts Report" (document lens). The document text comes from the open file
 * (one entry per PDF page, or one for a Word/text file). `fileBytes` is used only for the SHA-256.
 */
export interface KeyFactsBuildRequest {
	fileName: string;
	title: string;
	pages: PageInput[];
	/** Which kinds of fact to look for. */
	kinds: FactKind[];
	/** Draw the charts (default true). */
	charts?: boolean;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
	fileBytes: ArrayBuffer;
}

export interface KeyFactsBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	/** Total facts found, across the chosen kinds. */
	factCount: number;
	sha256Full: string;
}

/**
 * Request for the "Document Notes Report" (txt/md/docx/non-contract PDF).
 * Same division of labor as CellCommentaryBuildRequest: the caller
 * (generate-report.ts, invoked from GenerateReportModal.svelte) has already
 * built the table section via document-notes-report.ts's pure helpers — this
 * worker only lays out, draws, and saves the PDF.
 */
interface DocumentNotesRequestBase {
	fileName: string;
	title: string;
	pageSize: 'Letter' | 'A4';
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Header block at the top of page 1: the logo (the user's, else Cesvu's) and the report name. Omitted = none. */
	header?: ReportHeader;
	generatedAtDisplay: string;
	/** Original, uncapped file bytes — used only for the SHA-256 footer hash. */
	fileBytes: ArrayBuffer;
}

/** Excerpts mode: just the notes table (Excerpt + Note), pre-built by the caller. */
export interface DocumentNotesExcerptsRequest extends DocumentNotesRequestBase {
	mode: 'excerpts';
	section: ReportTableSection;
}

/**
 * Full-document mode (the default): the whole document with a yellow [n] tag
 * at each note's pin position, then the notes listed in full. `segments`
 * (text runs + markers) and `noteList` are pre-built by the caller via
 * document-notes-report.ts's pure helpers.
 */
export interface DocumentNotesFullRequest extends DocumentNotesRequestBase {
	mode: 'full';
	segments: DocumentSegment[];
	noteList: NoteListEntry[];
	/** DOCX: images referenced by `image` segments, in order. */
	images?: DocumentImage[];
}

/**
 * Full-document mode for a PDF: the ORIGINAL pages (`fileBytes`) with yellow
 * tags drawn at `placements`, plus appended notes pages. `segments` is the
 * text-reflow equivalent, used only if the source PDF can't be opened (e.g.
 * encrypted) — the result then reports `fallback: 'reflow'`.
 */
export interface DocumentNotesPdfOverlayRequest extends DocumentNotesRequestBase {
	mode: 'pdf-overlay';
	/** 'margin' (default): tags sit in the page's left margin at the note's
	 *  height. 'exact': tags sit on the spot the note was dropped. */
	tagPlacement?: PdfTagPlacementMode;
	placements: PdfTagPlacement[];
	noteList: NoteListEntry[];
	segments: DocumentSegment[];
}

export type DocumentNotesBuildRequest =
	| DocumentNotesExcerptsRequest
	| DocumentNotesFullRequest
	| DocumentNotesPdfOverlayRequest;

export interface DocumentNotesBuildResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	sha256Full: string;
	/** Set when the PDF overlay couldn't be used and the text reflow was produced instead. */
	fallback?: 'reflow';
}

/** Build stage reported to the caller — drives the modal's progress UI. */
export type ReportBuildStage = 'reading' | 'preparing' | 'grouping' | 'drawing' | 'saving';

export interface ReportProgress {
	stage: ReportBuildStage;
	/** Items processed so far within this stage, when known. */
	processed: number;
	/** Total items in this stage, when known (0 if indeterminate). */
	total: number;
}

/** Yield to the event loop so a queued progress postMessage can flush. */
function yieldToEventLoop(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Rows processed between progress reports / yield points in buildRows(). */
const ROW_YIELD_INTERVAL = 2_000;

/** SHA-256 hex digest of the ORIGINAL file bytes (req. #5), lowercase. */
async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

async function fetchFontBytes(url: string): Promise<ArrayBuffer> {
	const res = await fetch(url);
	if (!res.ok) throw new Error('Could not load the report font (' + res.status + ')');
	return res.arrayBuffer();
}

interface ParsedSheet {
	headers: string[];
	/** Excel only: raw SheetJS cells per header, used for date detection + .w/.z. */
	xlsxCells?: Record<string, Xlsxish>[];
	/** CSV only: plain string cells per header. */
	csvCells?: Record<string, string>[];
	/** CSV only: rows already adapted by the streaming reader (preferred over csvCells). */
	csvRows?: ParsedRow[];
}

/** What a CSV report actually reads, so the streaming reader can skip the rest. */
interface CsvNeeds {
	columns?: string[];
	allColumnsRowLimit?: number;
	displayColumns?: string[];
}

/** Turn low-level failures (out of memory, string too long) into advice a person can act on. */
export function describeBuildError(err: unknown): string {
	const message = err instanceof Error ? err.message : String(err);
	if (
		err instanceof RangeError ||
		/allocation failed|out of memory|invalid (string|array) length|Array buffer/i.test(message)
	) {
		return 'This file is too large to build this report in the browser. Try "Summary only" detail, fewer columns, or a smaller file.';
	}
	return message;
}

/** The slice of a build request reparseSource() actually needs — shared
 *  structurally by ReportBuildRequest and DuplicationBuildRequest so both
 *  report types can re-parse the original file the same way. */
interface ReparseSourceRequest {
	sourceType: 'excel' | 'csv';
	fileBytes: ArrayBuffer;
	sheetName?: string;
}

/** Re-parse the ORIGINAL file bytes (never the app's capped display buffer). */
async function reparseSource(
	request: ReparseSourceRequest,
	needs: CsvNeeds = {},
	onReadProgress?: (processedMb: number, totalMb: number) => void
): Promise<ParsedSheet> {
	if (request.sourceType === 'csv') {
		// Streamed in chunks and built straight into typed rows: the whole file is
		// never one string and there is no second per-row copy (RESULT_CODE_HUNG on ~1M rows).
		const { headers, rows } = await readCsvRows(request.fileBytes, {
			...needs,
			onProgress: (bytes, total) =>
				onReadProgress?.(Math.ceil(bytes / 1048576), Math.ceil(total / 1048576))
		});
		return { headers, csvRows: rows };
	}

	const XLSX = await import('xlsx');
	const wb = XLSX.read(new Uint8Array(request.fileBytes), {
		type: 'array',
		cellNF: true,
		cellDates: true
	});
	const sheetName = request.sheetName && wb.SheetNames.includes(request.sheetName)
		? request.sheetName
		: wb.SheetNames[0];
	const ws = wb.Sheets[sheetName];
	const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false });
	const headerRow = (matrix[0] as unknown[]) ?? [];
	const headers = headerRow.map((h, i) => {
		const s = h === null || h === undefined ? '' : String(h).trim();
		return s !== '' ? s : `Column ${i + 1}`;
	});

	const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
	const dataRowCount = matrix.length - 1;
	const xlsxCells: Record<string, Xlsxish>[] = Array.from({ length: dataRowCount }, () => ({}));
	if (range) {
		for (const addr of Object.keys(ws)) {
			if (addr.charCodeAt(0) === 0x21 /* '!' */) continue;
			const { r, c } = XLSX.utils.decode_cell(addr);
			const dataRowIndex = r - (range.s.r + 1);
			if (dataRowIndex < 0 || dataRowIndex >= dataRowCount) continue;
			const colIndex = c - range.s.c;
			const header = headers[colIndex];
			if (header === undefined) continue;
			xlsxCells[dataRowIndex][header] = ws[addr] as Xlsxish;
		}
	}

	return { headers, xlsxCells };
}

/**
 * Build one ParsedRow per data row, keyed by header.
 *
 * Async + yields every ROW_YIELD_INTERVAL rows so a large sheet (tens of
 * thousands of rows) doesn't run as one uninterrupted synchronous loop —
 * without the yield, any 'preparing' progress message queued here would sit
 * unflushed until the WHOLE loop finished, same issue as the PDF draw loop.
 */
async function buildRows(
	sheet: ParsedSheet,
	onProgress?: (processed: number, total: number) => void
): Promise<ParsedRow[]> {
	if (sheet.csvRows) {
		onProgress?.(sheet.csvRows.length, sheet.csvRows.length);
		return sheet.csvRows;
	}
	const isCsv = Boolean(sheet.csvCells);
	const cells = (sheet.csvCells ?? sheet.xlsxCells ?? []) as (Record<string, Xlsxish | string>)[];
	const total = cells.length;
	const rows: ParsedRow[] = new Array(total);

	for (let i = 0; i < total; i++) {
		const raw = cells[i];
		const row: ParsedRow = {};
		for (const h of sheet.headers) {
			row[h] = isCsv ? adaptCsvCell(raw[h] as string | undefined) : adaptExcelCell(raw[h] as Xlsxish | undefined);
		}
		rows[i] = row;

		if ((i + 1) % ROW_YIELD_INTERVAL === 0) {
			onProgress?.(i + 1, total);
			await yieldToEventLoop();
		}
	}
	onProgress?.(total, total);
	return rows;
}

/** Column-by-column date detection (Excel only — CSV has no format codes). */
async function detectDateColumns(sheet: ParsedSheet): Promise<string[]> {
	if (!sheet.xlsxCells) return [];
	const XLSX = await import('xlsx');
	const isDateFormat = (z: string) => XLSX.SSF.is_date(z);
	return sheet.headers.filter((h) =>
		columnLooksLikeDate(sheet.xlsxCells!.map((row) => row[h]), isDateFormat)
	);
}

/** Format a raw total using the column's most common SheetJS format (Excel), or toLocaleString (CSV). */
function makeFormatTotal(sheet: ParsedSheet, XLSX: typeof import('xlsx') | null): FormatTotalFn {
	const formatByColumn = new Map<string, string>();
	if (sheet.xlsxCells && XLSX) {
		for (const h of sheet.headers) {
			const freq = new Map<string, number>();
			for (const row of sheet.xlsxCells) {
				const z = row[h]?.z;
				if (z) freq.set(z, (freq.get(z) ?? 0) + 1);
			}
			const best = [...freq.entries()].sort((a, b) => b[1] - a[1])[0];
			if (best) formatByColumn.set(h, best[0]);
		}
	}
	return (column, value) => {
		const z = formatByColumn.get(column);
		if (z && XLSX) {
			try {
				return XLSX.SSF.format(z, value);
			} catch {
				// Fall through to the locale fallback below on any format-string error.
			}
		}
		return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
	};
}

/**
 * The full build pipeline, callable directly by tests without a Worker.
 *
 * `fontBytesOverride` lets tests supply font bytes read from disk (`fetch()`
 * can't resolve Vite's `?url`-emitted paths outside a browser/Worker) —
 * production code never passes it, so the real build always goes through
 * `fetch()` against the bundled, hashed font URLs.
 */
export async function buildReport(
	request: ReportBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<ReportBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const [sheet, sha256Full] = await Promise.all([
		reparseSource(request, {
			columns: [
				...(request.groupByColumn ? [request.groupByColumn] : []),
				...request.columnAggregations.filter((s) => s.aggregation !== 'none').map((s) => s.column)
			],
			allColumnsRowLimit: request.detail === 'summary-and-detail' ? CSV_DETAIL_ROW_LIMIT : 0,
			displayColumns: request.groupByColumn ? [request.groupByColumn] : []
		}, (mb, total) => onProgress?.({ stage: 'reading', processed: mb, total })),
		sha256Hex(request.fileBytes)
	]);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const rows = await buildRows(sheet, (processed, total) =>
		onProgress?.({ stage: 'preparing', processed, total })
	);
	const dateColumns = await detectDateColumns(sheet);
	// Date columns are never aggregated (req. #5) — strip them from whatever
	// the caller sent, even if the UI pre-filled a (now-stale) choice.
	const columnAggregations = request.columnAggregations.filter(
		(spec) => !dateColumns.includes(spec.column)
	);

	onProgress?.({ stage: 'grouping', processed: 0, total: 0 });
	const report = buildSummaryReport({
		headers: sheet.headers,
		rows,
		groupByColumn: request.groupByColumn,
		columnAggregations,
		dateColumns,
		sort: request.sort,
		detail: request.detail
	});

	const detailCapped = Boolean(sheet.csvRows) && request.detail === 'summary-and-detail' && rows.length > CSV_DETAIL_ROW_LIMIT;
	if (detailCapped) {
		report.warnings.push(
			`Detail pages show the first ${CSV_DETAIL_ROW_LIMIT.toLocaleString()} of ${rows.length.toLocaleString()} rows; the summary and totals cover every row.`
		);
	}
	const XLSX = sheet.xlsxCells ? await import('xlsx') : null;
	const formatTotal = makeFormatTotal(sheet, XLSX);
	const aggregatedColumns = columnAggregations
		.filter((s) => s.aggregation !== 'none')
		.map((s) => s.column);

	const settingsLines = buildSettingsLines({
		sheetName: request.sheetName,
		groupByColumn: request.groupByColumn,
		columnAggregations,
		sortDescription: request.sortDescription,
		detail: request.detail,
		pageSize: request.pageSize,
		groupCount: report.groupCount,
		sha256Full
	});
	const kpiLines = buildKpiLines(report, formatTotal, (ms) => new Date(ms).toLocaleDateString());

	const sections: ReportTableSection[] = [
		buildGroupSummarySection(report, aggregatedColumns, formatTotal)
	];
	if (request.detail === 'summary-and-detail') {
		const cellsForRow = (row: ParsedRow) => sheet.headers.map((h) => row[h]?.display ?? '');
		const detailRowSet = detailCapped ? new Set(rows.slice(0, CSV_DETAIL_ROW_LIMIT)) : null;
		const detailReport = detailRowSet
			? { ...report, groups: report.groups.map((g) => ({ ...g, rows: g.rows.filter((r) => detailRowSet.has(r)) })) }
			: report;
		sections.push(
			buildDetailSection(
				detailReport,
				sheet.headers,
				aggregatedColumns,
				formatTotal,
				cellsForRow,
				request.groupByColumn !== null
			)
		);
	}

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([
				fetchFontBytes(notoRegularUrl),
				fetchFontBytes(notoBoldUrl)
			]);
			return { regular, bold };
		})());

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		disclaimer: reportDisclaimer('general'),
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines,
		kpiLines,
		warnings: report.warnings,
		pageSize: request.pageSize,
		sections
	};

	const { bytes, replacedCharacterCount, landscape } = await buildReportPdf(
		pdfInput,
		{ regular: regularBytes, bold: boldBytes },
		(drawn, total) => {
			// The final drawing callback (drawn === total) fires right before
			// pdf-writer.ts calls doc.save() internally — report the 'saving'
			// stage THEN, rather than after buildReportPdf already resolved
			// (which would mean reporting "saving" once saving is finished).
			if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
			else onProgress?.({ stage: 'drawing', processed: drawn, total });
		}
	);

	return {
		pdfBytes: bytes,
		replacedCharacterCount,
		landscape,
		groupCount: report.groupCount,
		warnings: report.warnings,
		sha256Full
	};
}

/**
 * Build pipeline for the "Column Visual Analysis" report. Pre-rendered chart
 * PNGs + stat summaries are already in `request.columns` (produced on the
 * main thread by column-chart-renderer.ts) — this function's only job is
 * the SHA-256 hash + handing everything to pdf-writer.ts's image-grid layout,
 * same 'drawing'/'saving' progress stages as the Summary Report.
 */
export async function buildColumnVisualReport(
	request: ColumnVisualBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<ColumnVisualBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const sha256Full = await sha256Hex(request.fileBytes);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([
				fetchFontBytes(notoRegularUrl),
				fetchFontBytes(notoBoldUrl)
			]);
			return { regular, bold };
		})());

	const { bytes, replacedCharacterCount } = await buildColumnVisualPdf(
		{
			title: request.title,
			branding: request.branding,
			header: request.header,
			fileName: request.fileName,
			generatedAtDisplay: request.generatedAtDisplay,
			sha256Full,
			disclaimer: reportDisclaimer('general'),
			pageSize: request.pageSize,
			notes: request.notes,
			columns: request.columns
		},
		{ regular: regularBytes, bold: boldBytes },
		(drawn, total) => {
			if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
			else onProgress?.({ stage: 'drawing', processed: drawn, total });
		}
	);

	return { pdfBytes: bytes, replacedCharacterCount, sha256Full };
}

/**
 * Build pipeline for "Cell Commentary Report". The table section
 * (Sheet/Column/Row/Cell Content/Note, newest-first) is already built by
 * the caller via cell-commentary-report.ts's pure helpers — this function
 * just hashes the file, wraps it as a single-section ReportPdfInput, and
 * draws it with the same table renderer the Summary Report uses.
 */
export async function buildCellCommentaryReport(
	request: CellCommentaryBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<CellCommentaryBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const sha256Full = await sha256Hex(request.fileBytes);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([
				fetchFontBytes(notoRegularUrl),
				fetchFontBytes(notoBoldUrl)
			]);
			return { regular, bold };
		})());

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: [`Notes: ${countSectionNotes(request.section).toLocaleString()}`, `SHA-256: ${sha256Full}`],
		kpiLines: [],
		warnings: [],
		pageSize: request.pageSize,
		sections: [request.section]
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(
		pdfInput,
		{ regular: regularBytes, bold: boldBytes },
		(drawn, total) => {
			if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
			else onProgress?.({ stage: 'drawing', processed: drawn, total });
		}
	);

	return { pdfBytes: bytes, replacedCharacterCount, sha256Full };
}

/**
 * Build pipeline for the "Data Duplication Report". Re-parses the ORIGINAL
 * file (same reparseSource()/buildRows() pipeline as the Summary Report —
 * duplicate detection must see every row, not a capped display buffer),
 * runs findDuplicateGroups() over the checked key columns, and draws the
 * resulting section with the same table renderer the other reports use.
 */
export async function buildDuplicationReport(
	request: DuplicationBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<DuplicationBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const [sheet, sha256Full] = await Promise.all([
		reparseSource(request, {
			columns: request.keyColumns,
			allColumnsRowLimit: request.detail === 'full' ? CSV_DETAIL_ROW_LIMIT + 1 : 0
		}, (mb, total) => onProgress?.({ stage: 'reading', processed: mb, total })),
		sha256Hex(request.fileBytes)
	]);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const rows = await buildRows(sheet, (processed, total) =>
		onProgress?.({ stage: 'preparing', processed, total })
	);

	const detailDowngraded = request.detail === 'full' && Boolean(sheet.csvRows) && rows.length > CSV_DETAIL_ROW_LIMIT;
	const effectiveDetail: DuplicationDetail = detailDowngraded ? 'compact' : request.detail;
	onProgress?.({ stage: 'grouping', processed: 0, total: 0 });
	const groups = findDuplicateGroups(rows, request.keyColumns, {
		caseInsensitive: request.caseInsensitive,
		trimWhitespace: request.trimWhitespace
	});
	const duplicateRowCount = groups.reduce((sum, g) => sum + g.rowCount, 0);
	const section = buildDuplicationSection(groups, request.keyColumns, sheet.headers, effectiveDetail);

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([
				fetchFontBytes(notoRegularUrl),
				fetchFontBytes(notoBoldUrl)
			]);
			return { regular, bold };
		})());

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		disclaimer: reportDisclaimer('general'),
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: [
			`Key columns: ${request.keyColumns.join(', ')}`,
			`Match: ${request.caseInsensitive ? 'case-insensitive' : 'case-sensitive'}, ${request.trimWhitespace ? 'whitespace-normalized' : 'exact whitespace'}`,
			`Detail: ${effectiveDetail === 'full' ? 'Full row detail' : 'Compact'}`,
			`SHA-256: ${sha256Full}`
		],
		kpiLines: [
			`Duplicate groups: ${groups.length.toLocaleString()}`,
			`Duplicate rows: ${duplicateRowCount.toLocaleString()}`
		],
		warnings: [
			...(groups.length === 0 ? ['No duplicate groups were found for the selected key column(s).'] : []),
			...(detailDowngraded
				? [`Full row detail is limited to files of ${CSV_DETAIL_ROW_LIMIT.toLocaleString()} rows or fewer; this report uses the compact layout.`]
				: [])
		],
		pageSize: request.pageSize,
		sections: [section]
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(
		pdfInput,
		{ regular: regularBytes, bold: boldBytes },
		(drawn, total) => {
			if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
			else onProgress?.({ stage: 'drawing', processed: drawn, total });
		}
	);

	return { pdfBytes: bytes, replacedCharacterCount, groupCount: groups.length, duplicateRowCount, sha256Full };
}

/**
 * Build pipeline for the "Data Outlier Analysis" report. Re-parses the
 * ORIGINAL file (same reparseSource()/buildRows() pipeline as the Summary
 * and Duplication reports — outlier detection must see every row), runs
 * findOutliers() over the checked numeric columns, and draws the resulting
 * sections with the same table renderer the other reports use.
 */
export async function buildOutlierReport(
	request: OutlierBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<OutlierBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const [sheet, sha256Full] = await Promise.all([
		reparseSource(request, { columns: [...new Set([...request.columns, ...(request.groupBy ? [request.groupBy.column] : []), ...(request.pairs ?? []).flatMap((p) => [p.x, p.y])])] }, (mb, total) => onProgress?.({ stage: 'reading', processed: mb, total })),
		sha256Hex(request.fileBytes)
	]);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const rows = await buildRows(sheet, (processed, total) =>
		onProgress?.({ stage: 'preparing', processed, total })
	);

	onProgress?.({ stage: 'grouping', processed: 0, total: 0 });
	const grouped = request.groupBy && request.columns.length > 0
		? findGroupOutliers(rows, request.columns, request.groupBy, request.sensitivity, request.groupLog !== false)
		: null;
	const analysis = findOutliers(rows, grouped ? [] : request.columns, request.sensitivity);
	const pairAnalysis = findPairOutliers(rows, request.pairs ?? [], request.sensitivity, request.pairsLog !== false);
	const hasColumns = request.columns.length > 0 && !grouped;
	const columnsMode = hasColumns || (!grouped && (request.pairs ?? []).length === 0);
	const sections = [...(columnsMode ? buildOutlierSections(analysis, request.detail) : []), ...(grouped ? buildGroupSections(grouped, request.detail) : []), ...buildPairSections(pairAnalysis, request.detail)];
	const skippedPairs = pairAnalysis.pairs.filter((p) => p.skippedReason);

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([
				fetchFontBytes(notoRegularUrl),
				fetchFontBytes(notoBoldUrl)
			]);
			return { regular, bold };
		})());

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		disclaimer: reportDisclaimer('general'),
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: [
			...(hasColumns ? [`Columns analyzed: ${request.columns.join(', ')}`] : []),
			...(grouped ? [`Compared within categories of: ${describeGroup(grouped)}`, `Columns analyzed: ${request.columns.join(', ')}${request.groupLog !== false ? ' (log scale)' : ''}`] : []),
			...(pairAnalysis.pairs.length > 0
				? [`Linked columns: ${pairAnalysis.pairs.map((p) => `${p.y} vs ${p.x}`).join('; ')}${request.pairsLog !== false ? ' (log scale)' : ''}`]
				: []),
			`Sensitivity: ${request.sensitivity === 'extreme' ? 'Extreme (3x IQR)' : 'Standard (1.5x IQR)'}`,
			`Detail: ${request.detail === 'summary-and-detail' ? 'Summary + detail rows' : 'Summary only'}`,
			`SHA-256: ${sha256Full}`
		],
		kpiLines: [
			...(hasColumns
				? [
						`Columns with outliers: ${analysis.columnSummaries.filter((s) => s.outlierCount > 0).length.toLocaleString()}`,
						`Total outliers: ${analysis.totalOutlierCount.toLocaleString()}`
					]
				: []),
			...(grouped ? [`Unusual rows within their category: ${grouped.totalFlagged.toLocaleString()}`] : []),
			...(pairAnalysis.pairs.length > 0
				? [`Unusual rows in linked columns: ${pairAnalysis.totalFlagged.toLocaleString()}`]
				: [])
		],
		visuals: (() => {
			const scatters = pairAnalysis.pairs.flatMap((p) => (p.scatter ? [p.scatter] : []));
			return scatters.length > 0 ? { scatters } : undefined;
		})(),
		warnings: [
			...(columnsMode && analysis.totalOutlierCount === 0
				? ['No outliers were found for the selected column(s).']
				: []),
			...(grouped && grouped.totalFlagged === 0 ? ['No rows were unusual compared with their own category.'] : []),
			...(grouped && grouped.columns.some((c) => c.unjudged > 0)
				? [`Some rows sit in a category with fewer than ${MIN_GROUP_ROWS} rows. They are counted but not judged.`]
				: []),
			...skippedPairs.map((p) => `Linked columns ${p.y} vs ${p.x} were not analysed: ${p.skippedReason}`),
			...(pairAnalysis.pairs.length > skippedPairs.length && pairAnalysis.totalFlagged === 0
				? ['No unusual rows were found in the linked columns.']
				: []),
			...(analysis.details.length < analysis.totalOutlierCount
				? [
						`Showing ${analysis.details.length.toLocaleString()} of ${analysis.totalOutlierCount.toLocaleString()} outliers in the detail table — refine the column selection or sensitivity to see fewer, more targeted results.`
					]
				: [])
		],
		pageSize: request.pageSize,
		sections
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(
		pdfInput,
		{ regular: regularBytes, bold: boldBytes },
		(drawn, total) => {
			if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
			else onProgress?.({ stage: 'drawing', processed: drawn, total });
		}
	);

	return {
		pdfBytes: bytes,
		replacedCharacterCount,
		columnsAnalyzed: analysis.columnSummaries.length,
		totalOutlierCount: analysis.totalOutlierCount,
		sha256Full
	};
}

/**
 * Build pipeline for the "Text Column Analysis" report. Re-parses the ORIGINAL file
 * (every row), analyses each checked description column on its own, and draws
 * the sections with the shared table renderer. No charts yet: tables only.
 */
export async function buildTextAnalysisReport(
	request: TextAnalysisBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<TextAnalysisBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const [sheet, sha256Full] = await Promise.all([reparseSource(request, { columns: request.columns }, (mb, total) => onProgress?.({ stage: 'reading', processed: mb, total })), sha256Hex(request.fileBytes)]);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const rows = await buildRows(sheet, (processed, total) =>
		onProgress?.({ stage: 'preparing', processed, total })
	);

	onProgress?.({ stage: 'grouping', processed: 0, total: 0 });
	const results: ColumnAnalysis[] = [];
	for (const column of request.columns) {
		const values = rows.map((r) => (r[column]?.isBlank ? '' : (r[column]?.display ?? '')));
		results.push({
			column,
			analysis: analyzeTextColumn(values, {
				spellingMerge: request.spellingMerge,
				ignoreWords: request.ignoreWords
			})
		});
		await yieldToEventLoop();
	}
	const sections = buildTextAnalysisSections(results);

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([fetchFontBytes(notoRegularUrl), fetchFontBytes(notoBoldUrl)]);
			return { regular, bold };
		})());

	const ignored = request.ignoreWords?.filter((w) => w.trim() !== '') ?? [];
	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		disclaimer: reportDisclaimer('text'),
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: [
			`Columns analyzed: ${request.columns.join(', ')}`,
			`Spelling variants: ${request.spellingMerge === false ? 'not merged' : 'rare misspellings counted with a much more common close spelling (listed in the report)'}`,
			...(ignored.length > 0 ? [`Words ignored: ${ignored.join(', ')}`] : []),
			...(request.wordCloud === true ? ['Word cloud: included (word size = rows using the word)'] : []),
			...TEXT_ANALYSIS_METHOD_LINES,
			`SHA-256: ${sha256Full}`
		],
		kpiLines: buildTextAnalysisKpis(results),
		warnings: buildTextAnalysisWarnings(results),
		flowSections: true,
		visuals: request.wordCloud === true ? buildTextAnalysisVisuals(results) : undefined,
		pageSize: request.pageSize,
		sections
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(
		pdfInput,
		{ regular: regularBytes, bold: boldBytes },
		(drawn, total) => {
			if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
			else onProgress?.({ stage: 'drawing', processed: drawn, total });
		}
	);

	return {
		pdfBytes: bytes,
		replacedCharacterCount,
		columnsAnalyzed: results.length,
		descriptionsAnalyzed: results.reduce((n, r) => n + r.analysis.filled, 0),
		sha256Full
	};
}

/**
 * Build pipeline for the "Benford's Law Analysis" report. Re-parses the
 * ORIGINAL file (every row, like the Outlier report), runs the first-digit
 * test over the checked columns and draws the sections with the shared
 * table renderer.
 */
export async function buildBenfordReport(
	request: BenfordBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<BenfordBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const [sheet, sha256Full] = await Promise.all([
		reparseSource(request, { columns: [...request.columns, ...(request.textColumns ?? [])] }, (mb, total) => onProgress?.({ stage: 'reading', processed: mb, total })),
		sha256Hex(request.fileBytes)
	]);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const rows = await buildRows(sheet, (processed, total) =>
		onProgress?.({ stage: 'preparing', processed, total })
	);

	onProgress?.({ stage: 'grouping', processed: 0, total: 0 });
	const analysis = analyzeBenford(rows, request.columns, new Set(request.textColumns ?? []));
	const sections = buildBenfordSections(analysis, request.detail);
	const visuals = buildBenfordVisuals(analysis);
	const tested = analysis.columns.filter((c) => c.status === 'ok').length;

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([
				fetchFontBytes(notoRegularUrl),
				fetchFontBytes(notoBoldUrl)
			]);
			return { regular, bold };
		})());

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		disclaimer: reportDisclaimer('benford'),
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: [
			`Columns analyzed: ${request.columns.join(', ')}`,
			`Detail: ${request.detail === 'summary-and-detail' ? 'Summary + most repeated values and sample rows' : 'Summary only'}`,
			...BENFORD_METHOD_LINES,
			...((request.textColumns?.length ?? 0) > 0 ? [BENFORD_TEXT_CAUTION] : []),
			`SHA-256: ${sha256Full}`
		],
		kpiLines: [
			`Columns tested: ${tested.toLocaleString()} of ${analysis.columns.length.toLocaleString()}`
		],
		warnings: [],
		pageSize: request.pageSize,
		sections,
		visuals
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(
		pdfInput,
		{ regular: regularBytes, bold: boldBytes },
		(drawn, total) => {
			if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
			else onProgress?.({ stage: 'drawing', processed: drawn, total });
		}
	);

	return {
		pdfBytes: bytes,
		replacedCharacterCount,
		columnsAnalyzed: analysis.columns.length,
		columnsTested: tested,
		sha256Full
	};
}

/**
 * Build pipeline for the "Contract Risk Report". The profile is already
 * fully computed (no re-parse, no classifier calls) — this function just
 * hashes the file, builds the table sections via contract-report.ts's pure
 * helpers, and draws them with the same table renderer the other reports
 * use (including the per-cell risk coloring on the Clauses table).
 */
export async function buildContractReport(
	request: ContractBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<ContractBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const sha256Full = await sha256Hex(request.fileBytes);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([
				fetchFontBytes(notoRegularUrl),
				fetchFontBytes(notoBoldUrl)
			]);
			return { regular, bold };
		})());

	const profile = request.profile;
	const notes = request.notes ?? [];
	const sections = buildContractSections(profile, notes);
	const { unmatched } = matchNotesToClauses(profile.clauses, notes);

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		disclaimer: reportDisclaimer('general'),
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: buildContractSettingsLines({
			clauseCount: profile.clauses.length,
			partyCount: profile.parties.length,
			dateCount: profile.dates.length,
			noteCount: notes.length,
			pageSize: request.pageSize,
			sha256Full
		}),
		kpiLines: buildContractKpiLines(profile),
		warnings: buildContractWarnings(profile, unmatched.length),
		pageSize: request.pageSize,
		sections
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(
		pdfInput,
		{ regular: regularBytes, bold: boldBytes },
		(drawn, total) => {
			if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
			else onProgress?.({ stage: 'drawing', processed: drawn, total });
		}
	);

	return { pdfBytes: bytes, replacedCharacterCount, clauseCount: profile.clauses.length, sha256Full };
}

/**
 * Build pipeline for the "Playbook Search" report. Parses the two phrase lists, searches the
 * document text, builds the tables and draws them with the same renderer as the other reports.
 */
export async function buildPlaybookReport(
	request: PlaybookBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<PlaybookBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const sha256Full = await sha256Hex(request.fileBytes);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([fetchFontBytes(notoRegularUrl), fetchFontBytes(notoBoldUrl)]);
			return { regular, bold };
		})());

	onProgress?.({ stage: 'preparing', processed: 0, total: 0 });
	await yieldToEventLoop();
	const notPresent = parsePhraseList(request.notPresentText);
	const present = parsePhraseList(request.presentText);
	const result = searchPlaybook(request.pages, notPresent, present, request.fuzziness);
	const sections = buildPlaybookSections(result);

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		disclaimer: reportDisclaimer('general'),
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: buildPlaybookSettingsLines({
			fuzziness: request.fuzziness,
			notPresentCount: notPresent.length,
			presentCount: present.length,
			pageCount: result.pageCount,
			pagesWithText: result.pagesWithText,
			pageSize: request.pageSize,
			sha256Full
		}),
		kpiLines: buildPlaybookKpiLines(result),
		warnings: buildPlaybookWarnings(result),
		pageSize: request.pageSize,
		visuals: request.charts === false ? undefined : buildPlaybookVisuals(result),
		sections,
		flowSections: true
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(pdfInput, { regular: regularBytes, bold: boldBytes }, (drawn, total) => {
		if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
		else onProgress?.({ stage: 'drawing', processed: drawn, total });
	});

	return {
		pdfBytes: bytes,
		replacedCharacterCount,
		notPresentAlerts: result.notPresent.filter((p) => p.status !== 'present').length,
		presentAlerts: result.present.filter((p) => p.status === 'present').length,
		sha256Full
	};
}

/**
 * Build pipeline for the "Key Facts Report": find dates, amounts, percentages and durations in the
 * document text, build one table per kind and draw them with the same renderer as the others.
 */
export async function buildKeyFactsReport(
	request: KeyFactsBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<KeyFactsBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const sha256Full = await sha256Hex(request.fileBytes);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([fetchFontBytes(notoRegularUrl), fetchFontBytes(notoBoldUrl)]);
			return { regular, bold };
		})());

	onProgress?.({ stage: 'preparing', processed: 0, total: 0 });
	await yieldToEventLoop();
	const result = extractKeyFacts(request.pages, request.kinds);

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		disclaimer: reportDisclaimer('general'),
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: buildKeyFactsSettingsLines({
			kinds: result.kinds.map((k) => k.kind),
			pageCount: result.pageCount,
			pagesWithText: result.pagesWithText,
			pageSize: request.pageSize,
			sha256Full
		}),
		kpiLines: buildKeyFactsKpiLines(result),
		warnings: buildKeyFactsWarnings(result),
		pageSize: request.pageSize,
		visuals: request.charts === false ? undefined : buildKeyFactsVisuals(result),
		sections: buildKeyFactsSections(result.kinds),
		flowSections: true
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(pdfInput, { regular: regularBytes, bold: boldBytes }, (drawn, total) => {
		if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
		else onProgress?.({ stage: 'drawing', processed: drawn, total });
	});

	return {
		pdfBytes: bytes,
		replacedCharacterCount,
		factCount: result.kinds.reduce((sum, k) => sum + k.total, 0),
		sha256Full
	};
}

/**
 * Build pipeline for the "Document Notes Report". The table section
 * (Page/Excerpt/Note, in reading order) is already built by the caller via
 * document-notes-report.ts's pure helpers — this function just hashes the
 * file, wraps it as a single-section ReportPdfInput, and draws it with the
 * same table renderer the Cell Commentary Report uses.
 */
export async function buildDocumentNotesReport(
	request: DocumentNotesBuildRequest,
	fontBytesOverride?: { regular: ArrayBuffer; bold: ArrayBuffer },
	onProgress?: (progress: ReportProgress) => void
): Promise<DocumentNotesBuildResult> {
	onProgress?.({ stage: 'reading', processed: 0, total: 0 });
	const sha256Full = await sha256Hex(request.fileBytes);
	onProgress?.({ stage: 'reading', processed: 1, total: 1 });

	const { regular: regularBytes, bold: boldBytes } =
		fontBytesOverride ??
		(await (async () => {
			const [regular, bold] = await Promise.all([
				fetchFontBytes(notoRegularUrl),
				fetchFontBytes(notoBoldUrl)
			]);
			return { regular, bold };
		})());

	const reportProgress = (drawn: number, total: number) => {
		if (drawn >= total) onProgress?.({ stage: 'saving', processed: 0, total: 0 });
		else onProgress?.({ stage: 'drawing', processed: drawn, total });
	};

	if (request.mode === 'pdf-overlay') {
		try {
			const { bytes, replacedCharacterCount } = await buildPdfNotesOverlay(
				{
					title: request.title,
					fileName: request.fileName,
					generatedAtDisplay: request.generatedAtDisplay,
					sha256Full,
					settingsLines: [
						`Notes: ${request.noteList.length.toLocaleString()}`,
						'Content: Original pages with notes marked in place',
						`SHA-256: ${sha256Full}`
					],
					branding: request.branding,
					header: request.header,
					pageSize: request.pageSize,
					sourceBytes: request.fileBytes,
					placements: request.placements,
					notes: request.noteList,
					tagPlacement: request.tagPlacement
				},
				{ regular: regularBytes, bold: boldBytes },
				reportProgress
			);
			return { pdfBytes: bytes, replacedCharacterCount, sha256Full };
		} catch {
			// The source PDF couldn't be opened/annotated (encrypted, corrupt,
			// unsupported) — produce the text reflow instead and say so.
			const { bytes, replacedCharacterCount } = await buildDocumentNotesPdf(
				{
					title: request.title,
					branding: request.branding,
					header: request.header,
					fileName: request.fileName,
					generatedAtDisplay: request.generatedAtDisplay,
					sha256Full,
					settingsLines: [
						`Notes: ${request.noteList.length.toLocaleString()}`,
						'Content: Full document, notes marked in place (text only)',
						`SHA-256: ${sha256Full}`
					],
					pageSize: request.pageSize,
					segments: request.segments,
					notes: request.noteList
				},
				{ regular: regularBytes, bold: boldBytes },
				reportProgress
			);
			return { pdfBytes: bytes, replacedCharacterCount, sha256Full, fallback: 'reflow' };
		}
	}

	if (request.mode === 'full') {
		const { bytes, replacedCharacterCount } = await buildDocumentNotesPdf(
			{
				title: request.title,
				branding: request.branding,
				header: request.header,
				fileName: request.fileName,
				generatedAtDisplay: request.generatedAtDisplay,
				sha256Full,
				settingsLines: [
					`Notes: ${request.noteList.length.toLocaleString()}`,
					'Content: Full document, notes marked in place',
					`SHA-256: ${sha256Full}`
				],
				pageSize: request.pageSize,
				segments: request.segments,
				notes: request.noteList,
				images: request.images
			},
			{ regular: regularBytes, bold: boldBytes },
			reportProgress
		);
		return { pdfBytes: bytes, replacedCharacterCount, sha256Full };
	}

	const pdfInput: ReportPdfInput = {
		title: request.title,
		branding: request.branding,
		header: request.header,
		fileName: request.fileName,
		generatedAtDisplay: request.generatedAtDisplay,
		sha256Full,
		settingsLines: [`Notes: ${request.section.lines.length.toLocaleString()}`, `SHA-256: ${sha256Full}`],
		kpiLines: [],
		warnings: [],
		pageSize: request.pageSize,
		sections: [request.section]
	};

	const { bytes, replacedCharacterCount } = await buildReportPdf(
		pdfInput,
		{ regular: regularBytes, bold: boldBytes },
		reportProgress
	);

	return { pdfBytes: bytes, replacedCharacterCount, sha256Full };
}

// ============================================================
// Worker protocol — only wired up when actually running as a Worker.
// Guarded so this module can also be imported directly in tests/Node.
// ============================================================
if (typeof self !== 'undefined' && typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function') {
	self.onmessage = (event: MessageEvent) => {
		const msg = event.data as {
			type: string;
			id: string;
			request?:
				| ReportBuildRequest
				| ColumnVisualBuildRequest
				| CellCommentaryBuildRequest
				| DuplicationBuildRequest
				| OutlierBuildRequest
				| BenfordBuildRequest
				| TextAnalysisBuildRequest
				| ContractBuildRequest
				| PlaybookBuildRequest
				| KeyFactsBuildRequest
				| DocumentNotesBuildRequest;
		};
		if (msg?.type === 'build-key-facts' && msg.request) {
			buildKeyFactsReport(msg.request as KeyFactsBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage({ type: 'done', id: msg.id, ...result }, [result.pdfBytes.buffer]);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-playbook' && msg.request) {
			buildPlaybookReport(msg.request as PlaybookBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage({ type: 'done', id: msg.id, ...result }, [result.pdfBytes.buffer]);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-contract' && msg.request) {
			buildContractReport(msg.request as ContractBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage(
						{ type: 'done', id: msg.id, ...result },
						[result.pdfBytes.buffer]
					);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-column-visual' && msg.request) {
			buildColumnVisualReport(msg.request as ColumnVisualBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage(
						{ type: 'done', id: msg.id, ...result },
						[result.pdfBytes.buffer]
					);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-cell-commentary' && msg.request) {
			buildCellCommentaryReport(msg.request as CellCommentaryBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage(
						{ type: 'done', id: msg.id, ...result },
						[result.pdfBytes.buffer]
					);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-document-notes' && msg.request) {
			buildDocumentNotesReport(msg.request as DocumentNotesBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage(
						{ type: 'done', id: msg.id, ...result },
						[result.pdfBytes.buffer]
					);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-duplication' && msg.request) {
			buildDuplicationReport(msg.request as DuplicationBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage(
						{ type: 'done', id: msg.id, ...result },
						[result.pdfBytes.buffer]
					);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-text-analysis' && msg.request) {
			buildTextAnalysisReport(msg.request as TextAnalysisBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage(
						{ type: 'done', id: msg.id, ...result },
						[result.pdfBytes.buffer]
					);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-benford' && msg.request) {
			buildBenfordReport(msg.request as BenfordBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage(
						{ type: 'done', id: msg.id, ...result },
						[result.pdfBytes.buffer]
					);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type === 'build-outlier' && msg.request) {
			buildOutlierReport(msg.request as OutlierBuildRequest, undefined, (progress) => {
				(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
			})
				.then((result) => {
					(self as unknown as Worker).postMessage(
						{ type: 'done', id: msg.id, ...result },
						[result.pdfBytes.buffer]
					);
				})
				.catch((err) => {
					(self as unknown as Worker).postMessage({
						type: 'error',
						id: msg.id,
						message: describeBuildError(err)
					});
				});
			return;
		}
		if (msg?.type !== 'build' || !msg.request) return;
		buildReport(msg.request as ReportBuildRequest, undefined, (progress) => {
			(self as unknown as Worker).postMessage({ type: 'progress', id: msg.id, ...progress });
		})
			.then((result) => {
				(self as unknown as Worker).postMessage(
					{ type: 'done', id: msg.id, ...result },
					[result.pdfBytes.buffer]
				);
			})
			.catch((err) => {
				(self as unknown as Worker).postMessage({
					type: 'error',
					id: msg.id,
					message: describeBuildError(err)
				});
			});
	};
}
