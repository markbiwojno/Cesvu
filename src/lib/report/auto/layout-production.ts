/**
* src/lib/report/auto/layout-production.ts - the Production Report page layout.
* Leads with output against plan, defect rate and yield; then machines, products,
* shifts and the monthly trend. Rates are shown only where something was produced.
*/

import { formatPercent, formatCount, formatDecimal } from './format.js';
import type { ProductionResult, ProdGroup } from './calc-production.js';
import { heading, paragraph, COLORS, SIZES } from './brand.js';
import { table, barChart, columnChart } from './blocks.js';
import type { LayoutInput } from './layout-financial.js';
import type { DrawResult, Fonts } from './report-module.js';
import { openReport, closeReport, summarySection, observationsSection, qualitySection } from './layout-kit.js';

export async function drawProductionReport(fonts: Fonts, input: LayoutInput, r: ProductionResult): Promise<DrawResult> {
	const { brand, c: c0 } = await openReport(
		fonts,
		input,
		[
			{ label: 'Units produced', value: formatCount(r.produced.value), sub: r.produced.reason ?? 'Plan ' + formatCount(r.planned.value) + (r.attainment.value !== null ? ' (' + formatPercent(r.attainment.value) + ')' : '') },
			{ label: 'Defect rate', value: formatPercent(r.defectRate.value, 2), sub: r.defectRate.reason ?? formatCount(r.defective.value) + ' defective unit(s)', tone: (r.defectRate.value ?? 0) > 0.05 ? 'warn' : 'normal' },
			{ label: 'Yield', value: formatPercent(r.yieldRate.value, 2), sub: r.yieldRate.reason ?? formatCount(r.good.value) + ' good unit(s)' },
			{ label: 'Downtime', value: r.downtime.value === null ? 'n/a' : formatDecimal(r.downtime.value, 1) + ' h', sub: r.downtime.reason ?? (r.downtimePerRun.value !== null ? formatDecimal(r.downtimePerRun.value, 2) + ' h per run' : undefined) }
		],
		'Attainment is units produced divided by units planned. Defect rate is defective units divided by units produced. Yield is good units divided by units produced; good units are ' + r.goodBasis + '.',
		r.figureNotes
	);
	let c = c0;
	c = summarySection(brand, c, input, r.summary);

	if (input.settings.sections.charts) {
		if (r.byMachine.length > 0 || r.byProduct.length > 0 || r.byMonth.length > 0) c = heading(brand, c, 'Charts', 150);
		const rates = (list: ProdGroup[], title: string) => {
			const rated = list.filter((g) => g.defectRate !== null);
			if (rated.length > 0) c = barChart(brand, c, title, [...rated].sort((a, b) => (b.defectRate as number) - (a.defectRate as number) || a.name.localeCompare(b.name)).map((g) => ({ label: g.name, value: g.defectRate as number, display: formatPercent(g.defectRate, 2) })));
		};
		rates(r.byMachine, 'Defect rate by machine');
		rates(r.byProduct, 'Defect rate by product');
		if (r.byMonth.length > 1) c = columnChart(brand, c, 'Units planned and produced by month', r.byMonth.map((g) => ({ label: g.name, values: [g.planned, g.produced] })), ['Planned', 'Produced'], (n) => formatCount(n));
		else if (r.byMonth.length === 0) c = paragraph(brand, c, 'No monthly chart: the sheet has no usable dates.', { size: SIZES.small, color: COLORS.muted });
	}

	if (input.settings.sections.tables) {
		const t = (title: string, label: string, list: ProdGroup[]) => {
			if (list.length === 0) return;
			c = heading(brand, c, title);
			c = table(brand, c, [{ header: label, weight: 3 }, { header: 'Runs', weight: 1, align: 'right' }, { header: 'Planned', weight: 1.6, align: 'right' }, { header: 'Produced', weight: 1.6, align: 'right' }, { header: 'Attainment', weight: 1.5, align: 'right' }, { header: 'Defective', weight: 1.4, align: 'right' }, { header: 'Defect rate', weight: 1.5, align: 'right' }, { header: 'Yield', weight: 1.3, align: 'right' }, { header: 'Downtime (h)', weight: 1.5, align: 'right' }], list.map((g) => ({ cells: [g.name, formatCount(g.runs), formatCount(g.planned), formatCount(g.produced), formatPercent(g.attainment), formatCount(g.defective), formatPercent(g.defectRate, 2), formatPercent(g.yieldRate, 2), g.downtime === null ? 'n/a' : formatDecimal(g.downtime, 1)] })));
		};
		t('By machine', 'Machine', r.byMachine);
		t('By product', 'Product', r.byProduct);
		t('By shift', 'Shift', r.byShift);
		t('By month', 'Month', r.byMonth);
		if (r.undatedRows > 0) c = paragraph(brand, c, formatCount(r.undatedRows) + ' valid row(s) have no usable date and are in the totals but not in the monthly table.', { size: SIZES.small, color: COLORS.muted });
		if (r.flags.length > 0) {
			c = heading(brand, c, 'Runs to check');
			c = table(brand, c, [{ header: 'Row', weight: 1 }, { header: 'What to check', weight: 9 }], r.flags.map((f) => ({ cells: [String(f.rowNumber), f.message] })));
		}
	}

	c = observationsSection(brand, c, input, r.observations);
	const disc: string[] = [];
	if (r.goodCheck && r.goodCheck.differing > 0) disc.push('Good Units differs from produced minus defective on ' + r.goodCheck.differing + ' of ' + r.goodCheck.checked + ' row(s).');
	c = qualitySection(brand, c, input, disc);
	return closeReport(brand, input);
}
