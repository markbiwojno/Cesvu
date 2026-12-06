/**
* src/lib/report/auto/layout-customer.ts - the Customer Report page layout.
* Leads with customers, orders and revenue, and the revenue that sits with customers
* at risk; then types, regions, status, products and the top customers.
*/

import { formatMoney, formatPercent, formatFigureMoney, formatCount, formatDate } from './format.js';
import type { CustomerResult, CustomerGroup } from './calc-customer.js';
import { heading, paragraph, COLORS, SIZES } from './brand.js';
import { table, barChart, columnChart } from './blocks.js';
import type { LayoutInput } from './layout-financial.js';
import type { DrawResult, Fonts } from './report-module.js';
import { openReport, closeReport, summarySection, observationsSection, qualitySection } from './layout-kit.js';

export async function drawCustomerReport(fonts: Fonts, input: LayoutInput, r: CustomerResult): Promise<DrawResult> {
	const cur = input.settings.currency;
	const money = (n: number | null) => formatMoney(n, cur);
	const { brand, c: c0 } = await openReport(
		fonts,
		input,
		[
			{ label: 'Customers', value: formatCount(r.customers.value), sub: r.customers.reason ?? formatCount(r.orders.value) + ' order(s)' },
			{ label: 'Revenue', value: formatFigureMoney(r.revenue, cur), sub: r.revenue.reason ?? 'Average order ' + formatFigureMoney(r.averageOrder, cur) },
			{ label: 'Revenue per customer', value: formatFigureMoney(r.revenuePerCustomer, cur), sub: r.revenuePerCustomer.reason ?? undefined },
			{ label: 'Revenue at risk', value: formatFigureMoney(r.atRiskRevenue, cur), sub: r.atRiskRevenue.reason ?? (r.atRiskShare.value !== null ? formatPercent(r.atRiskShare.value) + ' of revenue' : r.atRiskShare.reason ?? undefined), tone: (r.atRiskRevenue.value ?? 0) > 0 ? 'warn' : 'normal' }
		],
		'Revenue is the sum of Order Amount over the orders that have one; an order with a blank amount is counted but adds nothing and is never treated as zero. ' + (r.atRiskWords || 'Revenue at risk needs a status column that mentions risk or churn.'),
		r.figureNotes
	);
	let c = c0;
	c = summarySection(brand, c, input, r.summary);

	if (input.settings.sections.charts) {
		if (r.byType.length > 0 || r.byRegion.length > 0 || r.topCustomers.length > 0) c = heading(brand, c, 'Charts', 150);
		if (r.byType.length > 0) c = barChart(brand, c, 'Revenue by customer type', r.byType.map((g) => ({ label: g.name, value: g.revenue, display: money(g.revenue) })));
		if (r.byRegion.length > 0) c = barChart(brand, c, 'Revenue by region', r.byRegion.map((g) => ({ label: g.name, value: g.revenue, display: money(g.revenue) })));
		if (r.byStatus.length > 0) c = barChart(brand, c, 'Customers by status', r.byStatus.map((g) => ({ label: g.name, value: g.customers, display: formatCount(g.customers) })));
		if (r.topCustomers.length > 0) c = barChart(brand, c, 'Largest customers by revenue', r.topCustomers.slice(0, 8).map((g) => ({ label: g.name, value: g.revenue, display: money(g.revenue) })));
		if (r.byMonth.length > 1) c = columnChart(brand, c, 'Revenue by order month', r.byMonth.map((g) => ({ label: g.name, values: [g.revenue] })), ['Revenue'], (n) => money(n));
	}

	if (input.settings.sections.tables) {
		const t = (title: string, label: string, list: CustomerGroup[]) => {
			if (list.length === 0) return;
			c = heading(brand, c, title);
			c = table(brand, c, [{ header: label, weight: 4 }, { header: 'Customers', weight: 1.4, align: 'right' }, { header: 'Orders', weight: 1.2, align: 'right' }, { header: 'Revenue', weight: 2, align: 'right' }, { header: 'Average order', weight: 2, align: 'right' }, { header: 'Share', weight: 1.1, align: 'right' }], list.map((g) => ({ cells: [g.name, formatCount(g.customers), formatCount(g.orders), money(g.revenue), money(g.averageOrder), formatPercent(g.share)] })));
		};
		t('By customer type', 'Customer type', r.byType);
		t('By region', 'Region', r.byRegion);
		t('By customer status', 'Status', r.byStatus);
		t('By product', 'Product', r.byProduct);
		if (r.topCustomers.length > 0) {
			c = heading(brand, c, 'Top customers by revenue');
			c = table(brand, c, [{ header: 'Customer', weight: 4 }, { header: 'Type', weight: 2 }, { header: 'Region', weight: 2 }, { header: 'Status', weight: 1.8 }, { header: 'Orders', weight: 1.1, align: 'right' }, { header: 'Revenue', weight: 2, align: 'right' }, { header: 'Last order', weight: 1.8 }], r.topCustomers.map((g) => ({ cells: [g.name, g.type, g.region, g.status, formatCount(g.orders), money(g.revenue), formatDate(g.lastOrder)] })));
		}
		if (r.undatedRows > 0) c = paragraph(brand, c, formatCount(r.undatedRows) + ' order(s) have no usable date and are in the totals but not in the monthly figures.', { size: SIZES.small, color: COLORS.muted });
	}

	c = observationsSection(brand, c, input, r.observations);
	const disc: string[] = [];
	if (r.ordersWithoutAmount.length > 0) disc.push(r.ordersWithoutAmount.length + ' order(s) have no Order Amount: counted as orders, adding nothing to revenue.');
	c = qualitySection(brand, c, input, disc);
	return closeReport(brand, input);
}
