/**
* src/lib/report/auto/layout-kpi.ts - the Business KPI page layout.
* Leads with how many KPIs meet target on the latest reading; then each KPI against
* its target, by department, and over time. KPIs are never added across units.
*/

import { formatPercent, formatCount, formatDecimal } from './format.js';
import type { KpiResult, KpiEntry } from './calc-kpi.js';
import { heading, paragraph, COLORS, SIZES } from './brand.js';
import { table, barChart, columnChart } from './blocks.js';
import type { LayoutInput } from './layout-financial.js';
import type { DrawResult, Fonts } from './report-module.js';
import { openReport, closeReport, summarySection, observationsSection, qualitySection } from './layout-kit.js';

/**
* A value with its unit exactly as the sheet states it. A unit is data, not a display setting:
* "USD" stays "USD" whatever currency the report is set to (the report never converts or
* re-symbols a KPI). A percentage written as 0.28 reads as 28%.
*/
export function withUnit(value: number, unit: string): string {
	const u = unit.trim();
	if (u === '%') return (Math.abs(value) <= 1 ? formatDecimal(value * 100, 1) : formatDecimal(value, 1)) + '%';
	const text = Number.isInteger(value) ? formatCount(value) : formatDecimal(value, 2);
	return u === '' ? text : text + ' ' + u;
}

export async function drawKpiReport(fonts: Fonts, input: LayoutInput, r: KpiResult): Promise<DrawResult> {
	const { brand, c: c0 } = await openReport(
		fonts,
		input,
		[
			{ label: 'KPIs tracked', value: formatCount(r.kpis.value), sub: r.kpis.reason ?? formatCount(r.readings.value) + ' reading(s), ' + (r.periods.length || 1) + ' period(s)' },
			{ label: 'Met or beat target', value: formatCount(r.met.value), sub: r.met.reason ?? 'on the latest reading' },
			{ label: 'Within 10% of target', value: formatCount(r.near.value), sub: r.near.reason ?? undefined, tone: (r.near.value ?? 0) > 0 ? 'warn' : 'normal' },
			{ label: 'More than 10% short', value: formatCount(r.below.value), sub: r.below.reason ?? undefined, tone: (r.below.value ?? 0) > 0 ? 'bad' : 'normal' }
		],
		'Attainment is actual divided by target, or target divided by actual for measures where lower is better. ' + r.directionNote + ' KPIs are in different units, so no figure is ever added across them.',
		r.figureNotes
	);
	let c = c0;
	c = summarySection(brand, c, input, r.summary);

	if (input.settings.sections.charts) {
		const counted = r.latest.filter((e) => e.attainment !== null);
		if (counted.length > 0 || r.byDepartment.length > 0) c = heading(brand, c, 'Charts', 150);
		if (counted.length > 0) c = barChart(brand, c, 'Attainment on the latest reading (100% = on target)', [...counted].sort((a, b) => (a.attainment as number) - (b.attainment as number)).map((e) => ({ label: e.metric + (e.department ? ' (' + e.department + ')' : ''), value: e.attainment as number, display: formatPercent(e.attainment), tone: (e.attainment as number) < 1 ? ('bad' as const) : ('normal' as const) })), { maxBars: 20 });
		const dep = r.byDepartment.filter((d) => d.averageAttainment !== null);
		if (dep.length > 1) c = barChart(brand, c, 'Average attainment by department', dep.map((d) => ({ label: d.name, value: d.averageAttainment as number, display: formatPercent(d.averageAttainment) })));
		if (r.periods.length >= 2) {
			const perPeriod = r.periods.map((p) => {
				const l = r.series.map((s) => s.entries.find((e) => e.period === p)).filter((e): e is NonNullable<typeof e> => !!e && e.attainment !== null);
				return { label: p, values: [l.length > 0 ? l.reduce((s, e) => s + (e.attainment as number), 0) / l.length : 0] };
			});
			c = columnChart(brand, c, 'Average attainment by reporting period', perPeriod, ['Average attainment'], (n) => formatPercent(n, 0));
		}
	}

	if (input.settings.sections.tables) {
		const row = (e: KpiEntry) => ({ cells: [e.metric, e.department, e.period, withUnit(e.actual, e.unit), withUnit(e.target, e.unit), e.direction === 'lower' ? 'lower' : 'higher', formatPercent(e.attainment), e.status], color: e.band === 'below' ? ('bad' as const) : e.band === 'near' ? ('warn' as const) : undefined });
		const cols = [{ header: 'KPI', weight: 4 }, { header: 'Department', weight: 2.4 }, { header: 'Period', weight: 1.6 }, { header: 'Actual', weight: 1.8, align: 'right' as const }, { header: 'Target', weight: 1.8, align: 'right' as const }, { header: 'Better', weight: 1.1 }, { header: 'Attainment', weight: 1.6, align: 'right' as const }, { header: 'Status', weight: 1.6 }];
		if (r.attention.length > 0) {
			c = heading(brand, c, 'KPIs that need attention (latest reading)');
			c = table(brand, c, cols, r.attention.map(row));
		} else if (r.latest.length > 0) {
			c = paragraph(brand, c, 'Every KPI with a calculable attainment met its target on the latest reading.', { size: SIZES.small, color: COLORS.muted });
		}
		c = heading(brand, c, 'All KPIs, latest reading');
		c = table(brand, c, cols, r.latest.map(row));
		if (r.byDepartment.length > 0) {
			c = heading(brand, c, 'By department');
			c = table(brand, c, [{ header: 'Department', weight: 4 }, { header: 'KPIs', weight: 1, align: 'right' }, { header: 'Met', weight: 1, align: 'right' }, { header: 'Within 10%', weight: 1.5, align: 'right' }, { header: 'Short', weight: 1.2, align: 'right' }, { header: 'Average attainment', weight: 2.2, align: 'right' }], r.byDepartment.map((d) => ({ cells: [d.name, formatCount(d.kpis), formatCount(d.met), formatCount(d.near), formatCount(d.below), formatPercent(d.averageAttainment)] })));
		}
		const trended = r.series.filter((s) => s.entries.length >= 2);
		if (trended.length > 0) {
			c = heading(brand, c, 'Change over the reporting periods');
			c = table(brand, c, [{ header: 'KPI', weight: 4 }, { header: 'Department', weight: 2.4 }, { header: 'First', weight: 1.8, align: 'right' }, { header: 'Latest', weight: 1.8, align: 'right' }, { header: 'Change', weight: 1.8, align: 'right' }, { header: 'Change %', weight: 1.4, align: 'right' }], trended.map((s) => ({ cells: [s.metric, s.department, withUnit(s.entries[0].actual, s.unit), withUnit(s.latest.actual, s.unit), s.change === null ? 'n/a' : withUnit(s.change, s.unit), formatPercent(s.changePercent)] })));
		}
	}

	c = observationsSection(brand, c, input, r.observations);
	const disc: string[] = [];
	if (r.statusCheck && r.statusCheck.differing > 0) disc.push("The sheet's Status contradicts the attainment on " + r.statusCheck.differing + ' of ' + r.statusCheck.checked + ' reading(s).');
	c = qualitySection(brand, c, input, disc);
	return closeReport(brand, input);
}
