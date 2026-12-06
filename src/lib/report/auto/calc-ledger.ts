/**
* src/lib/report/auto/calc-ledger.ts - deterministic figures for an invoice
* ledger: Accounts Receivable now, Accounts Payable later (only the party word
* and field key differ). Pure: rows in, numbers out.
*
* Definitions (stated in the report):
*   Outstanding = Invoice total - Amount paid, recalculated for every row. The
*   sheet's own Outstanding Balance column is only cross-checked.
*   As-of date = the selected date. By default the latest valid INVOICE or
*   PAYMENT date; due dates never set the default (they look ahead).
*   Days past due = as-of date - due date, for rows with money outstanding.
*   Aging buckets: not yet due, 1-30, 31-60, 61-90, over 90 days past due.
*   Due dates ARE used for overdue and aging.
*
* Unavailable is never zero. Overpayments (paid more than invoiced) are shown
* as credits, not hidden inside the aging buckets.
*/

import type { Mapping, QualityResult } from './data-quality.js';
import { figure, unavailable, roundMoney, DAY_MS, type Figure } from './figures.js';
import { formatMoney, formatPercent, formatDate, formatDecimal } from './format.js';

export interface LedgerOptions {
	currency?: string;
	/** Selected as-of date (epoch ms, UTC). Omit to use the default. */
	asOf?: number | null;
	/** "customer" or "vendor": wording in the report. */
	party?: 'customer' | 'vendor';
	/** The catalog field key that holds the party name ("customer" or "vendor"). */
	partyKey?: string;
}

export interface AgingBucket {
	label: string;
	/** Days past due: inclusive range; null max = no upper limit. */
	minDays: number;
	maxDays: number | null;
	invoices: number;
	amount: number;
}

export interface PartySummary {
	name: string;
	invoices: number;
	invoiced: number;
	paid: number;
	outstanding: number;
	overdue: number;
}

export interface LedgerFlag {
	kind: 'overpaid' | 'paid-before-invoice' | 'due-before-invoice' | 'stored-balance' | 'stored-status';
	rowNumber: number;
	message: string;
}

export interface LedgerResult {
	rowsUsed: number;
	invoiced: Figure;
	paid: Figure;
	outstanding: Figure;
	overdue: Figure;
	overdueShare: Figure;
	collectionRate: Figure;
	avgDaysToPay: Figure;
	avgDaysToPayNote: string;
	/** Selected as-of date, or null when no valid date exists to default to. */
	asOf: number | null;
	asOfIsDefault: boolean;
	asOfBasis: string;
	/** First and last invoice/payment date in the data. */
	period: { start: number | null; end: number | null };
	aging: AgingBucket[];
	agingNote: string;
	/** Rows with money outstanding that could not be aged. */
	unaged: number;
	parties: PartySummary[];
	credits: { count: number; amount: number };
	openInvoices: number;
	flags: LedgerFlag[];
	storedBalance: { checked: number; differing: number } | null;
	storedStatus: { checked: number; differing: number } | null;
	summary: string[];
	observations: string[];
}

export const AGING_BUCKETS: Array<Pick<AgingBucket, 'label' | 'minDays' | 'maxDays'>> = [
	{ label: 'Not yet due', minDays: -Infinity, maxDays: 0 },
	{ label: '1-30 days past due', minDays: 1, maxDays: 30 },
	{ label: '31-60 days past due', minDays: 31, maxDays: 60 },
	{ label: '61-90 days past due', minDays: 61, maxDays: 90 },
	{ label: 'Over 90 days past due', minDays: 91, maxDays: null }
];

export const MAX_FLAGS = 25;
const TOP_PARTIES = 5;
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** Latest valid invoice or payment date in the valid rows; due dates are ignored. */
export function defaultAsOf(quality: QualityResult, mapping: Mapping): number | null {
	let latest: number | null = null;
	for (const row of quality.valid) {
		for (const key of ['invoiceDate', 'payDate']) {
			if (mapping[key] === null || mapping[key] === undefined) continue;
			const v = num(row.values[key]);
			if (v !== null && (latest === null || v > latest)) latest = v;
		}
	}
	return latest;
}

function bucketIndex(days: number): number {
	return AGING_BUCKETS.findIndex((b) => days >= b.minDays && (b.maxDays === null || days <= b.maxDays));
}

export function calculateLedger(quality: QualityResult, mapping: Mapping, options: LedgerOptions = {}): LedgerResult {
	const cur = options.currency ?? 'USD';
	const money = (n: number | null) => formatMoney(n, cur);
	const party = options.party ?? 'customer';
	const partyKey = options.partyKey ?? 'customer';
	const has = (key: string) => mapping[key] !== null && mapping[key] !== undefined;

	// Invoice Total and Amount Paid are what every figure is built from: without a column for either, nothing is calculated (never read as 0).
	const usable = has('total') && has('paid');
	const rowsToUse = usable ? quality.valid : [];
	const asOfDefault = defaultAsOf(quality, mapping);
	const asOf = options.asOf !== undefined && options.asOf !== null ? options.asOf : asOfDefault;
	const asOfIsDefault = options.asOf === undefined || options.asOf === null;
	const asOfBasis = asOfIsDefault
		? asOf === null
			? 'No valid invoice or payment date was found to use as the as-of date'
			: 'The latest valid invoice or payment date in the data (due dates are not used for this default)'
		: 'Chosen by the user';

	const flags: LedgerFlag[] = [];
	const flag = (f: LedgerFlag) => {
		if (flags.length < MAX_FLAGS) flags.push(f);
	};

	const aging: AgingBucket[] = AGING_BUCKETS.map((b) => ({ ...b, invoices: 0, amount: 0 }));
	const partyMap = new Map<string, PartySummary>();
	let invoicedSum = 0;
	let paidSum = 0;
	let outstandingSum = 0;
	let overdueSum = 0;
	let openInvoices = 0;
	let unaged = 0;
	let creditCount = 0;
	let creditAmount = 0;
	let payDays = 0;
	let payDaysCount = 0;
	let payDaysSkipped = 0;
	let balChecked = 0;
	let balDiffering = 0;
	let statusChecked = 0;
	let statusDiffering = 0;
	const dates: number[] = [];

	for (const row of rowsToUse) {
		const total = num(row.values.total) as number;
		const paid = num(row.values.paid) as number;
		const outstanding = roundMoney(total - paid);
		const due = num(row.values.dueDate);
		const invDate = num(row.values.invoiceDate);
		const payDate = num(row.values.payDate);
		const name = typeof row.values[partyKey] === 'string' && row.values[partyKey] !== '' ? (row.values[partyKey] as string) : '(' + party + ' not stated)';
		for (const d of [invDate, payDate]) if (d !== null) dates.push(d);

		invoicedSum += total;
		paidSum += paid;

		const p = partyMap.get(name) ?? { name, invoices: 0, invoiced: 0, paid: 0, outstanding: 0, overdue: 0 };
		p.invoices++;
		p.invoiced += total;
		p.paid += paid;

		if (outstanding < -0.005) {
			creditCount++;
			creditAmount += -outstanding;
			flag({ kind: 'overpaid', rowNumber: row.rowNumber, message: 'Paid ' + money(paid) + ' on an invoice of ' + money(total) + ': a credit of ' + money(-outstanding) + '.' });
		} else if (outstanding > 0.005) {
			openInvoices++;
			outstandingSum += outstanding;
			p.outstanding += outstanding;
			if (asOf !== null && due !== null) {
				const days = Math.floor((asOf - due) / DAY_MS);
				const i = bucketIndex(days);
				aging[i].invoices++;
				aging[i].amount += outstanding;
				if (days > 0) {
					overdueSum += outstanding;
					p.overdue += outstanding;
				}
			} else {
				unaged++;
			}
		}
		partyMap.set(name, p);

		if (invDate !== null && due !== null && due < invDate) {
			flag({ kind: 'due-before-invoice', rowNumber: row.rowNumber, message: 'The due date is before the invoice date.' });
		}
		if (invDate !== null && payDate !== null && payDate < invDate) {
			flag({ kind: 'paid-before-invoice', rowNumber: row.rowNumber, message: 'The payment date is before the invoice date.' });
		}

		// Days to pay: only invoices that are fully paid and have both dates
		if (outstanding <= 0.005 && paid > 0) {
			if (invDate !== null && payDate !== null && payDate >= invDate) {
				payDays += Math.floor((payDate - invDate) / DAY_MS);
				payDaysCount++;
			} else payDaysSkipped++;
		}

		// Stored balance column
		const stored = num(row.values.balance);
		if (has('balance') && stored !== null) {
			balChecked++;
			if (Math.abs(stored - outstanding) > 0.01) {
				balDiffering++;
				flag({ kind: 'stored-balance', rowNumber: row.rowNumber, message: 'The sheet states a balance of ' + money(stored) + ' but the invoice minus the payment is ' + money(outstanding) + '.' });
			}
		}

		// Stored status: only clear contradictions
		const status = typeof row.values.status === 'string' ? row.values.status.trim().toLowerCase() : '';
		if (has('status') && status !== '') {
			let contradiction: string | null = null;
			if (status === 'paid' && outstanding > 0.005) contradiction = "The status says 'Paid' but " + money(outstanding) + ' is still outstanding.';
			else if (status !== 'paid' && outstanding <= 0.005 && total > 0) contradiction = "The invoice is fully paid but the status says '" + (row.values.status as string) + "'.";
			else if (status === 'overdue' && asOf !== null && due !== null && due >= asOf && outstanding > 0.005) contradiction = "The status says 'Overdue' but the due date is not before the as-of date.";
			statusChecked++;
			if (contradiction) {
				statusDiffering++;
				flag({ kind: 'stored-status', rowNumber: row.rowNumber, message: contradiction });
			}
		}
	}

	const n = rowsToUse.length;
	const noRows = unavailable(usable ? 'No usable rows' : 'No Invoice Total or Amount Paid column was found');
	const invoiced: Figure = n === 0 ? noRows : figure(roundMoney(invoicedSum));
	const paidF: Figure = n === 0 ? noRows : figure(roundMoney(paidSum));
	const outstandingF: Figure = n === 0 ? noRows : figure(roundMoney(outstandingSum));
	const dueUsable = has('dueDate') && asOf !== null;
	const overdue: Figure = n === 0 ? noRows : !dueUsable ? unavailable(asOf === null ? 'No as-of date' : 'No due date column') : unaged > 0 ? unavailable(unaged + ' invoice(s) with money outstanding have no usable due date') : figure(roundMoney(overdueSum));
	const overdueShare: Figure = overdue.value === null ? unavailable(overdue.reason ?? 'Overdue is not available') : outstandingF.value !== null && outstandingF.value > 0 ? figure(overdue.value / outstandingF.value) : unavailable('Nothing is outstanding');
	const collectionRate: Figure = n === 0 ? noRows : invoicedSum > 0 ? figure(paidSum / invoicedSum) : unavailable('Nothing was invoiced');
	const avgDaysToPay: Figure = payDaysCount > 0 ? figure(payDays / payDaysCount) : unavailable(has('payDate') ? 'No fully paid invoice has both an invoice and a payment date' : 'No Payment Date column');
	const avgDaysToPayNote = payDaysCount > 0 ? 'Based on ' + payDaysCount + ' fully paid invoice(s) with both dates' + (payDaysSkipped > 0 ? '; ' + payDaysSkipped + ' fully paid invoice(s) without usable dates are not counted' : '') + '.' : '';

	const parties = [...partyMap.values()]
		.map((x) => ({ ...x, invoiced: roundMoney(x.invoiced), paid: roundMoney(x.paid), outstanding: roundMoney(x.outstanding), overdue: roundMoney(x.overdue) }))
		.sort((a, b) => b.outstanding - a.outstanding || b.invoiced - a.invoiced || a.name.localeCompare(b.name));

	const period = dates.length > 0 ? { start: Math.min(...dates), end: Math.max(...dates) } : { start: null, end: null };
	const agingRounded = aging.map((b) => ({ ...b, amount: roundMoney(b.amount) }));
	const agingNote = !has('dueDate') ? 'There is no due date column, so aging is not available.' : asOf === null ? 'There is no as-of date, so aging is not available.' : unaged > 0 ? unaged + ' invoice(s) with money outstanding could not be aged because their due date is not usable.' : '';

	// Words
	const word = party === 'customer' ? 'customer' : 'vendor';
	const summary: string[] = [];
	if (n > 0) {
		summary.push(n.toLocaleString('en-US') + ' invoice(s) totalling ' + money(roundMoney(invoicedSum)) + ' were ' + (party === 'vendor' ? 'received' : 'issued') + '; ' + money(roundMoney(paidSum)) + ' has been paid' + (collectionRate.value !== null ? ' (' + formatPercent(collectionRate.value) + ')' : '') + ' and ' + money(roundMoney(outstandingSum)) + ' is outstanding.');
		if (overdue.value !== null) summary.push(money(overdue.value) + (overdueShare.value !== null ? ' (' + formatPercent(overdueShare.value) + ' of the outstanding amount)' : '') + ' is past its due date as of ' + formatDate(asOf) + '.');
		else summary.push('The overdue amount is not available: ' + (overdue.reason ?? '') + '.');
	}
	if (quality.excluded.length > 0) {
		summary.push(quality.excluded.length + ' row(s) could not be used and are left out of every figure (rows ' + quality.excluded.slice(0, 10).map((e) => e.rowNumber).join(', ') + (quality.excluded.length > 10 ? ', ...' : '') + '). See the data quality section.');
	}

	const observations: string[] = [];
	const topParty = parties.find((x) => x.outstanding > 0);
	if (topParty && outstandingSum > 0) observations.push('The largest outstanding balance is ' + topParty.name + ' at ' + money(topParty.outstanding) + ' (' + formatPercent(topParty.outstanding / outstandingSum) + ' of everything outstanding).');
	const oldest = [...agingRounded].reverse().find((b) => b.invoices > 0 && b.minDays > 0);
	if (oldest) observations.push(oldest.invoices + ' invoice(s) worth ' + money(oldest.amount) + ' fall in the oldest band with money outstanding: ' + oldest.label.toLowerCase() + '.');
	if (avgDaysToPay.value !== null) observations.push('Fully paid invoices were paid on average ' + formatDecimal(avgDaysToPay.value) + ' days after the invoice date.');
	if (creditCount > 0) observations.push(creditCount + ' invoice(s) were paid more than invoiced, a total credit of ' + money(roundMoney(creditAmount)) + '. These are shown as credits and not counted in the aging bands.');
	if (balDiffering > 0) observations.push('The sheet\'s own Outstanding Balance differs from the invoice total minus the amount paid on ' + balDiffering + ' of ' + balChecked + ' row(s). This report uses the recalculated amount.');
	if (statusDiffering > 0) observations.push('The Status column contradicts the amounts or dates on ' + statusDiffering + ' of ' + statusChecked + ' row(s).');
	const unpaidNoPayDate = quality.missing.find((m) => m.field === 'payDate');
	if (unpaidNoPayDate && unpaidNoPayDate.count > 0) observations.push(unpaidNoPayDate.count + ' ' + word + ' invoice(s) have no payment date; this is expected for invoices that have not been paid.');
	for (const t of quality.totalsChecks) {
		if (t.matches) continue;
		observations.push('The sheet\'s Total row (row ' + t.rowNumber + ') states ' + t.label + ' of ' + money(t.stated) + ', but the valid rows give ' + money(roundMoney(t.computed)) + (t.matchesWithExcluded ? '. The gap equals the values in the excluded row(s).' : '.'));
	}

	return {
		rowsUsed: n,
		invoiced,
		paid: paidF,
		outstanding: outstandingF,
		overdue,
		overdueShare,
		collectionRate,
		avgDaysToPay,
		avgDaysToPayNote,
		asOf,
		asOfIsDefault,
		asOfBasis,
		period,
		aging: agingRounded,
		agingNote,
		unaged,
		parties,
		credits: { count: creditCount, amount: roundMoney(creditAmount) },
		openInvoices,
		flags,
		storedBalance: has('balance') ? { checked: balChecked, differing: balDiffering } : null,
		storedStatus: has('status') ? { checked: statusChecked, differing: statusDiffering } : null,
		summary,
		observations
	};
}

/** Top parties by money outstanding. */
export function topParties(result: LedgerResult, n = TOP_PARTIES): PartySummary[] {
	return result.parties.filter((p) => p.outstanding > 0).slice(0, n);
}