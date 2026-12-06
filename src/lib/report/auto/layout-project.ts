/**
* src/lib/report/auto/layout-project.ts - the Project Status page layout.
* Leads with task status, completion and cost against budget; then projects,
* managers, and the tasks that are overdue, at risk or finished late.
*/

import { formatMoney, formatPercent, formatFigureMoney, formatCount, formatDate } from './format.js';
import type { ProjectResult, TaskFlag } from './calc-project.js';
import { heading, paragraph, COLORS, SIZES } from './brand.js';
import { table, barChart } from './blocks.js';
import type { LayoutInput } from './layout-financial.js';
import type { DrawResult, Fonts } from './report-module.js';
import { openReport, closeReport, summarySection, observationsSection, qualitySection } from './layout-kit.js';

export async function drawProjectReport(fonts: Fonts, input: LayoutInput, r: ProjectResult): Promise<DrawResult> {
	const cur = input.settings.currency;
	const money = (n: number | null) => formatMoney(n, cur);
	const s = r.states;
	const { brand, c: c0 } = await openReport(
		fonts,
		input,
		[
			{ label: 'Projects and tasks', value: formatCount(r.projects.value) + ' / ' + formatCount(r.tasks.value), sub: r.projects.reason ?? s.done + ' done, ' + s['in-progress'] + ' active, ' + s['not-started'] + ' new' },
			{ label: 'Average completion', value: formatPercent(r.percentComplete.value, 1), sub: r.percentComplete.reason ?? undefined },
			{ label: 'Cost against budget', value: formatFigureMoney(r.actual, cur), sub: r.actual.reason ?? 'Budget ' + formatFigureMoney(r.budget, cur) },
			{ label: 'Overdue as of ' + formatDate(r.asOf), value: formatCount(r.overdueTasks.value), sub: r.overdueTasks.reason ?? (s['at-risk'] + ' at risk'), tone: (r.overdueTasks.value ?? 0) > 0 ? 'warn' : 'normal' }
		],
		'Cost and budget are added over the tasks that have a value; the variance compares them only on tasks that have both. Overdue means unfinished with a due date before the as-of date (' + formatDate(r.asOf) + ': ' + r.asOfBasis.charAt(0).toLowerCase() + r.asOfBasis.slice(1) + ').',
		r.figureNotes
	);
	let c = c0;
	c = summarySection(brand, c, input, r.summary);

	if (input.settings.sections.charts && r.byProject.length > 0) {
		c = heading(brand, c, 'Charts', 150);
		c = barChart(brand, c, 'Average completion by project', r.byProject.filter((g) => g.percentComplete !== null).map((g) => ({ label: g.name, value: g.percentComplete as number, display: formatPercent(g.percentComplete, 0) })));
		const v = r.byProject.filter((g) => g.variance !== null);
		if (v.length > 0) c = barChart(brand, c, 'Cost against budget by project (negative = under budget)', v.map((g) => ({ label: g.name, value: g.variance as number, display: money(g.variance), tone: (g.variance as number) > 0 ? ('bad' as const) : ('normal' as const) })));
	}

	const flagTable = (title: string, list: TaskFlag[]) => {
		if (list.length === 0) return;
		c = heading(brand, c, title);
		c = table(brand, c, [{ header: 'Row', weight: 1 }, { header: 'Project', weight: 3 }, { header: 'Task', weight: 4 }, { header: 'Detail', weight: 5 }], list.map((f) => ({ cells: [String(f.rowNumber), f.project, f.task, f.message] })));
	};

	if (input.settings.sections.tables) {
		c = heading(brand, c, 'By project');
		c = table(brand, c, [{ header: 'Project', weight: 3 }, { header: 'Tasks', weight: 1, align: 'right' }, { header: 'Done', weight: 1, align: 'right' }, { header: 'At risk', weight: 1.2, align: 'right' }, { header: '% done', weight: 1.3, align: 'right' }, { header: 'Budget', weight: 2, align: 'right' }, { header: 'Cost', weight: 2, align: 'right' }, { header: 'Variance', weight: 2, align: 'right' }, { header: 'Overdue', weight: 1.5, align: 'right' }], r.byProject.map((g) => ({ cells: [g.name, formatCount(g.tasks), formatCount(g.done), formatCount(g.atRisk), formatPercent(g.percentComplete, 0), money(g.budget), money(g.actual), money(g.variance), formatCount(g.overdue)], color: g.variance !== null && g.variance > 0 ? ('warn' as const) : undefined })));
		if (r.byManager.length > 0) {
			c = heading(brand, c, 'By project manager');
			c = table(brand, c, [{ header: 'Manager', weight: 4 }, { header: 'Projects', weight: 1.4, align: 'right' }, { header: 'Tasks', weight: 1.2, align: 'right' }, { header: 'Done', weight: 1.2, align: 'right' }, { header: 'At risk', weight: 1.3, align: 'right' }], r.byManager.map((g) => ({ cells: [g.name, formatCount(g.projects), formatCount(g.tasks), formatCount(g.done), formatCount(g.atRisk)] })));
		}
		flagTable('Tasks at risk', r.atRiskTasks);
		flagTable('Overdue tasks (as of ' + formatDate(r.asOf) + ')', r.overdueList);
		flagTable('Tasks finished after their due date', r.lateList);
		if (r.overdueList.length === 0 && r.overdueTasks.value === 0) c = paragraph(brand, c, 'No unfinished task is past its due date as of ' + formatDate(r.asOf) + '.', { size: SIZES.small, color: COLORS.muted });
	}

	c = observationsSection(brand, c, input, r.observations);
	c = qualitySection(brand, c, input, []);
	return closeReport(brand, input);
}
