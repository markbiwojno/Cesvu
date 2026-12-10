/**
 * src/lib/report/auto/templates.ts - build the downloadable example workbook for each automated report.
 *
 * A template is made FROM the catalog, never typed by hand, so its column names cannot drift from
 * what detection looks for: every header is the catalog's own label (an exact match, the strongest
 * kind), in the report's own order, with the header in row 1 and nothing above it. The sample rows
 * come from template-samples.ts. Columns the report can work out (a balance, a net profit) are
 * written as real formulas WITH their results stored, so the file reads correctly even before a
 * spreadsheet program recalculates it. A second sheet, "Read me", explains each column.
 *
 * templates.test.ts builds all ten and checks each is detected as its own report, "ready", and
 * that the report can be generated from it.
 */

import { REPORT_IDS, definitionFor, type CatalogField, type ReportId } from './catalog.js';
import { TEMPLATE_SPECS, type SampleRow, type SampleValue } from './template-samples.js';

type XlsxModule = typeof import('xlsx');
type WorkSheet = import('xlsx').WorkSheet;

export const TEMPLATE_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const README_SHEET = 'Read me';

const DATE_FORMAT = 'yyyy-mm-dd';
const PERCENT_FORMAT = '0%';

export interface TemplateInfo {
	reportId: ReportId;
	title: string;
	/** The name of the data sheet. */
	sheetName: string;
	fileName: string;
}

/** The data sheet is named after the report ("Accounts Payable"), which also supports detection. */
export function templateSheetName(reportId: ReportId): string {
	const def = definitionFor(reportId);
	if (!def) throw new Error('No report definition for ' + reportId);
	return def.title.replace(/ Report$/, '');
}

export function templateFileName(reportId: ReportId): string {
	return 'cesvu-template-' + reportId + '.xlsx';
}

export function listTemplates(): TemplateInfo[] {
	return REPORT_IDS.map((reportId) => {
		const def = definitionFor(reportId);
		if (!def) throw new Error('No report definition for ' + reportId);
		return { reportId, title: def.title, sheetName: templateSheetName(reportId), fileName: templateFileName(reportId) };
	});
}

/** Dates are stored as Excel serial numbers with a date format, as a real file holds them (no time zone is involved). */
function dateSerial(d: Date): number {
	return d.getTime() / 86400000 + 25569;
}

function plain(v: SampleValue | undefined): string | number | null {
	if (v === undefined || v === null) return null;
	return v instanceof Date ? dateSerial(v) : v;
}

function columnsFor(reportId: ReportId): CatalogField[] {
	const def = definitionFor(reportId);
	if (!def) throw new Error('No report definition for ' + reportId);
	const spec = TEMPLATE_SPECS[reportId];
	const byKey = new Map(def.fields.map((f) => [f.key, f]));
	return spec.order.map((key) => {
		const f = byKey.get(key);
		if (!f) throw new Error('Template for ' + reportId + ' lists "' + key + '", which is not a field of the report');
		return f;
	});
}

function widthFor(label: string, values: Array<SampleValue | undefined>, isDate: boolean): number {
	if (isDate) return Math.max(12, label.length + 2);
	const longest = values.reduce<number>((m, v) => Math.max(m, v === null || v === undefined ? 0 : String(v).length), 0);
	return Math.min(34, Math.max(10, label.length + 2, longest + 2));
}

function dataSheet(XLSX: XlsxModule, reportId: ReportId): WorkSheet {
	const spec = TEMPLATE_SPECS[reportId];
	const cols = columnsFor(reportId);
	const aoa: unknown[][] = [cols.map((f) => f.label)];
	for (const row of spec.rows) {
		aoa.push(cols.map((f) => (spec.formulas?.[f.key] ? null : plain(row[f.key]))));
	}
	const ws = XLSX.utils.aoa_to_sheet(aoa);
	const percent = new Set(spec.percent ?? []);

	spec.rows.forEach((row: SampleRow, i) => {
		cols.forEach((f, c) => {
			const addr = XLSX.utils.encode_cell({ r: i + 1, c });
			const formula = spec.formulas?.[f.key];
			if (formula) {
				const ref = (key: string): string => {
					const idx = spec.order.indexOf(key);
					if (idx < 0) throw new Error('Formula for ' + f.key + ' refers to "' + key + '", which is not a column of the template');
					return XLSX.utils.encode_cell({ r: i + 1, c: idx });
				};
				ws[addr] = { t: 'n', v: formula.value(row), f: formula.formula(ref), ...(percent.has(f.key) ? { z: PERCENT_FORMAT } : {}) };
			} else if (ws[addr]) {
				if (f.type === 'date') ws[addr].z = DATE_FORMAT;
				else if (percent.has(f.key)) ws[addr].z = PERCENT_FORMAT;
			}
		});
	});

	ws['!cols'] = cols.map((f) =>
		({ wch: widthFor(f.label, spec.rows.map((r) => (spec.formulas?.[f.key] ? null : (r[f.key] as SampleValue | undefined))), f.type === 'date') })
	);
	return ws;
}

const TYPE_LABEL: Record<CatalogField['type'], string> = { number: 'Number', date: 'Date', text: 'Text' };

function noteFor(reportId: ReportId, f: CatalogField): string {
	const spec = TEMPLATE_SPECS[reportId];
	const parts: string[] = [];
	const formula = spec.formulas?.[f.key];
	if (formula) parts.push(formula.explain);
	if (f.type === 'date') parts.push('Enter a real date, for example 2026-10-31.');
	if (f.type === 'number' && !formula) parts.push('Enter a number. Leave the cell empty if you do not have the figure; empty is never counted as zero.');
	if ((spec.percent ?? []).includes(f.key)) parts.push('Enter as a percentage, for example 60%.');
	if (f.blankNote) parts.push(f.blankNote + '.');
	return parts.join(' ');
}

function readMeSheet(XLSX: XlsxModule, reportId: ReportId): WorkSheet {
	const def = definitionFor(reportId);
	if (!def) throw new Error('No report definition for ' + reportId);
	const sheetName = templateSheetName(reportId);
	const cols = columnsFor(reportId);
	const aoa: unknown[][] = [
		[def.title + ' template'],
		['How to use this template'],
		['1. The sheet "' + sheetName + '" holds made-up sample rows. Replace them with your own data and delete any rows you do not need.'],
		['2. Keep the column names in row 1 as they are, with the header row at the top and nothing above it. You may add your own extra columns to the right.'],
		['3. A column marked Required must be filled on every row. A row with a blank or unusable required value is left out of the report, and the report says which rows and why.'],
		['4. A row that says Total in its first cell is used to cross-check the figures, not counted as data.'],
		['5. Save the file, open it in Cesvu and choose Generate Report. The currency and as-of date are chosen there.'],
		[],
		['Column', 'Required', 'Type', 'Notes']
	];
	for (const f of cols) aoa.push([f.label, f.policy === 'required' ? 'Yes' : 'No', TYPE_LABEL[f.type], noteFor(reportId, f)]);
	const ws = XLSX.utils.aoa_to_sheet(aoa);
	ws['!cols'] = [{ wch: 26 }, { wch: 10 }, { wch: 10 }, { wch: 90 }];
	return ws;
}

/** Build one template as .xlsx bytes. `XLSX` is passed in so callers control how it is loaded. */
export function buildTemplate(XLSX: XlsxModule, reportId: ReportId): Uint8Array {
	const wb = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(wb, dataSheet(XLSX, reportId), templateSheetName(reportId));
	XLSX.utils.book_append_sheet(wb, readMeSheet(XLSX, reportId), README_SHEET);
	return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}