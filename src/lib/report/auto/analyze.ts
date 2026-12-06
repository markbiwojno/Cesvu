/**
* src/lib/report/auto/analyze.ts - the preview model: for one worksheet and one
* report type, run detection with the user's mapping, do the deterministic
* calculation, and describe everything the user should review BEFORE a PDF is
* made: the confidence score, the mapped columns, the figures that will be
* calculated, what is missing, and the data quality warnings.
*
* It also decides when a report may be generated: a report that is not
* sufficiently supported (below the confirm line) cannot be generated, and one
* that needs confirmation is generated only after the user confirms it.
*/

import { definitionFor, type ReportId } from './catalog.js';
import { detectReport, statusFor, DEFAULT_THRESHOLDS, type DetectionResult, type DetectionStatus, type Thresholds } from './detect.js';
import type { Mapping } from './data-quality.js';
import { REPORT_MODULES } from './modules.js';
import type { PreviewFigure } from './report-module.js';
import { formatCount } from './format.js';
import type { SheetData } from './sheet-data.js';
import type { ReportSettings } from './layout-common.js';

export type { PreviewFigure } from './report-module.js';

export interface ReportPreview {
	reportId: ReportId;
	title: string;
	sheetIndex: number;
	sheetName: string;
	score: number;
	status: DetectionStatus;
	/** True when a PDF can be made now (ready, or needs confirmation and the user has confirmed). */
	canGenerate: boolean;
	detection: DetectionResult;
	figures: PreviewFigure[];
	/** Things the report cannot show, and why. */
	missingInformation: string[];
	/** Warnings the user should read before generating. */
	warnings: string[];
	periodText: string;
	asOf: number | null;
	asOfIsDefault: boolean;
	/** The report module's calculation result; the layout draws from it. Kept inside the worker. */
	result?: unknown;
}

export interface AnalyzeOptions {
	overrides?: Mapping;
	thresholds?: Thresholds;
	settings: Pick<ReportSettings, 'currency' | 'asOf' | 'periodOverride'>;
	/** The user has reviewed a "confirm" report and accepts the mapping. */
	confirmed?: boolean;
}

export function analyzeSheet(sheet: SheetData, reportId: ReportId, options: AnalyzeOptions): ReportPreview {
	const def = definitionFor(reportId);
	if (!def) throw new Error('No report definition for ' + reportId);
	const thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
	const detection = detectReport(sheet, def, { thresholds, overrides: options.overrides });
	const cur = options.settings.currency;
	const missingInformation: string[] = [];
	const warnings = [...detection.warnings];

	const usable = detection.status !== 'unsupported' && detection.quality.valid.length > 0;
	let result: unknown = undefined;
	let figures: PreviewFigure[] = [];
	let periodAuto = 'n/a';
	let asOf: number | null = null;
	let asOfIsDefault = true;

	if (usable) {
		const mod = REPORT_MODULES[reportId];
		const ctx = { currency: cur, asOf: options.settings.asOf };
		result = mod.calculate(detection.quality, detection.mapping, ctx);
		const parts = mod.preview(result, detection.quality, detection.mapping, ctx);
		figures = parts.figures;
		missingInformation.push(...parts.missingInformation);
		warnings.push(...parts.warnings);
		periodAuto = parts.periodText;
		asOf = parts.asOf ?? null;
		asOfIsDefault = parts.asOfIsDefault ?? true;
	} else if (detection.quality.valid.length === 0) {
		missingInformation.push('No usable rows were found, so no figures can be calculated.');
	} else {
		missingInformation.push('This sheet is not sufficiently supported for this report (score ' + detection.score + ' of 100).');
	}

	if (detection.quality.excluded.length > 0) {
		warnings.push(detection.quality.excluded.length + ' row(s) will be excluded (rows ' + detection.quality.excluded.slice(0, 8).map((e) => e.rowNumber).join(', ') + (detection.quality.excluded.length > 8 ? ', ...' : '') + ').');
	}
	for (const m of detection.quality.missing) warnings.push(m.label + ' is blank on ' + formatCount(m.count) + ' row(s)' + (m.note ? ': ' + m.note.charAt(0).toLowerCase() + m.note.slice(1) : '; those values are unavailable, not zero') + '.');
	const periodText = options.settings.periodOverride && options.settings.periodOverride.trim() !== '' ? options.settings.periodOverride.trim() : periodAuto;
	const status = detection.status;
	const canGenerate = usable && (status === 'ready' || (status === 'confirm' && options.confirmed === true));

	return {
		reportId,
		title: def.title,
		sheetIndex: sheet.index,
		sheetName: sheet.name,
		score: detection.score,
		status: statusFor(detection.score, thresholds),
		canGenerate,
		detection,
		figures,
		missingInformation,
		warnings: [...new Set(warnings)],
		periodText,
		asOf,
		asOfIsDefault,
		result
	};
}