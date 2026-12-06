/**
* src/lib/report/auto/auto-service.ts - the stateful core behind the Automated
* Report Generator. It holds the parsed workbook for the open file and answers
* three requests: load (sheet list), analyze (the preview model for any
* sheet/report/mapping/settings) and generate (the PDF).
*
* It has no DOM, Worker or network code, so tests call it directly; the worker
* (auto-worker.ts) only adds font loading and message passing.
*
* Previews sent to the UI are slimmed: the valid rows (potentially tens of
* thousands) and the per-party calculation tables stay inside the service.
*/

import { REPORT_DEFINITIONS, type ReportId } from './catalog.js';
import { analyzeSheet, type ReportPreview } from './analyze.js';
import type { DetectionResult, Thresholds } from './detect.js';
import type { Mapping, QualityResult } from './data-quality.js';
import { readWorkbookData, type WorkbookData } from './sheet-data.js';
import { generateReport } from './generate.js';
import { resolveSettings, type ReportSettings } from './layout-common.js';

type XlsxModule = typeof import('xlsx');

export interface AutoSheetInfo {
	index: number;
	name: string;
	headers: string[];
	rowCount: number;
}

export interface LoadResult {
	sheets: AutoSheetInfo[];
	sha256Full: string;
}

export type UiQuality = Omit<QualityResult, 'valid'> & { validCount: number };
export type UiDetection = Omit<DetectionResult, 'quality'> & { quality: UiQuality };
export type UiPreview = Omit<ReportPreview, 'detection' | 'financial' | 'ledger'> & { detection: UiDetection };

/** Drop the heavy parts of a preview before it is sent to the page. Pure. */
export function toUiPreview(p: ReportPreview): UiPreview {
	const { valid, ...quality } = p.detection.quality;
	const { financial: _f, ledger: _l, detection, ...rest } = p;
	return { ...rest, detection: { ...detection, quality: { ...quality, validCount: valid.length } } };
}

export interface AnalyzeItem {
	sheetIndex: number;
	reportId: ReportId;
	overrides?: Mapping;
	confirmed?: boolean;
}

export interface GenerateItem extends AnalyzeItem {
	fileName: string;
	generatedAtDisplay: string;
}

export interface GenerateOutcome {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	pageCount: number;
	preview: UiPreview;
}

export class AutoService {
	private workbook: WorkbookData | null = null;
	private sha = '';

	constructor(
		private readonly xlsx: XlsxModule,
		private readonly sha256: (bytes: Uint8Array) => Promise<string>
	) {}

	async load(bytes: ArrayBuffer | Uint8Array): Promise<LoadResult> {
		const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
		this.workbook = readWorkbookData(this.xlsx, view);
		this.sha = await this.sha256(view);
		return {
			sha256Full: this.sha,
			sheets: this.workbook.sheets.map((s) => ({ index: s.index, name: s.name, headers: s.headers, rowCount: s.rows.length }))
		};
	}

	private sheet(index: number) {
		if (!this.workbook) throw new Error('No workbook is loaded');
		const s = this.workbook.sheets[index];
		if (!s) throw new Error('There is no worksheet number ' + index);
		return s;
	}

	/** Preview for each item. With no items, every worksheet is tried against every report. */
	analyze(items: AnalyzeItem[] | null, settings: Partial<ReportSettings> | undefined, thresholds?: Thresholds): UiPreview[] {
		if (!this.workbook) throw new Error('No workbook is loaded');
		const resolved = resolveSettings(settings);
		const list: AnalyzeItem[] =
			items ?? this.workbook.sheets.flatMap((s) => REPORT_DEFINITIONS.map((d) => ({ sheetIndex: s.index, reportId: d.id })));
		return list
			.map((it) =>
				toUiPreview(
					analyzeSheet(this.sheet(it.sheetIndex), it.reportId, {
						overrides: it.overrides,
						thresholds,
						settings: resolved,
						confirmed: it.confirmed
					})
				)
			)
			.sort((a, b) => b.score - a.score || a.sheetIndex - b.sheetIndex);
	}

	async generate(
		item: GenerateItem,
		settings: Partial<ReportSettings> | undefined,
		fonts: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array },
		thresholds?: Thresholds
	): Promise<GenerateOutcome> {
		const out = await generateReport(
			{
				reportId: item.reportId,
				sheet: this.sheet(item.sheetIndex),
				fileName: item.fileName,
				sha256Full: this.sha,
				generatedAtDisplay: item.generatedAtDisplay,
				overrides: item.overrides,
				thresholds,
				settings,
				confirmed: item.confirmed
			},
			fonts
		);
		return { pdfBytes: out.pdfBytes, replacedCharacterCount: out.replacedCharacterCount, pageCount: out.pageCount, preview: toUiPreview(out.preview) };
	}
}