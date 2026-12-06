/**
* src/lib/report/auto/calc-sales.ts - deterministic figures for the Sales
* Performance Report. Pure: rows in, numbers out.
*
* Definitions (stated in the report):
*   Sales = the sum of Sales Amount over the valid rows.
*   Target = the sum of Sales Target over the rows that HAVE a target. When some
*   rows have no target, attainment is measured only on rows that do, and the
*   report says so (a blank target is never treated as zero).
*   Attainment = sales on rows with a target / their target.
*   Growth = the last month's sales against the month before it.
*/

import type { Mapping, QualityResult } from './data-quality.js';
import { figure, unavailable, roundMoney, type Figure } from './figures.js';
import { formatMoney, formatPercent } from './format.js';
import { byValueDesc, dateRange, groupRows, labelOf, mapped, monthOf, numOf, plural } from './calc-common.js';
import { totalsObservations } from './totals-notes.js';

export interface SalesGroup {
	name: string;
	rows: number;
	sales: number;
	quantity: number | null;
	/** Sum of targets over this group's rows that have one; null when none do. */
	target: number | null;
	/** Sales on the rows that have a target (the fair figure to compare with it). */
	salesWithTarget: number;
	rowsWithTarget: number;
	attainment: number | null;
	share: number | null;
}

export interface SalesResult {
	rowsUsed: number;
	sales: Figure;
	quantity: Figure;
	averageSale: Figure;
	target: Figure;
	attainment: Figure;
	rowsWithoutTarget: number;
	/** Sales/target compared on the same rows, in words. */
	attainmentBasis: string;
	figureNotes: string[];
	byPerson: SalesGroup[];
	byRegion: SalesGroup[];
	byProduct: SalesGroup[];
	byMonth: SalesGroup[];
	undatedRows: number;
	period: { start: number | null; end: number | null };
	growth: Figure;
	growthLabel: string;
	summary: string[];
	observations: string[];
}

interface P {
	row: number;
	amount: number;
	qty: number | null;
	target: number | null;
	date: number | null;
	person: string;
	region: string;
	product: string;
}

function groupOfSales(name: string, items: P[], hasQty: boolean, total: number): SalesGroup {
	const sales = roundMoney(items.reduce((s, p) => s + p.amount, 0));
	const withT = items.filter((p) => p.target !== null);
	const target = withT.length > 0 ? roundMoney(withT.reduce((s, p) => s + (p.target as number), 0)) : null;
	const salesWithTarget = roundMoney(withT.reduce((s, p) => s + p.amount, 0));
	const qtyKnown = hasQty && items.every((p) => p.qty !== null);
	return {
		name,
		rows: items.length,
		sales,
		quantity: qtyKnown ? items.reduce((s, p) => s + (p.qty as number), 0) : null,
		target,
		salesWithTarget,
		rowsWithTarget: withT.length,
		attainment: target !== null && target > 0 ? salesWithTarget / target : null,
		share: total > 0 ? sales / total : null
	};
}

export function calculateSales(quality: QualityResult, mapping: Mapping, options: { currency?: string } = {}): SalesResult {
	const cur = options.currency ?? 'USD';
	const money = (n: number | null) => formatMoney(n, cur);
	const usable = mapped(mapping, 'amount') && mapped(mapping, 'salesperson');
	const hasTarget = mapped(mapping, 'target');
	const hasQty = mapped(mapping, 'quantity');
	const figureNotes: string[] = [];

	const rows: P[] = (usable ? quality.valid : []).map((v) => ({
		row: v.rowNumber,
		amount: numOf(v.values.amount) as number,
		qty: hasQty ? numOf(v.values.quantity) : null,
		target: hasTarget ? numOf(v.values.target) : null,
		date: mapped(mapping, 'date') ? numOf(v.values.date) : null,
		person: labelOf(v, 'salesperson', 'salesperson'),
		region: mapped(mapping, 'region') ? labelOf(v, 'region', 'region') : '',
		product: mapped(mapping, 'product') ? labelOf(v, 'product', 'product') : ''
	}));

	const n = rows.length;
	const none = unavailable(usable ? 'No usable rows' : 'No Sales Amount or Salesperson column was found');
	const total = roundMoney(rows.reduce((s, p) => s + p.amount, 0));
	const sales: Figure = n === 0 ? none : figure(total);
	const quantity: Figure = !hasQty ? unavailable('No Quantity column') : n === 0 ? none : rows.some((p) => p.qty === null) ? unavailable('Quantity is blank on some rows') : figure(rows.reduce((s, p) => s + (p.qty as number), 0));
	const averageSale: Figure = n === 0 ? none : figure(roundMoney(total / n));

	const withT = rows.filter((p) => p.target !== null);
	const rowsWithoutTarget = hasTarget ? n - withT.length : 0;
	let target: Figure;
	let attainment: Figure;
	let attainmentBasis = '';
	if (!hasTarget) {
		target = unavailable('No Sales Target column');
		attainment = unavailable('No Sales Target column');
	} else if (withT.length === 0) {
		target = unavailable('Sales Target is blank on every row');
		attainment = unavailable('Sales Target is blank on every row');
	} else {
		const t = roundMoney(withT.reduce((s, p) => s + (p.target as number), 0));
		const s = roundMoney(withT.reduce((a, p) => a + p.amount, 0));
		target = figure(t);
		attainment = t > 0 ? figure(s / t) : unavailable('The targets add up to zero');
		attainmentBasis = rowsWithoutTarget > 0 ? 'on the ' + plural(withT.length, 'row') + ' that have a target' : 'on all rows';
		if (rowsWithoutTarget > 0) {
			figureNotes.push('Sales Target is blank on ' + plural(rowsWithoutTarget, 'row') + '; target and attainment cover only the ' + plural(withT.length, 'row') + ' that have one (rows ' + rows.filter((p) => p.target === null).slice(0, 8).map((p) => p.row).join(', ') + (rowsWithoutTarget > 8 ? ', ...' : '') + ').');
		}
	}

	const grouped = (key: (p: P) => string, enabled: boolean) => (enabled ? byValueDesc([...groupRows(rows, key)].map(([name, list]) => groupOfSales(name, list, hasQty, total)), (g) => g.sales) : []);
	const byPerson = grouped((p) => p.person, true);
	const byRegion = grouped((p) => p.region, mapped(mapping, 'region'));
	const byProduct = grouped((p) => p.product, mapped(mapping, 'product'));

	const dated = rows.filter((p) => p.date !== null);
	const undatedRows = mapped(mapping, 'date') ? n - dated.length : 0;
	const byMonth = [...groupRows(dated, (p) => monthOf(p.date) as string)].map(([name, list]) => groupOfSales(name, list, hasQty, total)).sort((a, b) => a.name.localeCompare(b.name));
	const period = dateRange(dated.map((p) => p.date));

	let growth: Figure = unavailable(mapped(mapping, 'date') ? 'Needs at least two months of dated rows' : 'No date column');
	let growthLabel = '';
	if (byMonth.length >= 2) {
		const last = byMonth[byMonth.length - 1];
		const prev = byMonth[byMonth.length - 2];
		growthLabel = last.name + ' against ' + prev.name;
		growth = prev.sales > 0 ? figure((last.sales - prev.sales) / prev.sales) : unavailable('Sales in ' + prev.name + ' are zero');
	}

	const summary: string[] = [];
	if (sales.value !== null) {
		let line = plural(n, 'sale') + ' totalling ' + money(sales.value) + ' (average ' + money(averageSale.value) + ').';
		if (attainment.value !== null) line += ' Sales reached ' + formatPercent(attainment.value) + ' of target ' + attainmentBasis + ' (' + money(target.value) + ').';
		else if (hasTarget) line += ' Attainment is not available: ' + (attainment.reason ?? '') + '.';
		summary.push(line);
	}
	if (period.start !== null) summary.push('The sales are dated from ' + new Date(period.start as number).toISOString().slice(0, 10) + ' to ' + new Date(period.end as number).toISOString().slice(0, 10) + '.');
	else if (n > 0) summary.push('The sheet has no usable dates, so no reporting period or monthly trend is shown.');
	if (quality.excluded.length > 0) summary.push(plural(quality.excluded.length, 'row') + ' could not be used and are left out of every figure. See the data quality section.');

	const observations: string[] = [];
	if (byPerson.length >= 2) {
		observations.push('The top salesperson is ' + byPerson[0].name + ' with ' + money(byPerson[0].sales) + (byPerson[0].share !== null ? ' (' + formatPercent(byPerson[0].share) + ' of sales)' : '') + '; the lowest is ' + byPerson[byPerson.length - 1].name + ' with ' + money(byPerson[byPerson.length - 1].sales) + '.');
	}
	const ranked = byPerson.filter((g) => g.attainment !== null);
	if (ranked.length >= 2) {
		const best = [...ranked].sort((a, b) => (b.attainment as number) - (a.attainment as number) || a.name.localeCompare(b.name))[0];
		const worst = [...ranked].sort((a, b) => (a.attainment as number) - (b.attainment as number) || a.name.localeCompare(b.name))[0];
		observations.push('Against target, ' + best.name + ' is highest at ' + formatPercent(best.attainment) + ' and ' + worst.name + ' is lowest at ' + formatPercent(worst.attainment) + '.');
		const below = ranked.filter((g) => (g.attainment as number) < 1);
		observations.push(plural(below.length, 'salesperson') + ' of ' + ranked.length + ' fell short of target.');
	}
	if (byRegion.length >= 2) observations.push('The largest region is ' + byRegion[0].name + ' (' + money(byRegion[0].sales) + ').');
	if (byProduct.length >= 2) observations.push('The best-selling product is ' + byProduct[0].name + ' (' + money(byProduct[0].sales) + ').');
	if (growth.value !== null) observations.push('Sales ' + (growth.value >= 0 ? 'rose' : 'fell') + ' ' + formatPercent(Math.abs(growth.value)) + ' (' + growthLabel + ').');
	observations.push(...totalsObservations(quality, (x) => money(x)));
	if (quality.fieldIssues.length > 0) observations.push(plural(quality.fieldIssues.length, 'value') + ' could not be read and are unavailable (not zero); see the data quality section.');

	return { rowsUsed: n, sales, quantity, averageSale, target, attainment, rowsWithoutTarget, attainmentBasis, figureNotes, byPerson, byRegion, byProduct, byMonth, undatedRows, period, growth, growthLabel, summary, observations };
}
