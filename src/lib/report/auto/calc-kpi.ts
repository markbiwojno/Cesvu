/**
* src/lib/report/auto/calc-kpi.ts - deterministic figures for the Business KPI
* Report. Pure: rows in, numbers out.
*
* KPI values come in different units (dollars, percentages, minutes, counts), so
* NOTHING is ever added up across KPIs. Every figure is per KPI or a count.
*
* Definitions (stated in the report):
*   Attainment = Actual / Target for measures where higher is better, and
*   Target / Actual where lower is better (response time, cost, cycle time).
*   Direction is read from the sheet itself: when the sheet has a Performance
*   Percentage column, a KPI is "lower is better" only if that column equals
*   Target / Actual on EVERY one of its rows and Actual / Target on none. Without
*   a Performance column, every KPI is treated as higher-is-better and the report
*   says so (it never guesses from the metric's name).
*   Status: the sheet's own Status when present; the report also counts attainment
*   bands (met: >= 100%, near: 90-99.99%, below: < 90%), clearly labelled as such.
*   Trend = the first reporting period against the last, per KPI, by Actual.
*/

import type { Mapping, QualityResult } from './data-quality.js';
import { figure, unavailable, type Figure } from './figures.js';
import { formatPercent, formatDecimal } from './format.js';
import { byValueDesc, groupRows, labelOf, mapped, numOf, plural, textOf } from './calc-common.js';
import { totalsObservations } from './totals-notes.js';

export const MET = 1;
export const NEAR = 0.9;

export type Direction = 'higher' | 'lower';
export type Band = 'met' | 'near' | 'below';

export interface KpiEntry {
	rowNumber: number;
	metric: string;
	department: string;
	period: string;
	unit: string;
	actual: number;
	target: number;
	direction: Direction;
	/** Attainment: higher-is-better actual/target, lower-is-better target/actual; null when it cannot be worked out. */
	attainment: number | null;
	band: Band | null;
	status: string;
}

export interface KpiSeries {
	metric: string;
	department: string;
	unit: string;
	direction: Direction;
	directionBasis: string;
	entries: Array<{ period: string; actual: number; target: number; attainment: number | null }>;
	latest: KpiEntry;
	/** Change in Actual from the first to the last period; null for one period. */
	change: number | null;
	changePercent: number | null;
}

export interface KpiResult {
	rowsUsed: number;
	kpis: Figure;
	readings: Figure;
	met: Figure;
	near: Figure;
	below: Figure;
	averageAttainment: Figure;
	periods: string[];
	latestPeriod: string | null;
	directionNote: string;
	figureNotes: string[];
	series: KpiSeries[];
	latest: KpiEntry[];
	byDepartment: Array<{ name: string; kpis: number; met: number; near: number; below: number; averageAttainment: number | null }>;
	statusCounts: Array<{ status: string; count: number }>;
	statusCheck: { checked: number; differing: number } | null;
	attention: KpiEntry[];
	summary: string[];
	observations: string[];
}

interface P {
	row: number;
	metric: string;
	department: string;
	period: string;
	unit: string;
	actual: number;
	target: number;
	performance: number | null;
	status: string;
}

export const bandOf = (a: number | null): Band | null => (a === null ? null : a >= MET - 1e-9 ? 'met' : a >= NEAR - 1e-9 ? 'near' : 'below');

/** Read each KPI's direction from the sheet's Performance column; null basis text explains what was done. */
export function directionsFrom(rows: P[], hasPerformance: boolean): Map<string, { direction: Direction; basis: string }> {
	const out = new Map<string, { direction: Direction; basis: string }>();
	const byMetric = groupRows(rows, (p) => p.metric + '\u0001' + p.unit);
	for (const [key, list] of byMetric) {
		if (!hasPerformance) {
			out.set(key, { direction: 'higher', basis: 'no Performance Percentage column, so higher is assumed better' });
			continue;
		}
		const tested = list.filter((p) => p.performance !== null && p.target !== 0 && p.actual !== 0);
		if (tested.length === 0) {
			out.set(key, { direction: 'higher', basis: 'no row to test the direction on, so higher is assumed better' });
			continue;
		}
		const same = (p: P, v: number) => Math.abs((p.performance as number) - v) <= 0.005;
		const asHigher = tested.every((p) => same(p, p.actual / p.target));
		const asLower = tested.every((p) => same(p, p.target / p.actual));
		if (asLower && !asHigher) out.set(key, { direction: 'lower', basis: "the sheet's Performance Percentage equals Target / Actual on every row" });
		else out.set(key, { direction: 'higher', basis: asHigher ? "the sheet's Performance Percentage equals Actual / Target" : "the sheet's Performance Percentage fits neither rule on every row, so higher is assumed better" });
	}
	return out;
}

export function calculateKpi(quality: QualityResult, mapping: Mapping): KpiResult {
	const has = (k: string) => mapped(mapping, k);
	const usable = has('metric') && has('actual') && has('target');
	const figureNotes: string[] = [];

	const rows: P[] = (usable ? quality.valid : []).map((v) => ({
		row: v.rowNumber,
		metric: labelOf(v, 'metric', 'metric'),
		department: has('department') ? textOf(v.values.department) : '',
		period: has('period') ? textOf(v.values.period) : '',
		unit: has('unit') ? textOf(v.values.unit) : '',
		actual: numOf(v.values.actual) as number,
		target: numOf(v.values.target) as number,
		performance: has('performance') ? numOf(v.values.performance) : null,
		status: has('status') ? textOf(v.values.status) : ''
	}));
	const n = rows.length;
	const none = unavailable(usable ? 'No usable rows' : 'No Metric Name, Actual Value or Target Value column was found');

	const dirs = directionsFrom(rows, has('performance'));
	const lowerCount = [...dirs.values()].filter((d) => d.direction === 'lower').length;
	const directionNote = !has('performance')
		? 'There is no Performance Percentage column to read each KPI\'s direction from, so every KPI is treated as higher-is-better.'
		: lowerCount > 0
			? plural(lowerCount, 'KPI') + ' ' + (lowerCount === 1 ? 'is' : 'are') + ' measured as lower-is-better, worked out from the sheet\'s own Performance Percentage column (not from the names).'
			: 'Every KPI is higher-is-better, as the sheet\'s Performance Percentage column shows.';

	const entries: KpiEntry[] = rows.map((p) => {
		const d = dirs.get(p.metric + '\u0001' + p.unit) as { direction: Direction };
		let attainment: number | null = null;
		if (d.direction === 'higher') attainment = p.target !== 0 ? p.actual / p.target : null;
		else attainment = p.actual !== 0 ? p.target / p.actual : null;
		return { rowNumber: p.row, metric: p.metric, department: p.department, period: p.period, unit: p.unit, actual: p.actual, target: p.target, direction: d.direction, attainment, band: bandOf(attainment), status: p.status };
	});
	const noAttain = entries.filter((e) => e.attainment === null);
	if (noAttain.length > 0) figureNotes.push('Attainment cannot be worked out on ' + plural(noAttain.length, 'reading') + ' (a zero target or actual), so they are left out of the counts (rows ' + noAttain.slice(0, 8).map((e) => e.rowNumber).join(', ') + ').');

	const periods = [...new Set(entries.map((e) => e.period).filter((p) => p !== ''))].sort();
	const latestPeriod = periods.length > 0 ? periods[periods.length - 1] : null;

	// series per KPI (metric + unit + department)
	const seriesMap = groupRows(entries, (e) => e.metric + '\u0001' + e.unit + '\u0001' + e.department);
	const series: KpiSeries[] = [...seriesMap].map(([, list]) => {
		const sorted = [...list].sort((a, b) => a.period.localeCompare(b.period) || a.rowNumber - b.rowNumber);
		const first = sorted[0];
		const last = sorted[sorted.length - 1];
		const d = dirs.get(last.metric + '\u0001' + last.unit) as { basis: string };
		return {
			metric: last.metric,
			department: last.department,
			unit: last.unit,
			direction: last.direction,
			directionBasis: d.basis,
			entries: sorted.map((e) => ({ period: e.period, actual: e.actual, target: e.target, attainment: e.attainment })),
			latest: last,
			change: sorted.length >= 2 ? last.actual - first.actual : null,
			changePercent: sorted.length >= 2 && first.actual !== 0 ? (last.actual - first.actual) / Math.abs(first.actual) : null
		};
	}).sort((a, b) => a.department.localeCompare(b.department) || a.metric.localeCompare(b.metric));

	const latest = series.map((s) => s.latest);
	const counted = latest.filter((e) => e.band !== null);
	const count = (b: Band) => counted.filter((e) => e.band === b).length;
	const att = counted.map((e) => e.attainment as number);
	const averageAttainment: Figure = counted.length === 0 ? unavailable(n === 0 ? none.reason ?? '' : 'No KPI has an attainment') : figure(att.reduce((s, a) => s + a, 0) / att.length);

	const byDepartment = has('department')
		? byValueDesc([...groupRows(latest.filter((e) => e.department !== ''), (e) => e.department)].map(([name, l]) => {
				const c = l.filter((e) => e.band !== null);
				return { name, kpis: l.length, met: c.filter((e) => e.band === 'met').length, near: c.filter((e) => e.band === 'near').length, below: c.filter((e) => e.band === 'below').length, averageAttainment: c.length > 0 ? c.reduce((s, e) => s + (e.attainment as number), 0) / c.length : null };
			}), (g) => g.kpis)
		: [];

	const statusCounts = has('status') ? [...groupRows(latest.filter((e) => e.status !== ''), (e) => e.status)].map(([status, l]) => ({ status, count: l.length })).sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)) : [];
	// Does the sheet's own Status agree with attainment? Only a clear contradiction counts.
	let statusChecked = 0;
	let statusDiffering = 0;
	if (has('status')) {
		for (const e of entries) {
			if (e.status === '' || e.attainment === null) continue;
			const s = e.status.toLowerCase();
			const positive = /on track|met|green|achieved|ahead/.test(s);
			const negative = /behind|off track|red|missed|failed/.test(s);
			if (!positive && !negative) continue;
			statusChecked++;
			if ((positive && e.attainment < NEAR) || (negative && e.attainment >= MET)) statusDiffering++;
		}
	}

	const attention = [...latest].filter((e) => e.band === 'below' || e.band === 'near').sort((a, b) => (a.attainment as number) - (b.attainment as number) || a.metric.localeCompare(b.metric)).slice(0, 15);

	const summary: string[] = [];
	if (n > 0) {
		summary.push(plural(series.length, 'KPI') + ' tracked over ' + plural(periods.length || 1, 'reporting period') + (latestPeriod ? ' (latest: ' + latestPeriod + ')' : '') + '. On the latest reading, ' + count('met') + ' met or beat target, ' + count('near') + ' are within 10% of it and ' + count('below') + ' are more than 10% short.');
		if (averageAttainment.value !== null) summary.push('Average attainment across the KPIs is ' + formatPercent(averageAttainment.value) + '. This is an average of percentages; the KPIs are in different units and are never added together.');
	}
	if (quality.excluded.length > 0) summary.push(plural(quality.excluded.length, 'row') + ' could not be used and are left out of every figure. See the data quality section.');

	const observations: string[] = [];
	observations.push(directionNote);
	const sortedAtt = [...counted].sort((a, b) => (a.attainment as number) - (b.attainment as number) || a.metric.localeCompare(b.metric));
	if (sortedAtt.length >= 2) {
		const low = sortedAtt[0];
		const high = sortedAtt[sortedAtt.length - 1];
		const lowName = low.metric + (low.department ? ' (' + low.department + ')' : '');
		// Only call a KPI "below target" when it is; if every KPI met target, say that instead.
		observations.push(
			(low.attainment as number) < MET
				? 'The KPI furthest below target is ' + lowName + ' at ' + formatPercent(low.attainment) + '; the furthest ahead is ' + high.metric + ' at ' + formatPercent(high.attainment) + '.'
				: 'Every KPI met its target on the latest reading; the smallest margin is ' + lowName + ' at ' + formatPercent(low.attainment) + ' and the largest is ' + high.metric + ' at ' + formatPercent(high.attainment) + '.'
		);
	}
	const worseDept = byDepartment.filter((d) => d.averageAttainment !== null).sort((a, b) => (a.averageAttainment as number) - (b.averageAttainment as number) || a.name.localeCompare(b.name));
	if (worseDept.length >= 2) observations.push('By department, ' + worseDept[0].name + ' has the lowest average attainment (' + formatPercent(worseDept[0].averageAttainment) + ') and ' + worseDept[worseDept.length - 1].name + ' the highest (' + formatPercent(worseDept[worseDept.length - 1].averageAttainment) + ').');
	const slipping = series.filter((s) => s.entries.length >= 2 && s.entries[0].attainment !== null && s.latest.attainment !== null && (s.latest.attainment as number) < (s.entries[0].attainment as number) - 0.05);
	if (slipping.length > 0) observations.push(plural(slipping.length, 'KPI') + ' ' + (slipping.length === 1 ? 'is' : 'are') + ' further from target now than in the first period (for example ' + slipping[0].metric + ').');
	if (statusDiffering > 0) observations.push('The sheet\'s Status contradicts the attainment on ' + statusDiffering + ' of ' + statusChecked + ' reading(s) that carry a clear status.');
	observations.push(...totalsObservations(quality, (x) => formatDecimal(x, 2)));

	return {
		rowsUsed: n,
		kpis: n === 0 ? none : figure(series.length),
		readings: n === 0 ? none : figure(n),
		met: n === 0 ? none : figure(count('met')),
		near: n === 0 ? none : figure(count('near')),
		below: n === 0 ? none : figure(count('below')),
		averageAttainment,
		periods,
		latestPeriod,
		directionNote,
		figureNotes,
		series,
		latest,
		byDepartment,
		statusCounts,
		statusCheck: has('status') ? { checked: statusChecked, differing: statusDiffering } : null,
		attention,
		summary,
		observations
	};
}
