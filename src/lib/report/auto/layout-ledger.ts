/**
* src/lib/report/auto/layout-ledger.ts - the Accounts Receivable page layout
* (and later Accounts Payable: only the party wording differs).
*
* Order: cover with the as-of date (locked) -> headline figures (locked) ->
* executive summary -> charts (aging bands, top customers) -> tables (aging,
* customers, flagged invoices) -> observations -> data quality.
* Everything is drawn from LedgerResult; nothing is typed in by hand.
*/

import { formatMoney, formatPercent, formatDate, formatFigureMoney, formatDecimal, formatCount, NOT_AVAILABLE } from './format.js';
import { topParties, type LedgerResult } from './calc-ledger.js';
import { heading, paragraph, noteBox, drawCover, drawFooters, createBrand, COLORS, SIZES, type Brand, type Cursor } from './brand.js';
import { keyFigures, table, barChart, type KeyFigure } from './blocks.js';
import { bullets, drawQualitySection, headlineCaveats } from './layout-common.js';
import type { LayoutInput } from './layout-financial.js';

export function ledgerPeriodText(r: LedgerResult): string {
	return r.period.start !== null && r.period.end !== null ? (r.period.start === r.period.end ? formatDate(r.period.start) : formatDate(r.period.start) + ' to ' + formatDate(r.period.end)) : NOT_AVAILABLE + ' (no usable invoice or payment dates)';
}

export async function drawLedgerReport(
	fonts: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array },
	input: LayoutInput,
	r: LedgerResult,
	party: 'customer' | 'vendor' = 'customer'
): Promise<{ bytes: Uint8Array; replacedCharacterCount: number; pageCount: number }> {
	const { identity, settings, quality } = input;
	const cur = settings.currency;
	const money = (n: number | null) => formatMoney(n, cur);
	const Party = party === 'customer' ? 'Customer' : 'Vendor';
	const brand: Brand = await createBrand(fonts.regular, fonts.bold, { pageSize: settings.pageSize, orientation: settings.orientation, logo: settings.logo, branding: settings.branding, header: settings.header });

	// ---- locked: cover (with the as-of date) + headline figures ----
	let c: Cursor = drawCover(brand, identity);
	c = heading(brand, c, 'Key figures');
	const figs: KeyFigure[] = [
		{ label: party === 'vendor' ? 'Billed' : 'Invoiced', value: formatFigureMoney(r.invoiced, cur), sub: r.invoiced.reason ?? r.rowsUsed + ' invoice(s)' },
		{ label: 'Paid', value: formatFigureMoney(r.paid, cur), sub: r.paid.reason ?? (r.collectionRate.value !== null ? formatPercent(r.collectionRate.value) + (party === 'vendor' ? ' of billed' : ' of invoiced') : r.collectionRate.reason ?? undefined) },
		{ label: 'Outstanding', value: formatFigureMoney(r.outstanding, cur), sub: r.outstanding.reason ?? r.openInvoices + ' open invoice(s)' },
		{ label: 'Overdue as of ' + formatDate(r.asOf), value: formatFigureMoney(r.overdue, cur), sub: r.overdue.reason ?? (r.overdueShare.value !== null ? formatPercent(r.overdueShare.value) + ' of outstanding' : r.overdueShare.reason ?? undefined), tone: r.overdue.value !== null && r.overdue.value > 0 ? 'warn' : 'normal' }
	];
	c = keyFigures(brand, c, figs, 4);
	c = paragraph(
		brand,
		c,
		'Outstanding = invoice total minus amount paid, recalculated for every invoice. As-of date: ' + formatDate(r.asOf) + '. Basis: ' + r.asOfBasis.charAt(0).toLowerCase() + r.asOfBasis.slice(1) + '. Overdue and aging use each invoice\'s due date.',
		{ size: SIZES.small, color: COLORS.muted }
	);
	c = noteBox(brand, c, headlineCaveats(quality, [], cur), 'warn');

	if (settings.sections.executiveSummary) {
		c = heading(brand, c, 'Executive summary');
		c = bullets(brand, c, r.summary);
	}

	if (settings.sections.charts) {
		const agedAny = r.aging.some((b) => b.amount > 0);
		if (agedAny || topParties(r).length > 0) c = heading(brand, c, 'Charts', 150);
		if (agedAny) {
			c = barChart(brand, c, 'Outstanding by age as of ' + formatDate(r.asOf), r.aging.map((b) => ({ label: b.label, value: b.amount, display: money(b.amount) + ' (' + b.invoices + ')' })));
			if (r.agingNote) c = paragraph(brand, c, r.agingNote, { size: SIZES.small, color: COLORS.warn });
		} else if (r.agingNote) {
			c = paragraph(brand, c, r.agingNote, { size: SIZES.small, color: COLORS.warn });
		}
		const top = topParties(r);
		if (top.length > 0) c = barChart(brand, c, 'Largest outstanding balances by ' + party, top.map((p) => ({ label: p.name, value: p.outstanding, display: money(p.outstanding) })));
	}

	if (settings.sections.tables) {
		c = heading(brand, c, 'Aging as of ' + formatDate(r.asOf));
		c = table(
			brand,
			c,
			[{ header: 'Age band', weight: 3 }, { header: 'Invoices', weight: 1.3, align: 'right' }, { header: 'Outstanding', weight: 2, align: 'right' }, { header: 'Share', weight: 1.3, align: 'right' }],
			[
				...r.aging.map((b) => ({ cells: [b.label, formatCount(b.invoices), money(b.amount), r.outstanding.value && r.outstanding.value > 0 ? formatPercent(b.amount / r.outstanding.value) : NOT_AVAILABLE], color: b.minDays > 60 && b.amount > 0 ? ('bad' as const) : undefined })),
				{ cells: ['Total outstanding', formatCount(r.aging.reduce((a, b) => a + b.invoices, 0)), money(r.aging.reduce((a, b) => a + b.amount, 0)), ''], bold: true, shade: true }
			]
		);
		if (r.unaged > 0) c = paragraph(brand, c, r.unaged + ' invoice(s) with money outstanding could not be aged and are not in the table above.', { size: SIZES.small, color: COLORS.warn });
		if (r.credits.count > 0) c = paragraph(brand, c, r.credits.count + ' invoice(s) were paid more than invoiced (credits of ' + money(r.credits.amount) + ') and are not in the aging bands.', { size: SIZES.small, color: COLORS.muted });

		c = heading(brand, c, 'By ' + party);
		c = table(
			brand,
			c,
			[{ header: Party, weight: 4 }, { header: 'Invoices', weight: 1.3, align: 'right' }, { header: 'Invoiced', weight: 2, align: 'right' }, { header: 'Paid', weight: 2, align: 'right' }, { header: 'Outstanding', weight: 2, align: 'right' }, { header: 'Overdue', weight: 2, align: 'right' }],
			r.parties.slice(0, 40).map((p) => ({ cells: [p.name, String(p.invoices), money(p.invoiced), money(p.paid), money(p.outstanding), money(p.overdue)], color: p.overdue > 0 ? ('warn' as const) : undefined }))
		);
		if (r.parties.length > 40) c = paragraph(brand, c, 'and ' + (r.parties.length - 40) + ' more ' + party + '(s) with smaller balances.', { size: SIZES.small, color: COLORS.muted });

		if (r.flags.length > 0) {
			c = heading(brand, c, 'Invoices to check');
			c = table(brand, c, [{ header: 'Row', weight: 1 }, { header: 'What to check', weight: 8 }], r.flags.map((f) => ({ cells: [String(f.rowNumber), f.message] })));
		}
	}

	if (settings.sections.observations) {
		c = heading(brand, c, 'Observations and insights');
		c = r.observations.length > 0 ? bullets(brand, c, r.observations) : paragraph(brand, c, 'Nothing stands out beyond the figures above.', { color: COLORS.muted });
		if (r.avgDaysToPayNote) c = paragraph(brand, c, r.avgDaysToPayNote + ' Average days to pay: ' + formatDecimal(r.avgDaysToPay.value) + '.', { size: SIZES.small, color: COLORS.muted });
	}

	if (settings.sections.dataQuality) {
		const discrepancies: string[] = [];
		if (r.storedBalance && r.storedBalance.differing > 0) discrepancies.push('The stored Outstanding Balance differs from the invoice total minus the amount paid on ' + r.storedBalance.differing + ' of ' + r.storedBalance.checked + ' row(s).');
		if (r.storedStatus && r.storedStatus.differing > 0) discrepancies.push('The Status column contradicts the amounts or dates on ' + r.storedStatus.differing + ' of ' + r.storedStatus.checked + ' row(s).');
		c = drawQualitySection(brand, c, quality, cur, discrepancies);
	}

	drawFooters(brand, identity);
	const bytes = await brand.doc.save();
	return { bytes, replacedCharacterCount: brand.replaced(), pageCount: brand.pages.length };
}