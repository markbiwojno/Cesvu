import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { book } from './test-helpers.js';
import { ACCOUNTS_RECEIVABLE } from './catalog.js';
import { detectReport } from './detect.js';
import { calculateLedger, defaultAsOf, AGING_BUCKETS } from './calc-ledger.js';

const D = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));
const ms = (y: number, m: number, day: number) => Date.UTC(y, m - 1, day);
const HEAD = ['Invoice Number', 'Customer ID', 'Customer Name', 'Invoice Date', 'Due Date', 'Invoice Total', 'Amount Paid', 'Outstanding Balance', 'Payment Date', 'Status'];

function run(aoa: unknown[][], options: Parameters<typeof calculateLedger>[2] = {}, tweak?: (ws: XLSX.WorkSheet) => void) {
	const sheet = readWorkbookData(XLSX, book(aoa, tweak)).sheets[0];
	const det = detectReport(sheet, ACCOUNTS_RECEIVABLE);
	return { det, calc: calculateLedger(det.quality, det.mapping, options) };
}

// Latest invoice/payment date is 2026-10-30 (payment on I4); the latest DUE date (2026-12-15) must not be used.
// As of 2026-10-30:
//  I1 paid in full                                  -> outstanding 0
//  I2 500-200 = 300, due 2026-10-01 -> 29 days past due  (1-30)
//  I3 800,       due 2026-09-01 -> 59 days past due  (31-60)
//  I4 paid in full                                  -> outstanding 0
//  I5 1000-0,    due 2026-12-15 -> not yet due       (not yet due)
//  I6 200-0,     due 2026-07-01 -> 121 days past due (over 90)
const ROWS: unknown[][] = [
	['I1', 'C1', 'Acme', D(2026, 8, 1), D(2026, 8, 31), 1000, 1000, 0, D(2026, 8, 20), 'Paid'],
	['I2', 'C2', 'Birch', D(2026, 9, 2), D(2026, 10, 1), 500, 200, 300, D(2026, 9, 25), 'Overdue'],
	['I3', 'C3', 'Cedar', D(2026, 8, 3), D(2026, 9, 1), 800, 0, 800, null, 'Overdue'],
	['I4', 'C1', 'Acme', D(2026, 9, 5), D(2026, 10, 5), 400, 400, 0, D(2026, 10, 30), 'Paid'],
	['I5', 'C4', 'Dune', D(2026, 10, 20), D(2026, 12, 15), 1000, 0, 1000, null, 'Open'],
	['I6', 'C2', 'Birch', D(2026, 6, 1), D(2026, 7, 1), 200, 0, 200, null, 'Overdue']
];

describe('defaultAsOf', () => {
	const { det } = run([HEAD, ...ROWS]);
	it('uses the latest invoice or payment date and never a due date', () => {
		expect(defaultAsOf(det.quality, det.mapping)).toBe(ms(2026, 10, 30));
	});

	it('is null when no valid date exists', () => {
		const x = run([HEAD, ['I1', 'C1', 'Acme', D(2026, 8, 1), D(2026, 8, 31), 100, 0, 100, null, 'Open']]);
		const noDates = { ...x.det.mapping, invoiceDate: null, payDate: null };
		expect(defaultAsOf(x.det.quality, noDates)).toBeNull();
	});
});

describe('calculateLedger: totals', () => {
	const { calc } = run([HEAD, ...ROWS]);

	it('adds invoiced, paid and outstanding (recalculated as total minus paid)', () => {
		expect(calc.rowsUsed).toBe(6);
		expect(calc.invoiced).toEqual({ value: 3900, reason: null });
		expect(calc.paid).toEqual({ value: 1600, reason: null });
		expect(calc.outstanding).toEqual({ value: 2300, reason: null });
		expect(calc.openInvoices).toBe(4);
	});

	it('computes the collection rate', () => {
		expect(calc.collectionRate.value).toBeCloseTo(1600 / 3900, 10);
	});

	it('defaults the as-of date to the latest invoice or payment date, and says so', () => {
		expect(calc.asOf).toBe(ms(2026, 10, 30));
		expect(calc.asOfIsDefault).toBe(true);
		expect(calc.asOfBasis).toContain('due dates are not used');
	});

	it('gives the period from invoice and payment dates', () => {
		expect(calc.period).toEqual({ start: ms(2026, 6, 1), end: ms(2026, 10, 30) });
	});
});

describe('calculateLedger: aging uses due dates', () => {
	const { calc } = run([HEAD, ...ROWS]);

	it('puts every outstanding invoice in the right band', () => {
		expect(calc.aging.map((b) => [b.label, b.invoices, b.amount])).toEqual([
			['Not yet due', 1, 1000],
			['1-30 days past due', 1, 300],
			['31-60 days past due', 1, 800],
			['61-90 days past due', 0, 0],
			['Over 90 days past due', 1, 200]
		]);
	});

	it('adds the bands up to the outstanding amount', () => {
		expect(calc.aging.reduce((s, b) => s + b.amount, 0)).toBe(calc.outstanding.value);
	});

	it('counts only invoices past their due date as overdue', () => {
		expect(calc.overdue).toEqual({ value: 1300, reason: null });
		expect(calc.overdueShare.value).toBeCloseTo(1300 / 2300, 10);
	});

	it('uses band edges of 30, 60 and 90 days, inclusive', () => {
		const asOf = ms(2026, 12, 31);
		const due = (daysBefore: number) => new Date(asOf - daysBefore * 86_400_000);
		const rows = [30, 31, 60, 61, 90, 91, 0, -1].map((days, i) => ['E' + i, 'C', 'X', D(2026, 1, 1), due(days), 100, 0, 100, null, 'Open']);
		const r = run([HEAD, ...rows], { asOf }).calc;
		expect(r.aging.map((b) => b.invoices)).toEqual([2, 1, 2, 2, 1]);
		expect(AGING_BUCKETS.map((b) => b.label)).toHaveLength(5);
	});

	it('changes with the selected as-of date, and shows that the date was chosen', () => {
		const r = run([HEAD, ...ROWS], { asOf: ms(2026, 9, 1) }).calc;
		expect(r.asOf).toBe(ms(2026, 9, 1));
		expect(r.asOfIsDefault).toBe(false);
		expect(r.asOfBasis).toBe('Chosen by the user');
		expect(r.aging[0].invoices).toBe(3);
	});

	it('does not use the due date to set the default: a late due date leaves the invoice not yet due', () => {
		const only = run([HEAD, ROWS[4]]).calc;
		expect(only.asOf).toBe(ms(2026, 10, 20));
		expect(only.overdue.value).toBe(0);
	});
});

describe('calculateLedger: unavailable is not zero', () => {
	it('cannot age an invoice that has no due date, and says the overdue amount is not available', () => {
		const rows = ROWS.map((r) => [...r]);
		rows[1][4] = 'someday';
		const { calc, det } = run([HEAD, ...rows]);
		expect(det.quality.excluded.map((e) => e.rowNumber)).toEqual([3]);
		expect(calc.rowsUsed).toBe(5);
	});

	it('says overdue is unavailable without a due date column', () => {
		const head = ['Invoice Number', 'Customer Name', 'Invoice Date', 'Due Date', 'Invoice Total', 'Amount Paid'];
		const { calc, det } = run([head, ['I1', 'Acme', D(2026, 8, 1), D(2026, 8, 31), 100, 20]]);
		const noDue = calculateLedger(det.quality, { ...det.mapping, dueDate: null });
		expect(noDue.overdue.value).toBeNull();
		expect(noDue.overdue.reason).toBe('No due date column');
		expect(noDue.agingNote).toContain('no due date column');
		expect(calc.overdue.value).not.toBeNull();
	});

	it('leaves a blank payment date as unavailable and does not treat it as paid or as zero days', () => {
		const { calc } = run([HEAD, ...ROWS]);
		expect(calc.avgDaysToPay.value).toBeCloseTo((19 + 55) / 2, 10);
		expect(calc.avgDaysToPayNote).toContain('2 fully paid invoice(s)');
	});

	it('says average days to pay is unavailable when no paid invoice has dates', () => {
		const { calc } = run([HEAD, ROWS[2], ROWS[4], ['I7', 'C7', 'Fern', D(2026, 9, 1), D(2026, 10, 1), 100, 100, 0, null, 'Paid']]);
		expect(calc.avgDaysToPay.value).toBeNull();
		expect(calc.avgDaysToPay.reason).toContain('No fully paid invoice');
	});

	it('says nothing is invoiced rather than showing a rate of zero', () => {
		const { calc } = run([HEAD, ['I1', 'C1', 'Acme', D(2026, 8, 1), D(2026, 8, 31), 0, 0, 0, null, 'Open']]);
		expect(calc.collectionRate.value).toBeNull();
		expect(calc.collectionRate.reason).toBe('Nothing was invoiced');
	});

	it('handles a sheet with no usable rows', () => {
		const { calc } = run([HEAD, ['I1', 'C1', null, null, null, null, null, null, null, null]]);
		expect(calc.rowsUsed).toBe(0);
		expect(calc.invoiced.value).toBeNull();
		expect(calc.invoiced.reason).toBe('No usable rows');
		expect(calc.overdue.value).toBeNull();
	});
});

describe('calculateLedger: checks against the sheet', () => {
	it('flags a stored balance that is not total minus paid, and uses the recalculated amount', () => {
		const rows = ROWS.map((r) => [...r]);
		rows[1][7] = 250;
		const { calc } = run([HEAD, ...rows]);
		expect(calc.storedBalance).toEqual({ checked: 6, differing: 1 });
		expect(calc.outstanding.value).toBe(2300);
		expect(calc.flags.find((f) => f.kind === 'stored-balance')!.rowNumber).toBe(3);
		expect(calc.observations.join(' ')).toContain('differs from the invoice total minus the amount paid on 1 of 6');
	});

	it('flags a Status that contradicts the amounts, but not an ordinary one', () => {
		const rows = ROWS.map((r) => [...r]);
		rows[4][9] = 'Paid';
		const { calc } = run([HEAD, ...rows]);
		expect(calc.storedStatus).toEqual({ checked: 6, differing: 1 });
		expect(calc.flags.find((f) => f.kind === 'stored-status')!.message).toContain("'Paid' but $1,000.00 is still outstanding");
	});

	it('shows an overpayment as a credit and keeps it out of the aging bands', () => {
		const rows = [ROWS[0], ['I9', 'C9', 'Elm', D(2026, 9, 1), D(2026, 9, 30), 100, 150, -50, D(2026, 10, 1), 'Paid']];
		const { calc } = run([HEAD, ...rows]);
		expect(calc.credits).toEqual({ count: 1, amount: 50 });
		expect(calc.outstanding.value).toBe(0);
		expect(calc.aging.every((b) => b.amount === 0)).toBe(true);
		expect(calc.flags.map((f) => f.kind)).toContain('overpaid');
	});

	it('flags dates that are in the wrong order', () => {
		const rows = [['I1', 'C1', 'Acme', D(2026, 9, 10), D(2026, 9, 1), 100, 100, 0, D(2026, 9, 5), 'Paid']];
		const kinds = run([HEAD, ...rows]).calc.flags.map((f) => f.kind);
		expect(kinds).toContain('due-before-invoice');
		expect(kinds).toContain('paid-before-invoice');
	});

	it('excludes the Total row and reports a mismatch', () => {
		const total = ['Total', null, null, null, null, 3900, 1500, 2400, null, null];
		const { calc, det } = run([HEAD, ...ROWS, total]);
		expect(det.quality.totals).toHaveLength(1);
		expect(calc.rowsUsed).toBe(6);
		expect(calc.observations.join(' ')).toContain('Total row (row 8) states Amount Paid of $1,500.00, but the valid rows give $1,600.00');
	});

	it('caps the number of listed flags', () => {
		const rows = Array.from({ length: 60 }, (_, i) => ['I' + i, 'C', 'X', D(2026, 9, 10), D(2026, 9, 1), 100, 0, 100, null, 'Open']);
		expect(run([HEAD, ...rows]).calc.flags.length).toBeLessThanOrEqual(25);
	});
});

describe('calculateLedger: parties and wording', () => {
	const { calc } = run([HEAD, ...ROWS]);

	it('ranks customers by money outstanding, largest first', () => {
		expect(calc.parties.map((p) => [p.name, p.outstanding, p.overdue])).toEqual([
			['Dune', 1000, 0],
			['Cedar', 800, 800],
			['Birch', 500, 500],
			['Acme', 0, 0]
		]);
		expect(calc.parties.find((p) => p.name === 'Acme')).toMatchObject({ invoices: 2, invoiced: 1400, paid: 1400 });
	});

	it('writes sentences from the numbers only', () => {
		expect(calc.summary[0]).toBe('6 invoice(s) totalling $3,900.00 were issued; $1,600.00 has been paid (41.0%) and $2,300.00 is outstanding.');
		expect(calc.summary[1]).toBe('$1,300.00 (56.5% of the outstanding amount) is past its due date as of 2026-10-30.');
		expect(calc.observations.join(' ')).toContain('largest outstanding balance is Dune at $1,000.00 (43.5%');
		expect(calc.observations.join(' ')).toContain('oldest band with money outstanding: over 90 days past due');
	});

	it('uses the currency chosen', () => {
		const eur = run([HEAD, ...ROWS], { currency: 'GBP' }).calc.summary[0];
		expect(eur).toContain('\u00A33,900.00');
	});

	it('says a blank payment date is expected for unpaid invoices', () => {
		expect(calc.observations.join(' ')).toContain('have no payment date; this is expected for invoices that have not been paid');
	});
});