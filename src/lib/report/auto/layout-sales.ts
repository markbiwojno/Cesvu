/**
* src/lib/report/auto/layout-sales.ts - the Sales Performance page layout.
* Leads with sales against target and a ranking of people; then regions, products
* and the monthly trend. Everything is drawn from SalesResult.
*/

import { formatMoney, formatPercent, formatFigureMoney, formatCount } from './format.js';
import type { SalesResult } from './calc-sales.js';
import { heading, paragraph, COLORS, SIZES } from './brand.js';
import { table, barChart, columnChart } from './blocks.js';
import type { LayoutInput } from './layout-financial.js';
import type { DrawResult, Fonts } from './report-module.js';
import { openReport, closeReport, summarySection, observationsSection, qualitySection } from './layout-kit.js';

export async function drawSalesReport(fonts: Fonts, input: LayoutInput, r: SalesResult): Promise<DrawResult> {
	const cur = input.settings.currency;
	const money = (n: number | null) => formatMoney(n, cur);
	const { brand, c: c0 } = await openReport(
		fonts,
		input,
		[
			{ label: 'Total sales', value: formatFigureMoney(r.sales, cur), sub: r.sales.reason ?? formatCount(r.rowsUsed) + ' sale(s)' },
			{ label: 'Sales target', value: formatFigureMoney(r.target, cur), sub: r.target.reason ?? (r.attainmentBasis || undefined) },
			{ label: 'Target attainment', value: formatPercent(r.attainment.value), sub: r.attainment.reason ?? undefined, tone: r.attainment.value !== null && r.attainment.value < 1 ? 'warn' : 'normal' },
			{ label: 'Average sale', value: formatFigureMoney(r.averageSale, cur), sub: r.averageSale.reason ?? undefined }
		],
		'Sales are the sum of Sales Amount over the valid rows. Attainment is sales divided by target, measured only on rows that have a target (a blank target is never counted as zero).',
		r.figureNotes
	);
	let c = c0;
	c = summarySection(brand, c, input, r.summary);

	if (input.settings.sections.charts) {
		const ranked = r.byPerson.filter((g) => g.attainment !== null);
		const any = r.byPerson.length > 0 || r.byMonth.length > 0;
		if (any) c = heading(brand, c, 'Charts', 150);
		if (r.byPerson.length > 0) c = barChart(brand, c, 'Sales by salesperson', r.byPerson.map((g) => ({ label: g.name, value: g.sales, display: money(g.sales) })));
		if (ranked.length > 0) c = barChart(brand, c, 'Target attainment by salesperson (100% = on target)', [...ranked].sort((a, b) => (b.attainment as number) - (a.attainment as number)).map((g) => ({ label: g.name, value: g.attainment as number, display: formatPercent(g.attainment), tone: (g.attainment as number) < 1 ? ('bad' as const) : ('normal' as const) })));
		if (r.byMonth.length > 0) c = columnChart(brand, c, 'Sales by month', r.byMonth.map((g) => ({ label: g.name, values: [g.sales] })), ['Sales'], (n) => money(n));
		else c = paragraph(brand, c, 'No monthly chart: the sheet has no usable dates.', { size: SIZES.small, color: COLORS.muted });
	}

	if (input.settings.sections.tables) {
		c = heading(brand, c, 'By salesperson');
		c = table(brand, c, [{ header: 'Salesperson', weight: 3 }, { header: 'Sales', weight: 1.2, align: 'right' }, { header: 'Amount', weight: 2, align: 'right' }, { header: 'Target', weight: 2, align: 'right' }, { header: 'Attainment', weight: 1.6, align: 'right' }, { header: 'Share', weight: 1.2, align: 'right' }], [
			...r.byPerson.map((g) => ({ cells: [g.name, String(g.rows), money(g.sales), money(g.target), formatPercent(g.attainment), formatPercent(g.share)], color: g.attainment !== null && g.attainment < 1 ? ('warn' as const) : undefined })),
			{ cells: ['All', String(r.rowsUsed), formatFigureMoney(r.sales, cur), formatFigureMoney(r.target, cur), formatPercent(r.attainment.value), '100.0%'], bold: true, shade: true }
		]);
		for (const [title, list] of [['By region', r.byRegion], ['By product', r.byProduct]] as const) {
			if (list.length === 0) continue;
			c = heading(brand, c, title);
			c = table(brand, c, [{ header: title.slice(3).replace(/^./, (x) => x.toUpperCase()), weight: 4 }, { header: 'Sales', weight: 1.2, align: 'right' }, { header: 'Amount', weight: 2, align: 'right' }, { header: 'Attainment', weight: 1.6, align: 'right' }, { header: 'Share', weight: 1.2, align: 'right' }], list.map((g) => ({ cells: [g.name, String(g.rows), money(g.sales), formatPercent(g.attainment), formatPercent(g.share)] })));
		}
		if (r.byMonth.length > 0) {
			c = heading(brand, c, 'By month');
			c = table(brand, c, [{ header: 'Month', weight: 2 }, { header: 'Sales', weight: 1.2, align: 'right' }, { header: 'Amount', weight: 2, align: 'right' }, { header: 'Attainment', weight: 1.6, align: 'right' }], r.byMonth.map((g) => ({ cells: [g.name, String(g.rows), money(g.sales), formatPercent(g.attainment)] })));
			if (r.undatedRows > 0) c = paragraph(brand, c, formatCount(r.undatedRows) + ' valid row(s) have no usable date and are in the totals but not in this table.', { size: SIZES.small, color: COLORS.muted });
		}
	}

	c = observationsSection(brand, c, input, r.observations);
	const disc: string[] = [];
	if (r.rowsWithoutTarget > 0) disc.push('Sales Target is blank on ' + r.rowsWithoutTarget + ' row(s): attainment covers only the rows that have one.');
	c = qualitySection(brand, c, input, disc);
	return closeReport(brand, input);
}
