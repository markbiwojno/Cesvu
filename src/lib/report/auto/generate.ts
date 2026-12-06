/**
* src/lib/report/auto/generate.ts - the single entry point that turns one
* worksheet + one report type + the user's mapping and settings into a PDF.
*
* Pure of the DOM and of Web Workers, so tests call it directly; the worker
* wrapper (auto-worker.ts) only adds font loading and message passing.
*/

import type { ReportId } from './catalog.js';
import { analyzeSheet, type ReportPreview } from './analyze.js';
import type { Mapping } from './data-quality.js';
import type { Thresholds } from './detect.js';
import type { SheetData } from './sheet-data.js';
import { REPORT_MODULES } from './modules.js';
import { resolveSettings, type ReportSettings } from './layout-common.js';

import type { ReportIdentity } from './brand.js';

export interface GenerateRequest {
	reportId: ReportId;
	sheet: SheetData;
	fileName: string;
	sha256Full: string;
	generatedAtDisplay: string;
	overrides?: Mapping;
	thresholds?: Thresholds;
	settings?: Partial<ReportSettings>;
	/** The user reviewed a "needs confirmation" report and accepts it. */
	confirmed?: boolean;
}

export interface GenerateResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	pageCount: number;
	preview: ReportPreview;
}

export async function generateReport(
	req: GenerateRequest,
	fonts: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array }
): Promise<GenerateResult> {
	const settings = resolveSettings(req.settings);
	const preview = analyzeSheet(req.sheet, req.reportId, {
		overrides: req.overrides,
		thresholds: req.thresholds,
		settings,
		confirmed: req.confirmed
	});
	if (!preview.canGenerate) {
		throw new Error(
			preview.status === 'confirm'
				? 'This report needs your confirmation of the detected columns before it can be generated.'
				: 'This worksheet is not sufficiently supported for the ' + preview.title + ' (score ' + preview.score + ' of 100).'
		);
	}

	const mod = REPORT_MODULES[req.reportId];
	const identity: ReportIdentity = {
		title: preview.title,
		fileName: req.fileName,
		sheetName: req.sheet.name,
		sha256Full: req.sha256Full,
		generatedAtDisplay: req.generatedAtDisplay,
		periodText: preview.periodText,
		currency: settings.currency,
		extraLines: mod.identityLines ? mod.identityLines(preview.result) : []
	};
	const input = { identity, settings, quality: preview.detection.quality };

	const out = await mod.draw(fonts, input, preview.result);

	return { pdfBytes: out.bytes, replacedCharacterCount: out.replacedCharacterCount, pageCount: out.pageCount, preview };
}