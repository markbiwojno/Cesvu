/**
* src/lib/report/auto/calc-customer.ts - deterministic figures for the Customer
* Report. Pure: rows in, numbers out.
*
* Each row is an ORDER line; a customer can have several. Customers are told
* apart by Customer ID when the sheet has one, otherwise by name.
*
* Definitions (stated in the report):
*   Revenue = the sum of Order Amount over the rows that have one. An order with
*   a blank amount is counted as an order but adds NOTHING and is listed (a blank
*   is never zero), so revenue per customer is shown only for amounts that exist.
*   Average order value = revenue / orders that have an amount.
*   Status groups are taken exactly as written in the sheet.
*   At-risk revenue = revenue from customers whose status contains "risk" or
*   "churn" (the words are shown, so the reader can see what was counted).
*/

import type { Mapping, QualityResult } from './data-quality.js';
import { figure, unavailable, roundMoney, type Figure } from './figures.js';
import { formatMoney, formatPercent, formatCount } from './format.js';
import { byValueDesc, dateRange, groupRows, labelOf, mapped, monthOf, numOf, plural, rowList, textOf } from './calc-common.js';
import { totalsObservations } from './totals-notes.js';

export interface CustomerGroup {
	name: string;
	customers: number;
	orders: number;
	ordersWithAmount: number;
	revenue: number;
	quantity: number | null;
	averageOrder: number | null;
	share: number | null;
}

export interface CustomerRow {
	name: string;
	id: string;
	type: string;
	region: string;
	status: string;
	orders: number;
	revenue: number;
	ordersWithAmount: number;
	firstOrder: number | null;
	lastOrder: number | null;
	joined: number | null;
}

export interface CustomerResult {
	rowsUsed: number;
	customers: Figure;
	orders: Figure;
	revenue: Figure;
	averageOrder: Figure;
	revenuePerCustomer: Figure;
	quantity: Figure;
	atRiskRevenue: Figure;
	atRiskShare: Figure;
	atRiskWords: string;
	ordersWithoutAmount: number[];
	figureNotes: string[];
	byType: CustomerGroup[];
	byRegion: CustomerGroup[];
	byStatus: CustomerGroup[];
	byProduct: CustomerGroup[];
	byMonth: CustomerGroup[];
	undatedRows: number;
	period: { start: number | null; end: number | null };
	topCustomers: CustomerRow[];
	concentration: { topShare: number | null; topCount: number };
	repeatCustomers: number;
	summary: string[];
	observations: string[];
}

interface P {
	row: number;
	id: string;
	name: string;
	type: string;
	region: string;
	status: string;
	product: string;
	qty: number | null;
	amount: number | null;
	orderDate: number | null;
	joinDate: number | null;
}

const TOP_N = 10;
const AT_RISK = /risk|churn/i;

function groupOfCustomer(name: string, items: P[], total: number): CustomerGroup {
	const withAmt = items.filter((p) => p.amount !== null);
	const revenue = roundMoney(withAmt.reduce((s, p) => s + (p.amount as number), 0));
	const qtyKnown = items.every((p) => p.qty !== null);
	return {
		name,
		customers: new Set(items.map((p) => p.id || p.name.toLowerCase())).size,
		orders: items.length,
		ordersWithAmount: withAmt.length,
		revenue,
		quantity: qtyKnown ? items.reduce((s, p) => s + (p.qty as number), 0) : null,
		averageOrder: withAmt.length > 0 ? roundMoney(revenue / withAmt.length) : null,
		share: total > 0 ? revenue / total : null
	};
}

export function calculateCustomer(quality: QualityResult, mapping: Mapping, options: { currency?: string } = {}): CustomerResult {
	const cur = options.currency ?? 'USD';
	const money = (n: number | null) => formatMoney(n, cur);
	const has = (k: string) => mapped(mapping, k);
	const usable = has('customerName');
	const figureNotes: string[] = [];

	const rows: P[] = (usable ? quality.valid : []).map((v) => ({
		row: v.rowNumber,
		id: has('customerId') ? textOf(v.values.customerId) : '',
		name: labelOf(v, 'customerName', 'customer'),
		type: has('type') ? labelOf(v, 'type', 'customer type') : '',
		region: has('region') ? labelOf(v, 'region', 'region') : '',
		status: has('status') ? labelOf(v, 'status', 'status') : '',
		product: has('product') ? labelOf(v, 'product', 'product') : '',
		qty: has('quantity') ? numOf(v.values.quantity) : null,
		amount: has('amount') ? numOf(v.values.amount) : null,
		orderDate: has('orderDate') ? numOf(v.values.orderDate) : null,
		joinDate: has('joinDate') ? numOf(v.values.joinDate) : null
	}));
	const n = rows.length;
	const none = unavailable(usable ? 'No usable rows' : 'No Customer Name column was found');
	const keyOf = (p: P) => (p.id || p.name).toLowerCase();

	const withAmt = rows.filter((p) => p.amount !== null);
	const noAmount = has('amount') ? rows.filter((p) => p.amount === null) : [];
	if (noAmount.length > 0) figureNotes.push('Order Amount is blank on ' + plural(noAmount.length, 'order') + '; they are counted as orders but add nothing to revenue, and are not treated as zero (rows ' + rowList(noAmount.map((p) => p.row)) + ').');
	const total = roundMoney(withAmt.reduce((s, p) => s + (p.amount as number), 0));

	const customerCount = new Set(rows.map(keyOf)).size;
	const revenue: Figure = !has('amount') ? unavailable('No Order Amount column') : n === 0 ? none : withAmt.length === 0 ? unavailable('Order Amount is blank on every order') : figure(total);
	const averageOrder: Figure = revenue.value === null ? unavailable(revenue.reason ?? '') : figure(roundMoney(total / withAmt.length));
	const revenuePerCustomer: Figure = revenue.value === null ? unavailable(revenue.reason ?? '') : figure(roundMoney(total / new Set(withAmt.map(keyOf)).size));
	const qtyRows = rows.filter((p) => p.qty !== null);
	const quantity: Figure = !has('quantity') ? unavailable('No Order Quantity column') : n === 0 ? none : qtyRows.length === 0 ? unavailable('Order Quantity is blank on every order') : figure(qtyRows.reduce((s, p) => s + (p.qty as number), 0));
	if (has('quantity') && qtyRows.length > 0 && qtyRows.length < n) figureNotes.push('Order Quantity is blank on ' + plural(n - qtyRows.length, 'order') + '; the quantity total covers only the orders that have one.');

	// customers
	const byCust = groupRows(rows, keyOf);
	const customerRows: CustomerRow[] = [...byCust].map(([, l]) => {
		const amts = l.filter((p) => p.amount !== null);
		const od = l.map((p) => p.orderDate).filter((d): d is number => d !== null);
		return {
			name: l[0].name,
			id: l[0].id,
			type: l[0].type,
			region: l[0].region,
			status: l[0].status,
			orders: l.length,
			revenue: roundMoney(amts.reduce((s, p) => s + (p.amount as number), 0)),
			ordersWithAmount: amts.length,
			firstOrder: od.length > 0 ? Math.min(...od) : null,
			lastOrder: od.length > 0 ? Math.max(...od) : null,
			joined: l.find((p) => p.joinDate !== null)?.joinDate ?? null
		};
	});
	const topCustomers = [...customerRows].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)).slice(0, TOP_N);
	const repeatCustomers = customerRows.filter((c) => c.orders > 1).length;
	const topCount = Math.min(3, customerRows.length);
	const topShare = total > 0 && customerRows.length >= 4 ? [...customerRows].sort((a, b) => b.revenue - a.revenue).slice(0, topCount).reduce((s, c) => s + c.revenue, 0) / total : null;

	const grp = (key: (p: P) => string, enabled: boolean) => (enabled ? byValueDesc([...groupRows(rows, key)].map(([name, l]) => groupOfCustomer(name, l, total)), (g) => g.revenue) : []);
	const byType = grp((p) => p.type, has('type'));
	const byRegion = grp((p) => p.region, has('region'));
	const byStatus = grp((p) => p.status, has('status'));
	const byProduct = grp((p) => p.product, has('product'));
	const dated = rows.filter((p) => p.orderDate !== null);
	const undatedRows = has('orderDate') ? n - dated.length : 0;
	const byMonth = [...groupRows(dated, (p) => monthOf(p.orderDate) as string)].map(([name, l]) => groupOfCustomer(name, l, total)).sort((a, b) => a.name.localeCompare(b.name));
	const period = dateRange(dated.map((p) => p.orderDate));

	// at-risk revenue, by the wording of the status
	const riskStatuses = [...new Set(rows.map((p) => p.status).filter((s) => AT_RISK.test(s)))];
	const atRiskRows = rows.filter((p) => AT_RISK.test(p.status));
	const atRiskRevenue: Figure = !has('status') ? unavailable('No Customer Status column') : !has('amount') ? unavailable('No Order Amount column') : n === 0 ? none : figure(roundMoney(atRiskRows.filter((p) => p.amount !== null).reduce((s, p) => s + (p.amount as number), 0)));
	const atRiskShare: Figure = atRiskRevenue.value === null ? unavailable(atRiskRevenue.reason ?? '') : total > 0 ? figure(atRiskRevenue.value / total) : unavailable('Revenue is zero');
	const atRiskWords = riskStatuses.length > 0 ? 'Counted from the status wording: ' + riskStatuses.map((s) => "'" + s + "'").join(', ') + '.' : '';

	const summary: string[] = [];
	if (n > 0) {
		let line = plural(customerCount, 'customer') + ' placed ' + plural(n, 'order');
		line += revenue.value !== null ? ' worth ' + money(revenue.value) + ' (an average order of ' + money(averageOrder.value) + ').' : '. Revenue is not available: ' + (revenue.reason ?? '') + '.';
		summary.push(line);
		if (period.start !== null) summary.push('Orders are dated from ' + new Date(period.start as number).toISOString().slice(0, 10) + ' to ' + new Date(period.end as number).toISOString().slice(0, 10) + '.');
		if (atRiskRevenue.value !== null && riskStatuses.length > 0) summary.push(money(atRiskRevenue.value) + (atRiskShare.value !== null ? ' (' + formatPercent(atRiskShare.value) + ' of revenue)' : '') + ' comes from customers whose status reads ' + riskStatuses.map((s) => "'" + s + "'").join(' or ') + '.');
	}
	if (quality.excluded.length > 0) summary.push(plural(quality.excluded.length, 'row') + ' could not be used and are left out of every figure. See the data quality section.');

	const observations: string[] = [];
	if (byType.length >= 2) observations.push('The customer type with the most revenue is ' + byType[0].name + ' (' + money(byType[0].revenue) + (byType[0].share !== null ? ', ' + formatPercent(byType[0].share) + ' of revenue' : '') + ').');
	if (byRegion.length >= 2) observations.push('The largest region is ' + byRegion[0].name + ' (' + money(byRegion[0].revenue) + '); the smallest is ' + byRegion[byRegion.length - 1].name + ' (' + money(byRegion[byRegion.length - 1].revenue) + ').');
	if (topCustomers.length >= 2 && total > 0) observations.push('The largest customer is ' + topCustomers[0].name + ' (' + money(topCustomers[0].revenue) + ', ' + formatPercent(topCustomers[0].revenue / total) + ' of revenue).');
	if (topShare !== null) observations.push('The top ' + topCount + ' customers account for ' + formatPercent(topShare) + ' of revenue.');
	if (has('status') && byStatus.length >= 2) observations.push('Customers by status: ' + byStatus.map((g) => g.name + ' ' + formatCount(g.customers)).join(', ') + '.');
	if (repeatCustomers > 0) observations.push(plural(repeatCustomers, 'customer') + ' placed more than one order.');
	else if (n > 0 && customerCount === n) observations.push('Every customer appears once, so each customer has a single order in this data and no repeat-purchase behaviour can be shown.');
	if (byProduct.length >= 2) observations.push('The product with the most revenue is ' + byProduct[0].name + ' (' + money(byProduct[0].revenue) + ').');
	observations.push(...totalsObservations(quality, (x) => money(x)));

	return { rowsUsed: n, customers: n === 0 ? none : figure(customerCount), orders: n === 0 ? none : figure(n), revenue, averageOrder, revenuePerCustomer, quantity, atRiskRevenue, atRiskShare, atRiskWords, ordersWithoutAmount: noAmount.map((p) => p.row), figureNotes, byType, byRegion, byStatus, byProduct, byMonth, undatedRows, period, topCustomers, concentration: { topShare, topCount }, repeatCustomers, summary, observations };
}
