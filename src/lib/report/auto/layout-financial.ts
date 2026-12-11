/**
* src/lib/report/auto/layout-financial.ts - the Financial Report page layout.
*
* Order: cover (locked) -> headline figures (locked) -> executive summary ->
* charts (revenue and costs by month, net result by department) -> tables
* (departments, months, top accounts) -> observations -> data quality.
* Everything is drawn from FinancialResult; nothing is typed in by hand.
*/

import { formatMoney, formatPercent, formatDate, formatFigureMoney, NOT_AVAILABLE } from './format.js';
import type { FinancialResult } from './calc-financial.js';
import type { QualityResult } from './data-quality.js';
import { heading, paragraph, noteBox, drawCover, drawFooters, createBrand, COLORS, SIZES, type Brand, type Cursor, type ReportIdentity } from './brand.js';
import { keyFigures, table, barChart, columnChart, type KeyFigure } from './blocks.js';
import { bullets, drawQualitySection, headlineCaveats, type ReportSettings } from './layout-common.js';

export interface LayoutInput {
	identity: ReportIdentity;
	settings: ReportSettings;
	quality: QualityResult;
}

export function financialPeriodText(r: FinancialResult): string {
	return r.period.start !== null && r.period.end !== null ? (r.period.start === r.period.end ? formatDate(r.period.start) : formatDate(r.period.start) + ' to ' + formatDate(r.period.end)) : NOT_AVAILABLE + ' (no usable dates)';
}

export async function drawFinancialReport(
	fonts: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array },
	input: LayoutInput,
	r: FinancialResult
): Promise<{ bytes: Uint8Array; replacedCharacterCount: number; pageCount: number }> {
	const { identity, settings, quality } = input;
	const cur = settings.currency;
	const money = (n: number | null) => formatMoney(n, cur);
	const brand: Brand = await createBrand(fonts.regular, fonts.bold, { pageSize: settings.pageSize, orientation: settings.orientation, logo: settings.logo, branding: settings.branding, header: settings.header });

	// ---- locked: cover + headline figures ----
	let c: Cursor = drawCover(brand, identity);
	c = heading(brand, c, 'Key figures');
	const tone = (n: number | null): 'normal' | 'bad' => (n !== null && n < 0 ? 'bad' : 'normal');
	const figs: KeyFigure[] = [
		{ label: 'Revenue', value: formatFigureMoney(r.revenue, cur), sub: r.revenue.reason ?? undefined },
		{ label: 'Expenses', value: formatFigureMoney(r.expenses, cur), sub: r.expenses.reason ?? undefined },
		{ label: 'Operating costs', value: formatFigureMoney(r.operatingCosts, cur), sub: r.operatingCosts.reason ?? undefined },
		{ label: 'Net profit', value: formatFigureMoney(r.netProfit, cur), sub: r.netProfit.reason ?? (r.margin.value !== null ? formatPercent(r.margin.value) + ' of revenue' : r.margin.reason ?? undefined), tone: tone(r.netProfit.value) }
	];
	c = keyFigures(brand, c, figs, 4);
	c = paragraph(brand, c, 'Net profit is calculated as: ' + r.netBasis + '. The figure is calculated from the valid rows; stored Net Profit values are only cross-checked.', { size: SIZES.small, color: COLORS.muted });
	const caveats = headlineCaveats(quality, r.figureNotes, cur);
	c = noteBox(brand, c, caveats, 'warn');

	// ---- optional: executive summary ----
	if (settings.sections.executiveSummary) {
		c = heading(brand, c, 'Executive summary');
		c = bullets(brand, c, r.summary);
	}

	// ---- optional: charts ----
	if (settings.sections.charts) {
		const charted = r.byMonth.length > 0 || r.byDepartment.length > 0;
		if (charted) c = heading(brand, c, 'Charts', 150);
		if (r.byMonth.length > 0) {
			c = columnChart(
				brand,
				c,
				'Revenue, costs and net result by month',
				r.byMonth.map((g) => ({ label: g.name, values: [g.revenue, g.expenses + (g.operatingCosts ?? 0), g.net ?? 0] })),
				['Revenue', 'Costs (expenses and operating costs)', 'Net result'],
				(n) => money(n)
			);
			const unknownNet = r.byMonth.filter((g) => g.net === null);
			if (unknownNet.length > 0) c = paragraph(brand, c, 'Net result is not available for ' + unknownNet.map((g) => g.name).join(', ') + ' (Operating Costs is blank on some rows); it is drawn as zero in this chart only.', { size: SIZES.small, color: COLORS.warn });
		} else {
			c = paragraph(brand, c, 'No monthly chart: the sheet has no usable dates.', { size: SIZES.small, color: COLORS.muted });
		}
		const withNet = r.byDepartment.filter((g) => g.net !== null);
		if (withNet.length > 0) {
			c = barChart(brand, c, 'Net result by department', [...withNet].sort((a, b) => (b.net as number) - (a.net as number)).map((g) => ({ label: g.name, value: g.net as number, display: money(g.net) })));
		}
	}

	// ---- optional: tables ----
	if (settings.sections.tables) {
		if (r.byDepartment.length > 0) {
			c = heading(brand, c, 'By department');
			c = table(
				brand,
				c,
				[{ header: 'Department', weight: 3 }, { header: 'Rows', weight: 1, align: 'right' }, { header: 'Revenue', weight: 2, align: 'right' }, { header: 'Expenses', weight: 2, align: 'right' }, { header: 'Operating costs', weight: 2, align: 'right' }, { header: 'Net', weight: 2, align: 'right' }, { header: 'Margin', weight: 1.3, align: 'right' }],
				[
					...r.byDepartment.map((g) => ({ cells: [g.name, String(g.rows), money(g.revenue), money(g.expenses), money(g.operatingCosts), money(g.net), formatPercent(g.margin)], color: g.net !== null && g.net < 0 ? ('bad' as const) : undefined })),
					{ cells: ['All departments', String(r.rowsUsed), formatFigureMoney(r.revenue, cur), formatFigureMoney(r.expenses, cur), formatFigureMoney(r.operatingCosts, cur), formatFigureMoney(r.netProfit, cur), formatPercent(r.margin.value)], bold: true, shade: true }
				]
			);
		}
		if (r.byMonth.length > 0) {
			c = heading(brand, c, 'By month');
			c = table(
				brand,
				c,
				[{ header: 'Month', weight: 2 }, { header: 'Rows', weight: 1, align: 'right' }, { header: 'Revenue', weight: 2, align: 'right' }, { header: 'Expenses', weight: 2, align: 'right' }, { header: 'Operating costs', weight: 2, align: 'right' }, { header: 'Net', weight: 2, align: 'right' }, { header: 'Margin', weight: 1.3, align: 'right' }],
				r.byMonth.map((g) => ({ cells: [g.name, String(g.rows), money(g.revenue), money(g.expenses), money(g.operatingCosts), money(g.net), formatPercent(g.margin)], color: g.net !== null && g.net < 0 ? ('bad' as const) : undefined }))
			);
			if (r.undatedRows > 0) c = paragraph(brand, c, r.undatedRows + ' valid row(s) have no usable date and are in the totals but not in this table.', { size: SIZES.small, color: COLORS.muted });
		}
		if (r.topRevenueAccounts.length > 0) {
			c = heading(brand, c, 'Top revenue accounts');
			c = table(brand, c, [{ header: 'Account', weight: 4 }, { header: 'Rows', weight: 1, align: 'right' }, { header: 'Revenue', weight: 2, align: 'right' }], r.topRevenueAccounts.map((g) => ({ cells: [g.name, String(g.rows), money(g.revenue)] })));
		}
		if (r.topCostAccounts.length > 0) {
			c = heading(brand, c, 'Largest cost accounts');
			c = table(brand, c, [{ header: 'Account', weight: 4 }, { header: 'Rows', weight: 1, align: 'right' }, { header: 'Expenses', weight: 2, align: 'right' }, { header: 'Operating costs', weight: 2, align: 'right' }], r.topCostAccounts.map((g) => ({ cells: [g.name, String(g.rows), money(g.expenses), money(g.operatingCosts)] })));
		}
	}

	// ---- optional: observations ----
	if (settings.sections.observations) {
		c = heading(brand, c, 'Observations and insights');
		c = r.observations.length > 0 ? bullets(brand, c, r.observations) : paragraph(brand, c, 'Nothing stands out beyond the figures above.', { color: COLORS.muted });
	}

	// ---- optional: data quality ----
	if (settings.sections.dataQuality) {
		const discrepancies: string[] = [];
		for (const t of r.totals) if (!t.matches) discrepancies.push(t.label + ': the Total row (row ' + t.rowNumber + ') says ' + money(t.stated) + ', the valid rows give ' + money(t.computed) + (t.explainedByExcluded ? ' (the gap equals the excluded row(s))' : '') + '.');
		if (r.storedNet && r.storedNet.differing > 0) discrepancies.push('Stored Net Profit differs from the parts on ' + r.storedNet.differing + ' of ' + r.storedNet.checked + ' row(s)' + (r.storedNet.examples.length > 0 ? ' (for example row ' + r.storedNet.examples[0].rowNumber + ': stored ' + money(r.storedNet.examples[0].stored) + ', calculated ' + money(r.storedNet.examples[0].calculated) + ')' : '') + '.');
		c = drawQualitySection(brand, c, quality, cur, discrepancies);
	}

	drawFooters(brand, identity);
	const bytes = await brand.doc.save();
	return { bytes, replacedCharacterCount: brand.replaced(), pageCount: brand.pages.length };
}