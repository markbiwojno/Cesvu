/**
* src/lib/report/auto/modules.ts - one ReportModule per report: its calculation, the
* preview (figures, missing information, warnings, period) and its layout. analyze.ts
* and generate.ts only call these, so the shared code never branches on the report.
*/

import type { ReportId } from './catalog.js';
import { defineModule, type PreviewFigure, type PreviewParts, type ReportModule } from './report-module.js';
import { calculateFinancial, type FinancialResult } from './calc-financial.js';
import { calculateLedger, type LedgerResult } from './calc-ledger.js';
import { calculateSales, type SalesResult } from './calc-sales.js';
import { calculateInventory, type InventoryResult } from './calc-inventory.js';
import { calculatePayroll, type PayrollResult } from './calc-payroll.js';
import { calculateProject, type ProjectResult } from './calc-project.js';
import { calculateKpi, type KpiResult } from './calc-kpi.js';
import { calculateProduction, type ProductionResult } from './calc-production.js';
import { calculateCustomer, type CustomerResult } from './calc-customer.js';
import { drawFinancialReport } from './layout-financial.js';
import { drawLedgerReport } from './layout-ledger.js';
import { drawSalesReport } from './layout-sales.js';
import { drawInventoryReport } from './layout-inventory.js';
import { drawPayrollReport } from './layout-payroll.js';
import { drawProjectReport } from './layout-project.js';
import { drawKpiReport } from './layout-kpi.js';
import { drawProductionReport } from './layout-production.js';
import { drawCustomerReport } from './layout-customer.js';
import { formatMoney, formatPercent, formatDate, formatCount, formatFigureMoney, formatDecimal } from './format.js';
import { formatPeriodText } from './period.js';
import { totalsWarnings } from './totals-notes.js';
import type { Figure } from './figures.js';
import type { Mapping } from './data-quality.js';

const has = (m: Mapping, k: string) => m[k] !== null && m[k] !== undefined;
const fig = (label: string, value: string, f: Figure | null, basis = ''): PreviewFigure => ({ label, value, note: f && f.reason ? f.reason : basis });

// ---------------------------------------------------------------- financial
const financial = defineModule<FinancialResult>({
	id: 'financial',
	calculate: (q, m, ctx) => calculateFinancial(q, m, { currency: ctx.currency }),
	preview: (r, q, m, ctx): PreviewParts => {
		const money = (n: number) => formatMoney(n, ctx.currency);
		const missing: string[] = [];
		const warnings: string[] = [...r.figureNotes];
		if (!has(m, 'date')) missing.push('No date column: the report has no reporting period or monthly trend.');
		else if (r.undatedRows > 0) missing.push(r.undatedRows + ' row(s) have no usable date and are left out of the monthly figures.');
		if (!has(m, 'dept')) missing.push('No Department column: the by-department section is left out.');
		if (!has(m, 'account')) missing.push('No Account column: the top accounts tables are left out.');
		if (!has(m, 'opcosts')) missing.push('No Operating Costs column: net profit is Revenue minus Expenses.');
		warnings.push(...totalsWarnings(q, money));
		if (r.storedNet && r.storedNet.differing > 0) warnings.push('Stored Net Profit differs from the parts on ' + r.storedNet.differing + ' of ' + r.storedNet.checked + ' row(s); the recalculated figure is used.');
		return {
			figures: [fig('Revenue', formatFigureMoney(r.revenue, ctx.currency), r.revenue), fig('Expenses', formatFigureMoney(r.expenses, ctx.currency), r.expenses), fig('Operating costs', formatFigureMoney(r.operatingCosts, ctx.currency), r.operatingCosts), fig('Net profit', formatFigureMoney(r.netProfit, ctx.currency), r.netProfit, r.netBasis), fig('Margin', formatPercent(r.margin.value), r.margin), fig('Rows used', formatCount(r.rowsUsed), null)],
			missingInformation: missing,
			warnings,
			periodText: formatPeriodText(r.period.start, r.period.end, 'no usable dates')
		};
	},
	draw: (fonts, input, r) => drawFinancialReport(fonts, input, r)
});

// ------------------------------------------------------------------- ledger (AR and AP)
function ledgerModule(id: 'accounts-receivable' | 'accounts-payable', party: 'customer' | 'vendor') {
	const partyKey = party;
	return defineModule<LedgerResult>({
		id,
		calculate: (q, m, ctx) => calculateLedger(q, m, { currency: ctx.currency, asOf: ctx.asOf, party, partyKey }),
		preview: (r, q, m, ctx): PreviewParts => {
			const money = (n: number) => formatMoney(n, ctx.currency);
			const missing: string[] = [];
			const warnings: string[] = [];
			if (r.asOf === null) missing.push('No as-of date could be chosen (no valid invoice or payment date): aging is not available.');
			if (!has(m, 'dueDate')) missing.push('No Due Date column: overdue amounts and aging are not available.');
			if (!has(m, 'payDate')) missing.push('No Payment Date column: average days to pay is not available.');
			if (r.unaged > 0) warnings.push(r.unaged + ' invoice(s) with money outstanding cannot be aged (no usable due date).');
			if (r.credits.count > 0) warnings.push(r.credits.count + ' invoice(s) were paid more than invoiced (credits of ' + money(r.credits.amount) + ').');
			if (r.storedBalance && r.storedBalance.differing > 0) warnings.push("The sheet's Outstanding Balance differs from invoice minus paid on " + r.storedBalance.differing + ' of ' + r.storedBalance.checked + ' row(s); the recalculated amount is used.');
			warnings.push(...totalsWarnings(q, money));
			const billed = party === 'vendor' ? 'Billed' : 'Invoiced';
			return {
				figures: [fig(billed, formatFigureMoney(r.invoiced, ctx.currency), r.invoiced), fig('Paid', formatFigureMoney(r.paid, ctx.currency), r.paid), fig('Outstanding', formatFigureMoney(r.outstanding, ctx.currency), r.outstanding), fig('Overdue as of ' + formatDate(r.asOf), formatFigureMoney(r.overdue, ctx.currency), r.overdue), fig(party === 'vendor' ? 'Share paid' : 'Collection rate', formatPercent(r.collectionRate.value), r.collectionRate), fig('Invoices used', formatCount(r.rowsUsed), null)],
				missingInformation: missing,
				warnings,
				periodText: formatPeriodText(r.period.start, r.period.end, 'no usable invoice or payment dates'),
				asOf: r.asOf,
				asOfIsDefault: r.asOfIsDefault
			};
		},
		identityLines: (r) => ['As-of date: ' + formatDate(r.asOf) + (r.asOfIsDefault ? ' (default: latest invoice or payment date)' : ' (chosen by the user)')],
		draw: (fonts, input, r) => drawLedgerReport(fonts, input, r, party)
	});
}

// -------------------------------------------------------------------- sales
const sales = defineModule<SalesResult>({
	id: 'sales-performance',
	calculate: (q, m, ctx) => calculateSales(q, m, { currency: ctx.currency }),
	preview: (r, q, m, ctx): PreviewParts => {
		const money = (n: number) => formatMoney(n, ctx.currency);
		const missing: string[] = [];
		if (!has(m, 'target')) missing.push('No Sales Target column: attainment against target is not available.');
		if (!has(m, 'date')) missing.push('No date column: the report has no reporting period or monthly trend.');
		else if (r.undatedRows > 0) missing.push(r.undatedRows + ' row(s) have no usable date and are left out of the monthly figures.');
		if (!has(m, 'region')) missing.push('No Region column: the by-region section is left out.');
		if (!has(m, 'product')) missing.push('No Product column: the by-product section is left out.');
		return {
			figures: [fig('Total sales', formatFigureMoney(r.sales, ctx.currency), r.sales), fig('Sales target', formatFigureMoney(r.target, ctx.currency), r.target, r.attainmentBasis), fig('Target attainment', formatPercent(r.attainment.value), r.attainment), fig('Average sale', formatFigureMoney(r.averageSale, ctx.currency), r.averageSale), fig('Growth', formatPercent(r.growth.value), r.growth, r.growthLabel), fig('Sales used', formatCount(r.rowsUsed), null)],
			missingInformation: missing,
			warnings: [...r.figureNotes, ...totalsWarnings(q, money)],
			periodText: formatPeriodText(r.period.start, r.period.end, 'no usable dates')
		};
	},
	draw: (fonts, input, r) => drawSalesReport(fonts, input, r)
});

// ---------------------------------------------------------------- inventory
const inventory = defineModule<InventoryResult>({
	id: 'inventory',
	calculate: (q, m, ctx) => calculateInventory(q, m, { currency: ctx.currency }),
	preview: (r, q, m, ctx): PreviewParts => {
		const money = (n: number) => formatMoney(n, ctx.currency);
		const missing: string[] = [];
		if (!has(m, 'unitPrice')) missing.push('No Unit Price column: the value at selling price and the margin are not available.');
		if (!has(m, 'reorderLevel')) missing.push('No Reorder Level column: low-stock items cannot be found.');
		if (!has(m, 'warehouse')) missing.push('No Warehouse column: the by-warehouse section is left out.');
		if (!has(m, 'category')) missing.push('No Category column: the by-category section is left out.');
		return {
			figures: [fig('Stock value (cost)', formatFigureMoney(r.valueAtCost, ctx.currency), r.valueAtCost), fig('Stock value (price)', formatFigureMoney(r.valueAtPrice, ctx.currency), r.valueAtPrice), fig('Potential margin', formatFigureMoney(r.potentialMargin, ctx.currency), r.potentialMargin), fig('Units in stock', formatCount(r.units.value), r.units), fig('Items low on stock', formatCount(r.lowStockCount.value), r.lowStockCount), fig('Items out of stock', formatCount(r.outOfStockCount.value), r.outOfStockCount)],
			missingInformation: missing,
			warnings: [...r.figureNotes, ...totalsWarnings(q, money)],
			periodText: r.newestUpdate !== null ? 'Records updated ' + formatPeriodText(r.oldestUpdate, r.newestUpdate, '') : 'n/a (a stock list has no reporting period)'
		};
	},
	draw: (fonts, input, r) => drawInventoryReport(fonts, input, r)
});

// ------------------------------------------------------------------ payroll
const payroll = defineModule<PayrollResult>({
	id: 'payroll',
	calculate: (q, m, ctx) => calculatePayroll(q, m, { currency: ctx.currency }),
	preview: (r, q, m, ctx): PreviewParts => {
		const money = (n: number) => formatMoney(n, ctx.currency);
		const missing: string[] = [];
		if (!has(m, 'netPay')) missing.push('No Net Pay column: net pay is not available.');
		if (!has(m, 'taxDeduction')) missing.push('No Tax Deduction column: tax figures are not available.');
		if (!has(m, 'regularHours') || !has(m, 'overtimeHours')) missing.push('No Regular Hours / Overtime Hours column: hours and overtime are not available.');
		if (!has(m, 'department')) missing.push('No Department column: the by-department section is left out.');
		return {
			figures: [fig('Gross pay', formatFigureMoney(r.gross, ctx.currency), r.gross), fig('Tax deductions', formatFigureMoney(r.tax, ctx.currency), r.tax), fig('Net pay', formatFigureMoney(r.net, ctx.currency), r.net), fig('Hours worked', r.totalHours.value === null ? 'n/a' : formatDecimal(r.totalHours.value, 1), r.totalHours), fig('Overtime share', formatPercent(r.overtimeShare.value), r.overtimeShare), fig('Employees', formatCount(r.employees.value), r.employees)],
			missingInformation: missing,
			warnings: [...r.figureNotes, ...totalsWarnings(q, money)],
			periodText: r.periods.length > 0 ? r.periods.slice(0, 2).join('; ') + (r.periods.length > 2 ? '; ...' : '') : 'n/a (no Pay Period column)'
		};
	},
	draw: (fonts, input, r) => drawPayrollReport(fonts, input, r)
});

// ------------------------------------------------------------------ project
const project = defineModule<ProjectResult>({
	id: 'project-status',
	calculate: (q, m, ctx) => calculateProject(q, m, { currency: ctx.currency, asOf: ctx.asOf }),
	preview: (r, q, m, ctx): PreviewParts => {
		const money = (n: number) => formatMoney(n, ctx.currency);
		const missing: string[] = [];
		if (!has(m, 'dueDate')) missing.push('No Due Date column: overdue tasks cannot be found.');
		if (!has(m, 'budget') || !has(m, 'actualCost')) missing.push('No Budget or Actual Cost column: cost against budget is not available.');
		if (!has(m, 'percentComplete')) missing.push('No Completion Percentage column: average completion is not available.');
		if (r.asOf === null) missing.push('No as-of date could be chosen (no valid start or completion date): overdue tasks are not available.');
		return {
			figures: [fig('Projects', formatCount(r.projects.value), r.projects), fig('Tasks', formatCount(r.tasks.value), r.tasks), fig('Average completion', formatPercent(r.percentComplete.value, 1), r.percentComplete), fig('Budget', formatFigureMoney(r.budget, ctx.currency), r.budget), fig('Actual cost', formatFigureMoney(r.actual, ctx.currency), r.actual), fig('Overdue as of ' + formatDate(r.asOf), formatCount(r.overdueTasks.value), r.overdueTasks)],
			missingInformation: missing,
			warnings: [...r.figureNotes, ...totalsWarnings(q, money)],
			periodText: 'As of ' + formatDate(r.asOf),
			asOf: r.asOf,
			asOfIsDefault: r.asOfIsDefault
		};
	},
	identityLines: (r) => ['As-of date: ' + formatDate(r.asOf) + (r.asOfIsDefault ? ' (default: latest start or completion date)' : ' (chosen by the user)')],
	draw: (fonts, input, r) => drawProjectReport(fonts, input, r)
});

// ---------------------------------------------------------------------- kpi
const kpi = defineModule<KpiResult>({
	id: 'business-kpi',
	calculate: (q, m) => calculateKpi(q, m),
	preview: (r, q, m): PreviewParts => {
		const missing: string[] = [];
		if (!has(m, 'period')) missing.push('No Reporting Period column: there is no trend over periods.');
		if (!has(m, 'unit')) missing.push('No Unit column: values are shown without units.');
		if (!has(m, 'performance')) missing.push('No Performance Percentage column: every KPI is treated as higher-is-better.');
		if (!has(m, 'department')) missing.push('No Department column: the by-department section is left out.');
		return {
			figures: [fig('KPIs tracked', formatCount(r.kpis.value), r.kpis), fig('Met or beat target', formatCount(r.met.value), r.met, 'on the latest reading'), fig('Within 10% of target', formatCount(r.near.value), r.near), fig('More than 10% short', formatCount(r.below.value), r.below), fig('Average attainment', formatPercent(r.averageAttainment.value), r.averageAttainment, 'an average of percentages, never a sum of values'), fig('Readings', formatCount(r.readings.value), r.readings)],
			missingInformation: missing,
			warnings: [...r.figureNotes, r.directionNote, ...totalsWarnings(q, (n) => formatDecimal(n, 2))],
			periodText: r.periods.length > 0 ? (r.periods.length === 1 ? r.periods[0] : r.periods[0] + ' to ' + r.periods[r.periods.length - 1]) : 'n/a (no Reporting Period column)'
		};
	},
	draw: (fonts, input, r) => drawKpiReport(fonts, input, r)
});

// --------------------------------------------------------------- production
const production = defineModule<ProductionResult>({
	id: 'production',
	calculate: (q, m) => calculateProduction(q, m),
	preview: (r, q, m): PreviewParts => {
		const missing: string[] = [];
		if (!has(m, 'good')) missing.push('No Good Units column: good units are taken as produced minus defective.');
		if (!has(m, 'downtime')) missing.push('No Downtime Hours column: downtime is not available.');
		if (!has(m, 'date')) missing.push('No date column: the report has no reporting period or monthly trend.');
		else if (r.undatedRows > 0) missing.push(r.undatedRows + ' row(s) have no usable date and are left out of the monthly figures.');
		if (!has(m, 'machine')) missing.push('No Machine column: the by-machine section is left out.');
		return {
			figures: [fig('Units produced', formatCount(r.produced.value), r.produced), fig('Units planned', formatCount(r.planned.value), r.planned), fig('Attainment', formatPercent(r.attainment.value), r.attainment), fig('Defect rate', formatPercent(r.defectRate.value, 2), r.defectRate), fig('Yield', formatPercent(r.yieldRate.value, 2), r.yieldRate), fig('Downtime', r.downtime.value === null ? 'n/a' : formatDecimal(r.downtime.value, 1) + ' h', r.downtime)],
			missingInformation: missing,
			warnings: [...r.figureNotes, ...totalsWarnings(q, (n) => formatCount(n))],
			periodText: formatPeriodText(r.period.start, r.period.end, 'no usable dates')
		};
	},
	draw: (fonts, input, r) => drawProductionReport(fonts, input, r)
});

// ----------------------------------------------------------------- customer
const customer = defineModule<CustomerResult>({
	id: 'customer',
	calculate: (q, m, ctx) => calculateCustomer(q, m, { currency: ctx.currency }),
	preview: (r, q, m, ctx): PreviewParts => {
		const money = (n: number) => formatMoney(n, ctx.currency);
		const missing: string[] = [];
		if (!has(m, 'amount')) missing.push('No Order Amount column: revenue is not available.');
		if (!has(m, 'status')) missing.push('No Customer Status column: revenue at risk is not available.');
		if (!has(m, 'orderDate')) missing.push('No Order Date column: the report has no reporting period or monthly trend.');
		else if (r.undatedRows > 0) missing.push(r.undatedRows + ' order(s) have no usable date and are left out of the monthly figures.');
		if (!has(m, 'type')) missing.push('No Customer Type column: the by-type section is left out.');
		if (!has(m, 'region')) missing.push('No Region column: the by-region section is left out.');
		return {
			figures: [fig('Customers', formatCount(r.customers.value), r.customers), fig('Orders', formatCount(r.orders.value), r.orders), fig('Revenue', formatFigureMoney(r.revenue, ctx.currency), r.revenue), fig('Average order', formatFigureMoney(r.averageOrder, ctx.currency), r.averageOrder), fig('Revenue per customer', formatFigureMoney(r.revenuePerCustomer, ctx.currency), r.revenuePerCustomer), fig('Revenue at risk', formatFigureMoney(r.atRiskRevenue, ctx.currency), r.atRiskRevenue, r.atRiskWords)],
			missingInformation: missing,
			warnings: [...r.figureNotes, ...totalsWarnings(q, money)],
			periodText: formatPeriodText(r.period.start, r.period.end, 'no usable order dates')
		};
	},
	draw: (fonts, input, r) => drawCustomerReport(fonts, input, r)
});

export const REPORT_MODULES: Record<ReportId, ReportModule<unknown>> = {
	financial,
	'sales-performance': sales,
	inventory,
	payroll,
	'project-status': project,
	'business-kpi': kpi,
	'accounts-receivable': ledgerModule('accounts-receivable', 'customer'),
	'accounts-payable': ledgerModule('accounts-payable', 'vendor'),
	production,
	customer
};
