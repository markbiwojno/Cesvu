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
import { calculateFinancial, type FinancialResult } from './calc-financial.js';
import { calculateLedger, type LedgerResult } from './calc-ledger.js';
import { formatMoney, formatPercent, formatDate, formatCount, formatFigureMoney } from './format.js';
import { formatPeriodText } from './period.js';
import type { SheetData } from './sheet-data.js';
import type { ReportSettings } from './layout-common.js';

export interface PreviewFigure {
	label: string;
	value: string;
	/** Why the value is n/a, or a short basis. */
	note: string;
}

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
	financial?: FinancialResult;
	ledger?: LedgerResult;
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
	const money = (n: number | null) => formatMoney(n, cur);
	const missingInformation: string[] = [];
	const warnings = [...detection.warnings];
	let figures: PreviewFigure[] = [];
	let financial: FinancialResult | undefined;
	let ledger: LedgerResult | undefined;
	let periodAuto = 'n/a';
	let asOf: number | null = null;
	let asOfIsDefault = true;

	const usable = detection.status !== 'unsupported' && detection.quality.valid.length > 0;

	if (reportId === 'financial' && usable) {
		financial = calculateFinancial(detection.quality, detection.mapping, { currency: cur });
		periodAuto = formatPeriodText(financial.period.start, financial.period.end, 'no usable dates');
		figures = [
			{ label: 'Revenue', value: formatFigureMoney(financial.revenue, cur), note: financial.revenue.reason ?? '' },
			{ label: 'Expenses', value: formatFigureMoney(financial.expenses, cur), note: financial.expenses.reason ?? '' },
			{ label: 'Operating costs', value: formatFigureMoney(financial.operatingCosts, cur), note: financial.operatingCosts.reason ?? '' },
			{ label: 'Net profit', value: formatFigureMoney(financial.netProfit, cur), note: financial.netProfit.reason ?? financial.netBasis },
			{ label: 'Margin', value: formatPercent(financial.margin.value), note: financial.margin.reason ?? '' },
			{ label: 'Rows used', value: formatCount(financial.rowsUsed), note: '' }
		];
		if (detection.mapping.date === null || detection.mapping.date === undefined) missingInformation.push('No date column: the report has no reporting period or monthly trend.');
		else if (financial.undatedRows > 0) missingInformation.push(financial.undatedRows + ' row(s) have no usable date and are left out of the monthly figures.');
		if (detection.mapping.dept === null || detection.mapping.dept === undefined) missingInformation.push('No Department column: the by-department section is left out.');
		if (detection.mapping.account === null || detection.mapping.account === undefined) missingInformation.push('No Account column: the top accounts tables are left out.');
		if (detection.mapping.opcosts === null || detection.mapping.opcosts === undefined) missingInformation.push('No Operating Costs column: net profit is Revenue minus Expenses.');
		for (const n of financial.figureNotes) warnings.push(n);
		for (const t of financial.totals) if (!t.matches) warnings.push('Total row (row ' + t.rowNumber + ') says ' + t.label + ' is ' + money(t.stated) + ' but the valid rows give ' + money(t.computed) + '.');
		if (financial.storedNet && financial.storedNet.differing > 0) warnings.push('Stored Net Profit differs from the parts on ' + financial.storedNet.differing + ' of ' + financial.storedNet.checked + ' row(s); the recalculated figure is used.');
	} else if (reportId === 'accounts-receivable' && usable) {
		ledger = calculateLedger(detection.quality, detection.mapping, { currency: cur, asOf: options.settings.asOf, party: 'customer', partyKey: 'customer' });
		periodAuto = formatPeriodText(ledger.period.start, ledger.period.end, 'no usable invoice or payment dates');
		asOf = ledger.asOf;
		asOfIsDefault = ledger.asOfIsDefault;
		figures = [
			{ label: 'Invoiced', value: formatFigureMoney(ledger.invoiced, cur), note: ledger.invoiced.reason ?? '' },
			{ label: 'Paid', value: formatFigureMoney(ledger.paid, cur), note: ledger.paid.reason ?? '' },
			{ label: 'Outstanding', value: formatFigureMoney(ledger.outstanding, cur), note: ledger.outstanding.reason ?? '' },
			{ label: 'Overdue as of ' + formatDate(ledger.asOf), value: formatFigureMoney(ledger.overdue, cur), note: ledger.overdue.reason ?? '' },
			{ label: 'Collection rate', value: formatPercent(ledger.collectionRate.value), note: ledger.collectionRate.reason ?? '' },
			{ label: 'Invoices used', value: formatCount(ledger.rowsUsed), note: '' }
		];
		if (ledger.asOf === null) missingInformation.push('No as-of date could be chosen (no valid invoice or payment date): aging is not available.');
		if (detection.mapping.dueDate === null || detection.mapping.dueDate === undefined) missingInformation.push('No Due Date column: overdue amounts and aging are not available.');
		if (detection.mapping.payDate === null || detection.mapping.payDate === undefined) missingInformation.push('No Payment Date column: average days to pay is not available.');
		if (ledger.unaged > 0) warnings.push(ledger.unaged + ' invoice(s) with money outstanding cannot be aged (no usable due date).');
		if (ledger.credits.count > 0) warnings.push(ledger.credits.count + ' invoice(s) were paid more than invoiced (credits of ' + money(ledger.credits.amount) + ').');
		if (ledger.storedBalance && ledger.storedBalance.differing > 0) warnings.push('The sheet\'s Outstanding Balance differs from invoice minus paid on ' + ledger.storedBalance.differing + ' of ' + ledger.storedBalance.checked + ' row(s); the recalculated amount is used.');
		for (const t of detection.quality.totalsChecks) if (!t.matches) warnings.push('Total row (row ' + t.rowNumber + ') says ' + t.label + ' is ' + money(t.stated) + ' but the valid rows give ' + money(t.computed) + '.');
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
		financial,
		ledger
	};
}