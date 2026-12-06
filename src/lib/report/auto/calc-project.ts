/**
* src/lib/report/auto/calc-project.ts - deterministic figures for the Project
* Status Report. Pure: rows (tasks) in, numbers out.
*
* Definitions (stated in the report):
*   Budget / Actual cost = sums over the tasks that have the value. A cost is
*   compared with a budget only on tasks that have BOTH (a blank is not zero).
*   Variance = actual - budget (positive = over budget).
*   Completion % = the sheet's own percentage, averaged over the tasks (each task
*   counted once); it is also compared with the status counts.
*   Overdue = a task with a due date before the as-of date that is not finished.
*   Late finish = a finished task whose completion date is after its due date.
*   As-of date = the latest valid START or COMPLETION date by default (due dates look
*   ahead and never set the default). The user can choose another date.
*/

import type { Mapping, QualityResult } from './data-quality.js';
import { figure, unavailable, roundMoney, roundNum, DAY_MS, type Figure } from './figures.js';
import { formatMoney, formatPercent, formatDate } from './format.js';
import { byValueDesc, groupRows, labelOf, mapped, numOf, plural, rowList, textOf } from './calc-common.js';
import { totalsObservations } from './totals-notes.js';

export type TaskState = 'done' | 'in-progress' | 'not-started' | 'at-risk' | 'other';

export interface ProjectGroup {
	name: string;
	manager: string;
	tasks: number;
	done: number;
	inProgress: number;
	notStarted: number;
	atRisk: number;
	budget: number | null;
	actual: number | null;
	/** actual - budget on tasks that have both; null when none do. */
	variance: number | null;
	varianceTasks: number;
	percentComplete: number | null;
	overdue: number | null;
}

export interface TaskFlag {
	rowNumber: number;
	project: string;
	task: string;
	message: string;
}

export interface ProjectResult {
	rowsUsed: number;
	projects: Figure;
	tasks: Figure;
	budget: Figure;
	actual: Figure;
	variance: Figure;
	variancePercent: Figure;
	percentComplete: Figure;
	overdueTasks: Figure;
	lateFinishes: Figure;
	asOf: number | null;
	asOfIsDefault: boolean;
	asOfBasis: string;
	states: Record<TaskState, number>;
	figureNotes: string[];
	byProject: ProjectGroup[];
	byManager: Array<{ name: string; projects: number; tasks: number; done: number; atRisk: number }>;
	atRiskTasks: TaskFlag[];
	overdueList: TaskFlag[];
	lateList: TaskFlag[];
	summary: string[];
	observations: string[];
}

interface P {
	row: number;
	project: string;
	manager: string;
	task: string;
	state: TaskState;
	rawStatus: string;
	start: number | null;
	due: number | null;
	done: number | null;
	budget: number | null;
	actual: number | null;
	pct: number | null;
}

const LIST_CAP = 20;

export function taskState(status: string): TaskState {
	const s = status.trim().toLowerCase();
	if (/^(complete|completed|done|closed|finished)$/.test(s)) return 'done';
	if (/^(in progress|in-progress|active|started|ongoing|open|working)$/.test(s)) return 'in-progress';
	if (/^(not started|not-started|todo|to do|planned|pending|queued|backlog|new)$/.test(s)) return 'not-started';
	if (/^(at risk|at-risk|blocked|delayed|late|behind|off track|off-track|overdue)$/.test(s)) return 'at-risk';
	return 'other';
}

/** Latest valid START or COMPLETION date; due dates are never used for the default. */
export function defaultProjectAsOf(rows: Array<{ start: number | null; done: number | null }>): number | null {
	let latest: number | null = null;
	for (const p of rows) for (const d of [p.start, p.done]) if (d !== null && (latest === null || d > latest)) latest = d;
	return latest;
}

function groupOfProject(name: string, items: P[], asOf: number | null): ProjectGroup {
	const withB = items.filter((p) => p.budget !== null);
	const withA = items.filter((p) => p.actual !== null);
	const both = items.filter((p) => p.budget !== null && p.actual !== null);
	const withPct = items.filter((p) => p.pct !== null);
	const isOverdue = (p: P) => asOf !== null && p.due !== null && p.state !== 'done' && p.due < asOf;
	const dueKnown = items.every((p) => p.state === 'done' || p.due !== null);
	return {
		name,
		manager: [...new Set(items.map((p) => p.manager).filter((m) => m !== ''))].join(', '),
		tasks: items.length,
		done: items.filter((p) => p.state === 'done').length,
		inProgress: items.filter((p) => p.state === 'in-progress').length,
		notStarted: items.filter((p) => p.state === 'not-started').length,
		atRisk: items.filter((p) => p.state === 'at-risk').length,
		budget: withB.length > 0 ? roundMoney(withB.reduce((s, p) => s + (p.budget as number), 0)) : null,
		actual: withA.length > 0 ? roundMoney(withA.reduce((s, p) => s + (p.actual as number), 0)) : null,
		variance: both.length > 0 ? roundMoney(both.reduce((s, p) => s + (p.actual as number) - (p.budget as number), 0)) : null,
		varianceTasks: both.length,
		percentComplete: withPct.length > 0 ? withPct.reduce((s, p) => s + (p.pct as number), 0) / withPct.length : null,
		overdue: asOf === null || !dueKnown ? null : items.filter(isOverdue).length
	};
}

export function calculateProject(quality: QualityResult, mapping: Mapping, options: { currency?: string; asOf?: number | null } = {}): ProjectResult {
	const cur = options.currency ?? 'USD';
	const money = (n: number | null) => formatMoney(n, cur);
	const has = (k: string) => mapped(mapping, k);
	const usable = has('projectName') && has('status');
	const figureNotes: string[] = [];

	const rows: P[] = (usable ? quality.valid : []).map((v) => ({
		row: v.rowNumber,
		project: labelOf(v, 'projectName', 'project'),
		manager: has('manager') ? textOf(v.values.manager) : '',
		task: has('task') ? textOf(v.values.task) : '',
		state: taskState(textOf(v.values.status)),
		rawStatus: textOf(v.values.status),
		start: has('startDate') ? numOf(v.values.startDate) : null,
		due: has('dueDate') ? numOf(v.values.dueDate) : null,
		done: has('completionDate') ? numOf(v.values.completionDate) : null,
		budget: has('budget') ? numOf(v.values.budget) : null,
		actual: has('actualCost') ? numOf(v.values.actualCost) : null,
		pct: has('percentComplete') ? numOf(v.values.percentComplete) : null
	}));
	const n = rows.length;
	const none = unavailable(usable ? 'No usable rows' : 'No Project Name or Status column was found');

	const asOfDefault = defaultProjectAsOf(rows);
	const asOf = options.asOf !== undefined && options.asOf !== null ? options.asOf : asOfDefault;
	const asOfIsDefault = options.asOf === undefined || options.asOf === null;
	const asOfBasis = asOfIsDefault ? (asOf === null ? 'No valid start or completion date was found to use as the as-of date' : 'The latest valid start or completion date in the data (due dates are not used for this default)') : 'Chosen by the user';

	const states: Record<TaskState, number> = { done: 0, 'in-progress': 0, 'not-started': 0, 'at-risk': 0, other: 0 };
	for (const p of rows) states[p.state]++;
	const otherStatuses = [...new Set(rows.filter((p) => p.state === 'other').map((p) => p.rawStatus))];
	if (otherStatuses.length > 0) figureNotes.push('The status ' + otherStatuses.slice(0, 5).map((s) => "'" + s + "'").join(', ') + ' was not recognised as done, in progress, not started or at risk; ' + plural(states.other, 'task') + ' are counted as "other".');

	const withB = rows.filter((p) => p.budget !== null);
	const withA = rows.filter((p) => p.actual !== null);
	const both = rows.filter((p) => p.budget !== null && p.actual !== null);
	if (has('budget') && withB.length < n) figureNotes.push('Budget is blank on ' + plural(n - withB.length, 'task') + '; the budget total covers only the tasks that have one.');
	if (has('actualCost') && withA.length < n) figureNotes.push('Actual Cost is blank on ' + plural(n - withA.length, 'task') + '; the cost total covers only the tasks that have one.');
	if (both.length > 0 && (both.length < withB.length || both.length < withA.length)) figureNotes.push('The variance compares cost with budget only on the ' + plural(both.length, 'task') + ' that have both.');

	const budget: Figure = !has('budget') ? unavailable('No Budget column') : n === 0 ? none : withB.length === 0 ? unavailable('Budget is blank on every task') : figure(roundMoney(withB.reduce((s, p) => s + (p.budget as number), 0)));
	const actual: Figure = !has('actualCost') ? unavailable('No Actual Cost column') : n === 0 ? none : withA.length === 0 ? unavailable('Actual Cost is blank on every task') : figure(roundMoney(withA.reduce((s, p) => s + (p.actual as number), 0)));
	const varianceValue = both.length > 0 ? roundMoney(both.reduce((s, p) => s + (p.actual as number) - (p.budget as number), 0)) : null;
	const varianceBudget = both.reduce((s, p) => s + (p.budget as number), 0);
	const variance: Figure = varianceValue === null ? unavailable(!has('budget') || !has('actualCost') ? 'Needs both a Budget and an Actual Cost column' : 'No task has both a budget and an actual cost') : figure(varianceValue);
	const variancePercent: Figure = varianceValue === null ? unavailable(variance.reason ?? '') : varianceBudget > 0 ? figure(varianceValue / varianceBudget) : unavailable('The compared budgets add up to zero');

	const withPct = rows.filter((p) => p.pct !== null);
	const percentComplete: Figure = !has('percentComplete') ? unavailable('No Completion Percentage column') : n === 0 ? none : withPct.length === 0 ? unavailable('Completion Percentage is blank on every task') : figure(roundNum(withPct.reduce((s, p) => s + (p.pct as number), 0) / withPct.length));
	if (withPct.some((p) => (p.pct as number) > 1.0001 || (p.pct as number) < 0)) figureNotes.push('Some Completion Percentage values are outside 0 to 100% (or are written as whole numbers); the average may be wrong.');

	const unfinished = rows.filter((p) => p.state !== 'done');
	const dueMissing = unfinished.filter((p) => p.due === null);
	const overdueRows = asOf === null ? [] : unfinished.filter((p) => p.due !== null && p.due < asOf);
	const overdueTasks: Figure = !has('dueDate') ? unavailable('No Due Date column') : asOf === null ? unavailable('No as-of date') : n === 0 ? none : dueMissing.length > 0 ? unavailable('Due Date is blank on ' + plural(dueMissing.length, 'unfinished task')) : figure(overdueRows.length);
	const finished = rows.filter((p) => p.state === 'done' && p.due !== null && p.done !== null);
	const lateRows = finished.filter((p) => (p.done as number) > (p.due as number));
	const lateFinishes: Figure = !has('completionDate') || !has('dueDate') ? unavailable('Needs both a Due Date and a Completion Date column') : n === 0 ? none : figure(lateRows.length);

	const flag = (p: P, message: string): TaskFlag => ({ rowNumber: p.row, project: p.project, task: p.task, message });
	const days = (a: number, b: number) => Math.round((a - b) / DAY_MS);
	const overdueList = overdueRows.sort((a, b) => (a.due as number) - (b.due as number) || a.row - b.row).slice(0, LIST_CAP).map((p) => flag(p, days(asOf as number, p.due as number) + ' day(s) past its due date of ' + formatDate(p.due) + ' (' + p.rawStatus + ').'));
	const lateList = lateRows.sort((a, b) => (b.done as number) - (b.due as number) - ((a.done as number) - (a.due as number)) || a.row - b.row).slice(0, LIST_CAP).map((p) => flag(p, 'Finished ' + days(p.done as number, p.due as number) + ' day(s) after its due date of ' + formatDate(p.due) + '.'));
	const atRiskTasks = rows.filter((p) => p.state === 'at-risk').slice(0, LIST_CAP).map((p) => flag(p, 'Marked ' + p.rawStatus + (p.pct !== null ? ' at ' + formatPercent(p.pct, 0) + ' complete' : '') + '.'));

	const byProject = byValueDesc([...groupRows(rows, (p) => p.project)].map(([name, l]) => groupOfProject(name, l, asOf)), (g) => g.tasks);
	const mgr = has('manager') ? [...groupRows(rows.filter((p) => p.manager !== ''), (p) => p.manager)].map(([name, l]) => ({ name, projects: new Set(l.map((p) => p.project)).size, tasks: l.length, done: l.filter((p) => p.state === 'done').length, atRisk: l.filter((p) => p.state === 'at-risk').length })) : [];
	const byManager = byValueDesc(mgr, (g) => g.tasks);

	const summary: string[] = [];
	if (n > 0) {
		summary.push(plural(byProject.length, 'project') + ' with ' + plural(n, 'task') + ': ' + states.done + ' done, ' + states['in-progress'] + ' in progress, ' + states['not-started'] + ' not started and ' + states['at-risk'] + ' at risk' + (states.other > 0 ? ' (and ' + states.other + ' other)' : '') + '.');
		if (percentComplete.value !== null) summary.push('Average completion is ' + formatPercent(percentComplete.value, 1) + ' across the tasks.');
		if (actual.value !== null && budget.value !== null) {
			summary.push('Actual cost is ' + money(actual.value) + ' against a budget of ' + money(budget.value) + (variance.value !== null ? '; on the tasks that have both, cost is ' + money(Math.abs(variance.value)) + (variance.value > 0 ? ' over' : variance.value < 0 ? ' under' : ' on') + ' budget (' + formatPercent(Math.abs(variancePercent.value ?? 0)) + ').' : '.'));
		}
		if (overdueTasks.value !== null) summary.push(plural(overdueTasks.value, 'unfinished task') + ' ' + (overdueTasks.value === 1 ? 'is' : 'are') + ' past due as of ' + formatDate(asOf) + '.');
	}
	if (quality.excluded.length > 0) summary.push(plural(quality.excluded.length, 'row') + ' could not be used and are left out of every figure. See the data quality section.');

	const observations: string[] = [];
	const costly = byProject.filter((g) => g.variance !== null).sort((a, b) => (b.variance as number) - (a.variance as number) || a.name.localeCompare(b.name));
	if (costly.length >= 2) observations.push('The project furthest over budget is ' + costly[0].name + ' (' + money(costly[0].variance) + '); the furthest under is ' + costly[costly.length - 1].name + ' (' + money(costly[costly.length - 1].variance) + ').');
	const risky = byProject.filter((g) => g.atRisk > 0).sort((a, b) => b.atRisk - a.atRisk || a.name.localeCompare(b.name));
	if (risky.length > 0) observations.push(risky[0].name + ' has the most tasks at risk (' + risky[0].atRisk + ' of ' + risky[0].tasks + ').');
	if (lateRows.length > 0) observations.push(plural(lateRows.length, 'finished task') + ' ' + (lateRows.length === 1 ? 'was' : 'were') + ' completed after the due date.');
	const inconsistent = rows.filter((p) => (p.state === 'done') !== (p.done !== null) && has('completionDate'));
	if (inconsistent.length > 0) observations.push(plural(inconsistent.length, 'task') + ' have a status that disagrees with the completion date (rows ' + rowList(inconsistent.map((p) => p.row)) + ').');
	const pctMismatch = rows.filter((p) => p.pct !== null && ((p.state === 'done' && p.pct < 0.999) || (p.state === 'not-started' && p.pct > 0.001)));
	if (pctMismatch.length > 0) observations.push(plural(pctMismatch.length, 'task') + ' have a completion percentage that disagrees with the status (rows ' + rowList(pctMismatch.map((p) => p.row)) + ').');

	observations.push(...totalsObservations(quality, (x) => money(x)));

	return { rowsUsed: n, projects: n === 0 ? none : figure(byProject.length), tasks: n === 0 ? none : figure(n), budget, actual, variance, variancePercent, percentComplete, overdueTasks, lateFinishes, asOf, asOfIsDefault, asOfBasis, states, figureNotes, byProject, byManager, atRiskTasks, overdueList, lateList, summary, observations };
}
