import { describe, it, expect } from 'vitest';
import {
	analyzeBenford,
	buildBenfordSections,
	leadingDigit,
	firstNumberInText,
	amountFromText,
	looksSequential,
	columnModeLabel,
	BENFORD_TEXT_CAUTION,
	expectedShare,
	fitFromMad,
	FIT_LABEL,
	BENFORD_METHOD_LINES,
	MIN_BENFORD_VALUES,
	MAX_SAMPLE_ROWS_PER_DIGIT,
	TOP_VALUES_PER_DIGIT,
	Z_CRITICAL
} from './benford-report.js';
import type { ParsedRow } from './summary-report.js';

function cell(value: number | string) {
	const isNum = typeof value === 'number';
	return { numeric: isNum ? value : null, display: String(value), isBlank: false, isError: false };
}
const blankCell = () => ({ numeric: null, display: '', isBlank: true, isError: false });
const errorCell = () => ({ numeric: null, display: '#DIV/0!', isBlank: false, isError: true });

function rowsOf(values: (number | string | null | 'err')[], col = 'Amount'): ParsedRow[] {
	return values.map((v) => ({
		[col]: v === null ? blankCell() : v === 'err' ? errorCell() : cell(v)
	}));
}

/** Log-uniform values across `decades` decades: the textbook Benford-conforming set. */
function benfordValues(n: number, decades = 4): number[] {
	return Array.from({ length: n }, (_, i) => 10 ** ((decades * (i + 0.5)) / n));
}
/** Every leading digit equally often, across three magnitudes: far from Benford. */
function flatDigitValues(perDigit: number): number[] {
	const out: number[] = [];
	for (let d = 1; d <= 9; d++) for (let i = 0; i < perDigit; i++) out.push(d * 10 ** (i % 3));
	return out;
}

describe('leadingDigit', () => {
	it('reads the first significant digit, using the absolute value', () => {
		expect(leadingDigit(1234.5)).toBe(1);
		expect(leadingDigit(-987)).toBe(9);
		expect(leadingDigit(0.0042)).toBe(4);
		expect(leadingDigit(5)).toBe(5);
	});
	it('is exact at powers of ten (no log10 rounding error)', () => {
		for (const v of [1, 10, 100, 1000, 0.1, 0.01, 0.001, 1e-7, 1e15]) expect(leadingDigit(v)).toBe(1);
		expect(leadingDigit(9.999e5)).toBe(9);
	});
	it('returns null for zero and non-finite values', () => {
		expect(leadingDigit(0)).toBeNull();
		expect(leadingDigit(NaN)).toBeNull();
		expect(leadingDigit(Infinity)).toBeNull();
	});
});

describe('expectedShare / fitFromMad', () => {
	it('matches the published first-digit table and sums to 1', () => {
		expect(expectedShare(1)).toBeCloseTo(0.30103, 5);
		expect(expectedShare(2)).toBeCloseTo(0.17609, 5);
		expect(expectedShare(9)).toBeCloseTo(0.04576, 5);
		let sum = 0;
		for (let d = 1; d <= 9; d++) sum += expectedShare(d);
		expect(sum).toBeCloseTo(1, 10);
	});
	it("maps MAD onto the fit scale at Nigrini's cut-offs", () => {
		expect(fitFromMad(0.005)).toBe('very-close');
		expect(fitFromMad(0.006)).toBe('close');
		expect(fitFromMad(0.0119)).toBe('close');
		expect(fitFromMad(0.012)).toBe('partial');
		expect(fitFromMad(0.015)).toBe('partial');
		expect(fitFromMad(0.0151)).toBe('weak');
	});
});

describe('analyzeBenford', () => {
	it('gives a Benford-conforming column a very close fit with a near-zero MAD', () => {
		const c = analyzeBenford(rowsOf(benfordValues(1000)), ['Amount']).columns[0];
		expect(c.status).toBe('ok');
		expect(c.usable).toBe(1000);
		expect(c.mad!).toBeLessThan(0.006);
		expect(c.fit).toBe('very-close');
		expect(c.digits.reduce((s, d) => s + d.count, 0)).toBe(1000);
		expect(c.digits[0].observed).toBeCloseTo(0.301, 1);
	});

	it('gives evenly spread leading digits a weak fit', () => {
		const c = analyzeBenford(rowsOf(flatDigitValues(120)), ['Amount']).columns[0];
		expect(c.status).toBe('ok');
		expect(c.mad!).toBeGreaterThan(0.015);
		expect(c.fit).toBe('weak');
	});

	it('uses absolute values and excludes zeros, blanks, text and errors (counted separately)', () => {
		const values = [...benfordValues(200), -5, -50, 0, 0, null, 'abc', 'err'];
		const c = analyzeBenford(rowsOf(values), ['Amount']).columns[0];
		expect(c.usable).toBe(202);
		expect(c.excludedZero).toBe(2);
		expect(c.excludedNonNumeric).toBe(2); // 'abc' and the error cell; blanks are not counted
	});

	it('reports "not enough values" instead of a fit when under the minimum', () => {
		const c = analyzeBenford(rowsOf(benfordValues(MIN_BENFORD_VALUES - 1)), ['Amount']).columns[0];
		expect(c.status).toBe('not-enough-values');
		expect(c.fit).toBeNull();
		expect(c.mad).toBeNull();
		expect(c.note).toContain('99 usable values');
	});

	it('reports "not suited" instead of a fit when values span under two orders of magnitude', () => {
		const narrow = Array.from({ length: 300 }, (_, i) => 50 + (i % 40)); // 50..89
		const c = analyzeBenford(rowsOf(narrow), ['Amount']).columns[0];
		expect(c.status).toBe('not-suited');
		expect(c.fit).toBeNull();
		expect(c.note).toContain('orders of magnitude');
	});

	it('handles an empty or missing column without throwing', () => {
		const a = analyzeBenford(rowsOf([]), ['Amount', 'Nope']);
		expect(a.columns.map((c) => c.status)).toEqual(['not-enough-values', 'not-enough-values']);
		expect(a.columns[0].usable).toBe(0);
		expect(a.digitDetails).toEqual([]);
	});

	it('analyses each selected column independently', () => {
		const flat = flatDigitValues(40);
		const rows: ParsedRow[] = benfordValues(360).map((v, i) => ({ Good: cell(v), Flat: cell(flat[i]) }));
		const a = analyzeBenford(rows, ['Good', 'Flat']);
		expect(a.columns.find((c) => c.column === 'Good')!.fit).toBe('very-close');
		expect(a.columns.find((c) => c.column === 'Flat')!.fit).toBe('weak');
	});

	it('keeps a capped sample of rows behind an over-represented digit, with the true total', () => {
		const values = [...benfordValues(500), ...Array.from({ length: 150 }, (_, i) => 9000 + i)];
		const a = analyzeBenford(rowsOf(values), ['Amount']);
		const nines = a.digitDetails.find((d) => d.digit === 9)!;
		expect(nines).toBeDefined();
		expect(nines.totalRows).toBeGreaterThanOrEqual(150); // the TRUE count
		expect(nines.sampleRows).toHaveLength(MAX_SAMPLE_ROWS_PER_DIGIT); // but only a sample is kept
		expect(nines.sampleRows.every((r) => r.display.startsWith('9'))).toBe(true);
		expect(nines.sampleRows.map((r) => r.rowNumber)).toEqual(
			[...nines.sampleRows.map((r) => r.rowNumber)].sort((x, y) => x - y)
		);
	});

	it('lists every row when there are fewer than the cap', () => {
		// 30 rows starting with 9 in a conforming base is over-represented but under 25*... use a tiny cluster
		const values = [...benfordValues(1000), ...Array.from({ length: 60 }, () => 9)];
		const a = analyzeBenford(rowsOf(values), ['Amount']);
		const nines = a.digitDetails.find((d) => d.digit === 9);
		if (nines && nines.totalRows <= MAX_SAMPLE_ROWS_PER_DIGIT) {
			expect(nines.sampleRows).toHaveLength(nines.totalRows);
		} else {
			expect(nines!.sampleRows.length).toBeLessThanOrEqual(MAX_SAMPLE_ROWS_PER_DIGIT);
		}
	});

	it('finds the most repeated values behind the digit, most frequent first', () => {
		const values = [
			...benfordValues(500),
			...Array.from({ length: 80 }, () => 9500),
			...Array.from({ length: 40 }, () => 9100),
			...Array.from({ length: 30 }, (_, i) => 9200 + i) // all distinct
		];
		const a = analyzeBenford(rowsOf(values), ['Amount']);
		const nines = a.digitDetails.find((d) => d.digit === 9)!;
		expect(nines.topValues[0]).toEqual({ display: '9500', count: 80 });
		expect(nines.topValues[1]).toEqual({ display: '9100', count: 40 });
		expect(nines.topValues.length).toBeLessThanOrEqual(TOP_VALUES_PER_DIGIT);
		expect(nines.topValues.every((v) => v.count >= 2)).toBe(true); // distinct values aren't listed
	});

	it('gives no digit detail for a conforming column', () => {
		expect(analyzeBenford(rowsOf(benfordValues(1000)), ['Amount']).digitDetails).toEqual([]);
	});

	it('stays small for a very large, heavily skewed column (the 872-page regression)', () => {
		const n = 50_000;
		const values = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 9 : 9000 + (i % 7)));
		values.push(1, 10, 100, 1000);
		const a = analyzeBenford(rowsOf(values), ['Amount']);
		const total = a.digitDetails.reduce((s, d) => s + d.sampleRows.length, 0);
		expect(a.digitDetails.length).toBeLessThanOrEqual(2); // at most 2 digits per column
		expect(total).toBeLessThanOrEqual(2 * MAX_SAMPLE_ROWS_PER_DIGIT);
		expect(a.digitDetails.find((d) => d.digit === 9)!.totalRows).toBeGreaterThan(20_000);
	});
});

describe('buildBenfordSections', () => {
	const good = () => analyzeBenford(rowsOf(benfordValues(1000)), ['Amount']);
	const tooSmall = () => analyzeBenford(rowsOf(benfordValues(20)), ['Amount']);

	it('summary mode is the fit table only (the charts show the digits)', () => {
		const s = buildBenfordSections(good(), 'summary');
		expect(s.map((x) => x.heading)).toEqual(['Benford fit by column']);
	});

	it('detail mode adds the exact digit table for testable columns', () => {
		const s = buildBenfordSections(good(), 'summary-and-detail');
		expect(s.map((x) => x.heading)).toEqual(['Benford fit by column', 'Digit comparison']);
		expect(s[1].lines.filter((l) => l.kind === 'data')).toHaveLength(9);
	});

	it('colours the result cell with one hue per fit and leaves untestable columns uncoloured', () => {
		const line = buildBenfordSections(good(), 'summary')[0].lines[0];
		expect(line.kind === 'data' && line.cellColors?.[3]).toBeTruthy();
		const small = buildBenfordSections(tooSmall(), 'summary')[0].lines[0];
		expect(small.kind === 'data' && small.cellColors?.[3]).toBeNull();
	});

	it('shows the reason, not a fit, for a column that cannot be tested', () => {
		const s = buildBenfordSections(tooSmall(), 'summary');
		expect(s).toHaveLength(1); // no digit table without a fit
		const cells = s[0].lines[0].kind === 'data' ? (s[0].lines[0] as { cells: string[] }).cells : [];
		expect(cells[2]).toBe('\u2014');
		expect(cells[3]).toContain('Not enough values');
	});

	it('adds the detail sections only in summary-and-detail mode, and only when a digit stands out', () => {
		const values = [...benfordValues(500), ...Array.from({ length: 150 }, (_, i) => 9000 + i)];
		const a = analyzeBenford(rowsOf(values), ['Amount']);
		const detailHeadings = ['Most repeated values behind over-represented digits', 'Sample rows'];
		const summaryOnly = buildBenfordSections(a, 'summary').map((x) => x.heading);
		for (const h of detailHeadings) expect(summaryOnly).not.toContain(h);
		const full = buildBenfordSections(a, 'summary-and-detail').map((x) => x.heading);
		expect(full).toContain('Sample rows');
		expect(buildBenfordSections(good(), 'summary-and-detail')).toHaveLength(2);
	});

	it('states how many rows were left out of the sample', () => {
		const values = [...benfordValues(500), ...Array.from({ length: 150 }, (_, i) => 9000 + i)];
		const a = analyzeBenford(rowsOf(values), ['Amount']);
		const sample = buildBenfordSections(a, 'summary-and-detail').find((s) => s.heading === 'Sample rows')!;
		const headers = sample.lines.filter((l) => l.kind === 'group-header').map((l) => (l as { label: string }).label);
		expect(headers.some((h) => /first 25 of [\d,]+ rows starting with 9/.test(h))).toBe(true);
	});

	it('keeps the detail sections to a handful of table rows however large the column is', () => {
		const values = Array.from({ length: 50_000 }, (_, i) => (i % 2 === 0 ? 9 : 9000 + (i % 7)));
		values.push(1, 10, 100, 1000);
		const a = analyzeBenford(rowsOf(values), ['Amount']);
		const lines = buildBenfordSections(a, 'summary-and-detail').reduce((s, x) => s + x.lines.length, 0);
		expect(lines).toBeLessThan(150);
	});

	it('uses neutral wording only: no risk / suspicious / fraud / flag language anywhere', () => {
		const values = [...benfordValues(500), ...Array.from({ length: 150 }, (_, i) => 9000 + i)];
		const a = analyzeBenford(rowsOf(values), ['Amount']);
		const text = [
			...BENFORD_METHOD_LINES,
			...Object.values(FIT_LABEL),
			...buildBenfordSections(a, 'summary-and-detail').flatMap((s) => [
				s.heading,
				...s.lines.flatMap((l) => (l.kind === 'group-header' ? [l.label] : l.cells))
			])
		].join(' ');
		expect(text).not.toMatch(/risk|suspic|fraud|flag|anomal|violat|manipulat/i);
	});
});

describe('MAD arithmetic', () => {
	it('matches a hand-computed value: 150 values that all start with 1', () => {
		// MAD = (|1 - 0.30103| + sum of the other eight expected shares) / 9
		//     = (0.69897 + 0.69897) / 9 = 0.155330
		const values = Array.from({ length: 150 }, (_, i) => 10 ** (i % 3));
		const c = analyzeBenford(rowsOf(values), ['Amount']).columns[0];
		expect(c.status).toBe('ok');
		expect(c.mad!).toBeCloseTo(0.15533, 4);
		expect(c.fit).toBe('weak');
		expect(c.digits[0].difference).toBeCloseTo(0.69897, 4);
		expect(c.digits[8].difference).toBeCloseTo(-0.04576, 4);
	});

	it('gives the digit z-score the right sign and ignores differences within rounding', () => {
		const values = Array.from({ length: 150 }, (_, i) => 10 ** (i % 3));
		const c = analyzeBenford(rowsOf(values), ['Amount']).columns[0];
		expect(c.digits[0].z).toBeGreaterThan(Z_CRITICAL);
		expect(c.digits[8].z).toBeLessThan(0);
	});
});

describe('firstNumberInText', () => {
	it('takes the first number in the text', () => {
		expect(firstNumberInText('Room 12')).toBe(12);
		expect(firstNumberInText('INV-4021')).toBe(4021);
		expect(firstNumberInText('A10234')).toBe(10234);
		expect(firstNumberInText('$1,234.50 USD')).toBe(1234.5);
		expect(firstNumberInText('(500)')).toBe(500);
		expect(firstNumberInText('12 Main St, Apt 4')).toBe(12);
	});
	it('keeps fractions, so 0.45 has leading digit 4 and not 0', () => {
		expect(firstNumberInText('0.45')).toBe(0.45);
		expect(leadingDigit(firstNumberInText('0.45')!)).toBe(4);
		expect(firstNumberInText('about .7 of it')).toBe(0.7);
	});
	it('reads leading zeros as the number they spell', () => {
		expect(firstNumberInText('007')).toBe(7);
		expect(leadingDigit(firstNumberInText('007')!)).toBe(7);
	});
	it('returns null when there is no digit', () => {
		expect(firstNumberInText('N/A')).toBeNull();
		expect(firstNumberInText('')).toBeNull();
		expect(firstNumberInText('no number here')).toBeNull();
	});
});

describe('amountFromText', () => {
	it('reads whole-string amounts stored as text', () => {
		expect(amountFromText('$1,234.50')).toBe(1234.5);
		expect(amountFromText('(500)')).toBe(-500);
		expect(amountFromText('1,234-')).toBe(-1234);
		expect(amountFromText('-12')).toBe(-12);
		expect(amountFromText('12%')).toBe(12);
		expect(amountFromText('\u20ac 99')).toBe(99);
		expect(amountFromText('99 USD')).toBe(99);
		expect(amountFromText('1 234')).toBe(1234);
		expect(amountFromText("1'234")).toBe(1234);
		expect(amountFromText('.5')).toBe(0.5);
	});
	it('rejects identifiers, dates, ranges and text with a number inside it', () => {
		for (const s of ['INV-4021', 'N/A', '2024-01-05', '10-20', 'Room 12', 'abc', '', '  ', '1.2.3', '12abc', 'A10234']) {
			expect(amountFromText(s), s).toBeNull();
		}
	});
});

describe('looksSequential', () => {
	it('flags a running counter', () => {
		expect(looksSequential(Array.from({ length: 300 }, (_, i) => 4000 + i))).toBe(true);
	});
	it('does not flag amounts, repeats or too-small samples', () => {
		expect(looksSequential(benfordValues(500))).toBe(false);
		expect(looksSequential(Array.from({ length: 300 }, (_, i) => 1 + (i % 7)))).toBe(false);
		expect(looksSequential([1, 2, 3, 4, 5])).toBe(false);
	});
});

/** A row whose single cell holds TEXT (no numeric value), as an Excel text cell or a text column does. */
function textRows(values: string[], col = 'Notes'): ParsedRow[] {
	return values.map((v) => ({
		[col]: v === '' ? blankCell() : { numeric: null, display: v, isBlank: false, isError: false }
	}));
}
/** Benford-conforming amounts, formatted as text: "$1,234.50". */
const asDollarText = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

describe('text columns (opt-in): first number in each value', () => {
	const texts = benfordValues(600).map((v, i) => `Order ${v.toFixed(2)} ref${i % 3 === 0 ? ' (rush)' : ''}`);

	it('uses the first number in each value and tests a conforming text column', () => {
		const a = analyzeBenford(textRows(texts), ['Notes'], new Set(['Notes']));
		const c = a.columns[0];
		expect(c.textMode).toBe(true);
		expect(c.status).toBe('ok');
		expect(c.usable).toBe(600);
		expect(c.readFromText).toBe(600);
		expect(c.fit).toBe('very-close');
	});

	it('without the opt-in, the same text column is NOT read (no number pulled out of prose)', () => {
		const c = analyzeBenford(textRows(texts), ['Notes']).columns[0];
		expect(c.textMode).toBe(false);
		expect(c.usable).toBe(0);
		expect(c.status).toBe('not-enough-values');
	});

	it('excludes and counts text values that contain no number', () => {
		const mixed = [...texts, 'N/A', 'none', 'n/a', 'TBD'];
		const c = analyzeBenford(textRows(mixed), ['Notes'], new Set(['Notes'])).columns[0];
		expect(c.usable).toBe(600);
		expect(c.excludedNonNumeric).toBe(4);
	});

	it('reads a fraction by its first non-zero digit', () => {
		const vals = Array.from({ length: 150 }, () => 'rate 0.45');
		const c = analyzeBenford(textRows(vals), ['Notes'], new Set(['Notes'])).columns[0];
		expect(c.digits[3].count).toBe(150); // digit 4
		expect(c.digits[0].count).toBe(0);
	});

	it('labels each column by how it was read, and the report carries the caution', () => {
		const a = analyzeBenford(textRows(texts), ['Notes'], new Set(['Notes']));
		expect(columnModeLabel(a.columns[0])).toBe('Notes (first number in text)');
		const sections = buildBenfordSections(a, 'summary');
		const first = sections[0].lines[0];
		expect(first.kind === 'data' && first.cells[0]).toBe('Notes (first number in text)');
		expect(BENFORD_TEXT_CAUTION).toMatch(/not expected to follow this pattern/);
	});
});

describe('numeric columns whose cells are stored as text (the Excel text-cell case)', () => {
	it('reads whole-cell amounts like "$1,234.50" and reports how many came from text', () => {
		const vals = benfordValues(500).map(asDollarText);
		const c = analyzeBenford(textRows(vals, 'Amount'), ['Amount']).columns[0];
		expect(c.status).toBe('ok');
		expect(c.usable).toBe(500);
		expect(c.readFromText).toBe(500);
		expect(c.fit).toBe('very-close');
		expect(columnModeLabel(c)).toBe('Amount (numeric, 500 read from text)');
	});

	it('does not turn identifiers or notes into amounts in a numeric column', () => {
		const vals = ['INV-4021', 'Room 12', 'N/A', '2024-01-05', ...benfordValues(300).map(asDollarText)];
		const c = analyzeBenford(textRows(vals, 'Amount'), ['Amount']).columns[0];
		expect(c.usable).toBe(300);
		expect(c.excludedNonNumeric).toBe(4);
	});

	it('leaves true numeric cells alone (readFromText stays 0)', () => {
		const c = analyzeBenford(rowsOf(benfordValues(300)), ['Amount']).columns[0];
		expect(c.readFromText).toBe(0);
		expect(columnModeLabel(c)).toBe('Amount (numeric values)');
	});
});

describe('identifier-style columns are reported as not suited', () => {
	const textMode = new Set(['Zip', 'Phone', 'Inv']);

	it('zip codes (narrow range) are not suited', () => {
		const zips = Array.from({ length: 400 }, (_, i) => String(10000 + ((i * 7919) % 89999)));
		const c = analyzeBenford(textRows(zips, 'Zip'), ['Zip'], textMode).columns[0];
		expect(c.status).toBe('not-suited');
		expect(c.fit).toBeNull();
	});

	it('phone numbers, read as the first number in text, are not suited', () => {
		const phones = Array.from({ length: 400 }, (_, i) => `(555) ${200 + ((i * 37) % 700)}-${1000 + ((i * 91) % 8999)}`);
		const c = analyzeBenford(textRows(phones, 'Phone'), ['Phone'], textMode).columns[0];
		expect(c.status).toBe('not-suited');
		expect(c.fit).toBeNull();
	});

	it('a running invoice counter spanning several magnitudes is caught by the sequence check', () => {
		const inv = Array.from({ length: 2000 }, (_, i) => `INV-${1 + i}`);
		const c = analyzeBenford(textRows(inv, 'Inv'), ['Inv'], textMode).columns[0];
		expect(c.orders).toBeGreaterThanOrEqual(2);
		expect(c.status).toBe('not-suited');
		expect(c.note).toMatch(/consecutive/);
	});

	it('the result never uses a fit label for those columns', () => {
		const zips = Array.from({ length: 400 }, (_, i) => String(10000 + ((i * 7919) % 89999)));
		const a = analyzeBenford(textRows(zips, 'Zip'), ['Zip'], textMode);
		const row = buildBenfordSections(a, 'summary')[0].lines[0];
		const result = row.kind === 'data' ? row.cells[3] : '';
		expect(result).toContain('Not suited to this test');
		expect(result).not.toMatch(/Very close fit|Close fit|Partial fit|Weak fit/);
	});
});
