/**
* src/lib/report/auto/calc-financial.ts - deterministic figures for the
* Financial Report. Pure: rows in, numbers out. No model, no estimates.
*
* Definitions (stated in the report):
*   Net profit = Revenue - Expenses - Operating Costs   (or Revenue - Expenses
*   when the sheet has no Operating Costs column).
* The figure is calculated from the components, never copied from a stored
* Net Profit column; the stored column and the sheet's Total row are only
* cross-checked and any difference is reported.
*
* Unavailable is never zero: a figure that cannot be calculated carries the
* reason. If Operating Costs is missing on some rows, net profit for the sheet
* is unavailable (it would otherwise treat a blank as 0).
*/

import type { Mapping, QualityResult, ValidRow } from './data-quality.js';
import { figure, unavailable, roundMoney, MONEY_EPSILON, type Figure } from './figures.js';
import { formatMoney, formatPercent, formatDate, monthKey } from './format.js';

export interface FinancialOptions {
	currency?: string;
}

export interface FinancialGroup {
	name: string;
	rows: number;
	revenue: number;
	expenses: number;
	/** null when the sheet has no Operating Costs column, or it is blank on some of this group's rows. */
	operatingCosts: number | null;
	net: number | null;
	margin: number | null;
}

export interface TotalsDiscrepancy {
	label: string;
	rowNumber: number;
	stated: number;
	computed: number;
	difference: number;
	matches: boolean;
	/** The gap disappears when the excluded rows' values are added back. */
	explainedByExcluded: boolean;
}

export interface StoredNetCheck {
	checked: number;
	differing: number;
	examples: Array<{ rowNumber: number; stored: number; calculated: number }>;
}

export interface FinancialResult {
	rowsUsed: number;
	revenue: Figure;
	expenses: Figure;
	operatingCosts: Figure;
	netProfit: Figure;
	margin: Figure;
	/** How net profit was calculated, in words. */
	netBasis: string;
	/** Things about the figures a reader should know (partial totals and the like). */
	figureNotes: string[];
	byDepartment: FinancialGroup[];
	byMonth: FinancialGroup[];
	topRevenueAccounts: FinancialGroup[];
	topCostAccounts: FinancialGroup[];
	undatedRows: number;
	period: { start: number | null; end: number | null };
	revenueGrowth: Figure;
	revenueGrowthLabel: string;
	storedNet: StoredNetCheck | null;
	totals: TotalsDiscrepancy[];
	summary: string[];
	observations: string[];
}

const TOP_N = 5;
const NO_DEPARTMENT = '(department not stated)';
const NO_ACCOUNT = '(account not stated)';

interface Prepared {
	row: ValidRow;
	revenue: number;
	expenses: number;
	op: number | null;
	net: number | null;
}

const numberOf = (v: unknown): number | null => (typeof v === 'number' ? v : null);

function groupOf(name: string, items: Prepared[], opMapped: boolean): FinancialGroup {
	const revenue = roundMoney(items.reduce((s, p) => s + p.revenue, 0));
	const expenses = roundMoney(items.reduce((s, p) => s + p.expenses, 0));
	const opComplete = opMapped && items.every((p) => p.op !== null);
	const operatingCosts = opComplete ? roundMoney(items.reduce((s, p) => s + (p.op as number), 0)) : null;
	const net = !opMapped ? roundMoney(revenue - expenses) : operatingCosts === null ? null : roundMoney(revenue - expenses - operatingCosts);
	return {
		name,
		rows: items.length,
		revenue,
		expenses,
		operatingCosts,
		net,
		margin: net !== null && revenue > 0 ? net / revenue : null
	};
}

function groupBy(items: Prepared[], key: (p: Prepared) => string, opMapped: boolean): FinancialGroup[] {
	const map = new Map<string, Prepared[]>();
	for (const p of items) {
		const k = key(p);
		const list = map.get(k);
		if (list) list.push(p);
		else map.set(k, [p]);
	}
	return [...map].map(([name, list]) => groupOf(name, list, opMapped));
}

export function calculateFinancial(quality: QualityResult, mapping: Mapping, options: FinancialOptions = {}): FinancialResult {
	const cur = options.currency ?? 'USD';
	const money = (n: number | null) => formatMoney(n, cur);
	const has = (key: string) => mapping[key] !== null && mapping[key] !== undefined;
	const opMapped = has('opcosts');
	const figureNotes: string[] = [];

	// Revenue and Expenses are what every figure is built from: without a column for either, nothing is calculated (never read as 0).
	const usable = has('revenue') && has('expenses');
	const prepared: Prepared[] = (usable ? quality.valid : []).map((row) => {
		const revenue = numberOf(row.values.revenue) ?? 0;
		const expenses = numberOf(row.values.expenses) ?? 0;
		const op = opMapped ? numberOf(row.values.opcosts) : null;
		const net = !opMapped ? revenue - expenses : op === null ? null : revenue - expenses - op;
		return { row, revenue, expenses, op, net };
	});

	const missingColumn = (label: string) => unavailable('No ' + label + ' column was found on this sheet');
	const revenue = !has('revenue') ? missingColumn('Revenue') : prepared.length === 0 ? unavailable('No usable rows') : figure(roundMoney(prepared.reduce((s, p) => s + p.revenue, 0)));
	const expenses = !has('expenses') ? missingColumn('Expenses') : prepared.length === 0 ? unavailable('No usable rows') : figure(roundMoney(prepared.reduce((s, p) => s + p.expenses, 0)));

	const opMissingRows = opMapped ? prepared.filter((p) => p.op === null).map((p) => p.row.rowNumber) : [];
	let operatingCosts: Figure;
	if (!opMapped) operatingCosts = missingColumn('Operating Costs');
	else if (prepared.length === 0) operatingCosts = unavailable('No usable rows');
	else {
		operatingCosts = figure(roundMoney(prepared.reduce((s, p) => s + (p.op ?? 0), 0)));
		if (opMissingRows.length > 0) {
			figureNotes.push('Operating Costs is blank on ' + opMissingRows.length + ' row(s); its total covers only the rows that have a value (rows ' + opMissingRows.slice(0, 10).join(', ') + (opMissingRows.length > 10 ? ', ...' : '') + ').');
		}
	}

	let netProfit: Figure;
	let netBasis: string;
	if (revenue.value === null || expenses.value === null) {
		netProfit = unavailable('Revenue or Expenses is not available');
		netBasis = 'Revenue minus Expenses';
	} else if (!opMapped) {
		netProfit = figure(roundMoney(revenue.value - expenses.value));
		netBasis = 'Revenue minus Expenses (this sheet has no Operating Costs column)';
	} else if (opMissingRows.length > 0) {
		netProfit = unavailable('Operating Costs is blank on ' + opMissingRows.length + ' row(s), so net profit cannot be calculated for the whole sheet');
		netBasis = 'Revenue minus Expenses minus Operating Costs';
	} else {
		netProfit = figure(roundMoney(revenue.value - expenses.value - (operatingCosts.value as number)));
		netBasis = 'Revenue minus Expenses minus Operating Costs';
	}

	const margin: Figure =
		netProfit.value === null ? unavailable('Net profit is not available') : revenue.value === null ? unavailable('Revenue is not available') : revenue.value <= 0 ? unavailable('Revenue is zero or negative') : figure(netProfit.value / revenue.value);

	// Groups
	const byDepartment = has('dept')
		? groupBy(prepared, (p) => (typeof p.row.values.dept === 'string' && p.row.values.dept !== '' ? p.row.values.dept : NO_DEPARTMENT), opMapped).sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name))
		: [];

	const dated = has('date') ? prepared.filter((p) => typeof p.row.values.date === 'number') : [];
	const undatedRows = has('date') ? prepared.length - dated.length : 0;
	const byMonth = groupBy(dated, (p) => monthKey(p.row.values.date as number), opMapped).sort((a, b) => a.name.localeCompare(b.name));
	const dates = dated.map((p) => p.row.values.date as number);
	const period = dates.length > 0 ? { start: Math.min(...dates), end: Math.max(...dates) } : { start: null, end: null };

	const accounts = has('account')
		? groupBy(prepared, (p) => (typeof p.row.values.account === 'string' && p.row.values.account !== '' ? p.row.values.account : NO_ACCOUNT), opMapped)
		: [];
	const topRevenueAccounts = accounts.filter((g) => g.revenue > 0).sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)).slice(0, TOP_N);
	const cost = (g: FinancialGroup) => g.expenses + (g.operatingCosts ?? 0);
	const topCostAccounts = accounts.filter((g) => cost(g) > 0).sort((a, b) => cost(b) - cost(a) || a.name.localeCompare(b.name)).slice(0, TOP_N);

	// Revenue growth: latest month against the one before it
	let revenueGrowth: Figure = unavailable(has('date') ? 'Needs at least two months of dated rows' : 'No date column');
	let revenueGrowthLabel = '';
	if (byMonth.length >= 2) {
		const last = byMonth[byMonth.length - 1];
		const prev = byMonth[byMonth.length - 2];
		revenueGrowthLabel = last.name + ' against ' + prev.name;
		revenueGrowth = prev.revenue > 0 ? figure((last.revenue - prev.revenue) / prev.revenue) : unavailable('Revenue in ' + prev.name + ' is zero');
	}

	// Stored net profit column
	let storedNet: StoredNetCheck | null = null;
	if (has('net')) {
		const examples: StoredNetCheck['examples'] = [];
		let checked = 0;
		let differing = 0;
		for (const p of prepared) {
			const stored = numberOf(p.row.values.net);
			if (stored === null || p.net === null) continue;
			checked++;
			if (Math.abs(stored - p.net) > 0.01) {
				differing++;
				if (examples.length < 10) examples.push({ rowNumber: p.row.rowNumber, stored, calculated: roundMoney(p.net) });
			}
		}
		storedNet = { checked, differing, examples };
	}

	// Totals row cross-check
	const totals: TotalsDiscrepancy[] = quality.totalsChecks
		.filter((c) => ['revenue', 'expenses', 'opcosts', 'net'].includes(c.field))
		.map((c) => ({
			label: c.label + (c.field === 'net' ? ' (sum of the stored column)' : ''),
			rowNumber: c.rowNumber,
			stated: c.stated,
			computed: roundMoney(c.computed),
			difference: roundMoney(c.difference),
			matches: c.matches,
			explainedByExcluded: !c.matches && c.matchesWithExcluded
		}));
	const statedNet = quality.totalsChecks.find((c) => c.field === 'net');
	if (statedNet && netProfit.value !== null) {
		const diff = roundMoney(netProfit.value - statedNet.stated);
		totals.push({
			label: 'Net Profit (recalculated from its parts)',
			rowNumber: statedNet.rowNumber,
			stated: statedNet.stated,
			computed: netProfit.value,
			difference: diff,
			matches: Math.abs(diff) <= MONEY_EPSILON,
			explainedByExcluded: false
		});
	}

	// Words
	const excludedRows = quality.excluded.map((e) => e.rowNumber);
	const summary: string[] = [];
	if (revenue.value !== null && expenses.value !== null) {
		let line = 'Revenue was ' + money(revenue.value) + ' against expenses of ' + money(expenses.value);
		if (operatingCosts.value !== null && opMissingRows.length === 0) line += ' and operating costs of ' + money(operatingCosts.value);
		line += netProfit.value !== null ? ', giving a net profit of ' + money(netProfit.value) + (margin.value !== null ? ' (' + formatPercent(margin.value) + ' of revenue).' : '.') : '. Net profit is not available: ' + (netProfit.reason ?? '') + '.';
		summary.push(line);
	}
	if (period.start !== null && period.end !== null) {
		summary.push('The figures cover ' + prepared.length.toLocaleString('en-US') + ' transaction(s) dated ' + formatDate(period.start) + ' to ' + formatDate(period.end) + '.');
	} else {
		summary.push('The figures cover ' + prepared.length.toLocaleString('en-US') + ' transaction(s). The sheet has no usable dates, so no reporting period or monthly trend is shown.');
	}
	if (excludedRows.length > 0) {
		summary.push(excludedRows.length + ' row(s) could not be used and are left out of every figure (rows ' + excludedRows.slice(0, 10).join(', ') + (excludedRows.length > 10 ? ', ...' : '') + '). See the data quality section.');
	}

	const observations: string[] = [];
	const withNet = byDepartment.filter((g) => g.net !== null);
	if (withNet.length >= 2) {
		const best = [...withNet].sort((a, b) => (b.net as number) - (a.net as number) || a.name.localeCompare(b.name))[0];
		const worst = [...withNet].sort((a, b) => (a.net as number) - (b.net as number) || a.name.localeCompare(b.name))[0];
		observations.push('The department with the highest net result is ' + best.name + ' (' + money(best.net) + '); the lowest is ' + worst.name + ' (' + money(worst.net) + ').');
	}
	if (byMonth.length >= 1) {
		const top = [...byMonth].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name))[0];
		if (top.revenue > 0) observations.push('Revenue was highest in ' + top.name + ' (' + money(top.revenue) + ').');
	}
	if (revenueGrowth.value !== null) {
		observations.push('Revenue ' + (revenueGrowth.value >= 0 ? 'rose' : 'fell') + ' ' + formatPercent(Math.abs(revenueGrowth.value)) + ' (' + revenueGrowthLabel + ').');
	}
	if (topCostAccounts.length > 0) {
		observations.push('The largest cost is ' + topCostAccounts[0].name + ' (' + money(cost(topCostAccounts[0])) + ' of expenses and operating costs).');
	}
	if (margin.value !== null && margin.value < 0) observations.push('Net profit is negative: costs exceed revenue.');
	for (const t of totals) {
		if (t.matches) continue;
		let line = 'The sheet\'s Total row (row ' + t.rowNumber + ') states ' + t.label + ' of ' + money(t.stated) + ', but the valid rows give ' + money(t.computed) + ' (a difference of ' + money(Math.abs(t.difference)) + ').';
		if (t.explainedByExcluded) line += ' The gap equals the values in the excluded row(s) ' + excludedRows.slice(0, 10).join(', ') + '.';
		observations.push(line);
	}
	if (storedNet && storedNet.differing > 0) {
		observations.push('The stored Net Profit column differs from Revenue minus Expenses minus Operating Costs on ' + storedNet.differing + ' of ' + storedNet.checked + ' row(s). This report uses the recalculated figure.');
	}

	return {
		rowsUsed: prepared.length,
		revenue,
		expenses,
		operatingCosts,
		netProfit,
		margin,
		netBasis,
		figureNotes,
		byDepartment,
		byMonth,
		topRevenueAccounts,
		topCostAccounts,
		undatedRows,
		period,
		revenueGrowth,
		revenueGrowthLabel,
		storedNet,
		totals,
		summary,
		observations
	};
}