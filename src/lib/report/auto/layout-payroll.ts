/**
* src/lib/report/auto/layout-payroll.ts - the Employee and Payroll page layout.
* Leads with gross, tax and net pay and hours; then departments, the top earners
* and the rows worth a second look. Pay figures are the sheet's own, not re-derived.
*/

import { formatMoney, formatPercent, formatFigureMoney, formatCount, formatDecimal } from './format.js';
import type { PayrollResult } from './calc-payroll.js';
import { heading, paragraph, COLORS, SIZES } from './brand.js';
import { table, barChart } from './blocks.js';
import type { LayoutInput } from './layout-financial.js';
import type { DrawResult, Fonts } from './report-module.js';
import { openReport, closeReport, summarySection, observationsSection, qualitySection } from './layout-kit.js';

export async function drawPayrollReport(fonts: Fonts, input: LayoutInput, r: PayrollResult): Promise<DrawResult> {
	const cur = input.settings.currency;
	const money = (n: number | null) => formatMoney(n, cur);
	const { brand, c: c0 } = await openReport(
		fonts,
		input,
		[
			{ label: 'Gross pay', value: formatFigureMoney(r.gross, cur), sub: r.gross.reason ?? formatCount(r.employees.value) + ' employee(s)' },
			{ label: 'Tax deductions', value: formatFigureMoney(r.tax, cur), sub: r.tax.reason ?? (r.taxRate.value !== null ? formatPercent(r.taxRate.value) + ' of gross' : r.taxRate.reason ?? undefined) },
			{ label: 'Net pay', value: formatFigureMoney(r.net, cur), sub: r.net.reason ?? undefined, tone: r.net.value === null ? 'warn' : 'normal' },
			{ label: 'Hours worked', value: r.totalHours.value === null ? 'n/a' : formatDecimal(r.totalHours.value, 1), sub: r.totalHours.reason ?? (r.overtimeShare.value !== null ? formatPercent(r.overtimeShare.value) + ' overtime' : r.overtimeShare.reason ?? undefined) }
		],
		"Gross pay, tax and net pay are the sheet's own figures, added up over the valid rows; they are checked against each other but not re-derived from hours and rates, because the overtime rule belongs to the sheet.",
		r.figureNotes
	);
	let c = c0;
	c = summarySection(brand, c, input, r.summary);

	if (input.settings.sections.charts && r.byDepartment.length > 0) {
		c = heading(brand, c, 'Charts', 150);
		c = barChart(brand, c, 'Gross pay by department', r.byDepartment.map((g) => ({ label: g.name, value: g.gross, display: money(g.gross) })));
		const ot = r.byDepartment.filter((g) => g.overtimeHours !== null && g.hours !== null && g.hours > 0);
		if (ot.length > 0) c = barChart(brand, c, 'Overtime share of hours by department', ot.map((g) => ({ label: g.name, value: (g.overtimeHours as number) / (g.hours as number), display: formatPercent((g.overtimeHours as number) / (g.hours as number)) })));
	}

	if (input.settings.sections.tables) {
		if (r.byDepartment.length > 0) {
			c = heading(brand, c, 'By department');
			c = table(brand, c, [{ header: 'Department', weight: 3 }, { header: 'Employees', weight: 1.4, align: 'right' }, { header: 'Gross pay', weight: 2, align: 'right' }, { header: 'Tax', weight: 2, align: 'right' }, { header: 'Net pay', weight: 2, align: 'right' }, { header: 'Hours', weight: 1.3, align: 'right' }, { header: 'Share', weight: 1.1, align: 'right' }], [
				...r.byDepartment.map((g) => ({ cells: [g.name, formatCount(g.employees), money(g.gross), money(g.tax), money(g.net), g.hours === null ? 'n/a' : formatDecimal(g.hours, 1), formatPercent(g.share)] })),
				{ cells: ['All', formatCount(r.employees.value), formatFigureMoney(r.gross, cur), formatFigureMoney(r.tax, cur), formatFigureMoney(r.net, cur), r.totalHours.value === null ? 'n/a' : formatDecimal(r.totalHours.value, 1), '100.0%'], bold: true, shade: true }
			]);
			if (r.net.value === null && r.net.reason) c = paragraph(brand, c, 'Net pay: ' + r.net.reason + '. A department total is shown only when every row in it has a value.', { size: SIZES.small, color: COLORS.warn });
		}
		if (r.topEarners.length > 0) {
			c = heading(brand, c, 'Highest gross pay');
			c = table(brand, c, [{ header: 'Employee', weight: 3.5 }, { header: 'Department', weight: 3 }, { header: 'Gross pay', weight: 2, align: 'right' }, { header: 'Net pay', weight: 2, align: 'right' }], r.topEarners.map((e) => ({ cells: [e.name, e.department, money(e.gross), money(e.net)] })));
		}
		if (r.flags.length > 0) {
			c = heading(brand, c, 'Rows to check');
			c = table(brand, c, [{ header: 'Row', weight: 1 }, { header: 'Employee', weight: 3 }, { header: 'What to check', weight: 8 }], r.flags.map((f) => ({ cells: [String(f.rowNumber), f.employee, f.message] })));
		}
	}

	c = observationsSection(brand, c, input, r.observations);
	const disc: string[] = [];
	if (r.netCheck && r.netCheck.differing > 0) disc.push('Net pay differs from gross minus tax on ' + r.netCheck.differing + ' of ' + r.netCheck.checked + ' row(s).');
	if (r.duplicateEmployees.length > 0) disc.push(r.duplicateEmployees.length + ' employee(s) appear on more than one row.');
	c = qualitySection(brand, c, input, disc);
	return closeReport(brand, input);
}
