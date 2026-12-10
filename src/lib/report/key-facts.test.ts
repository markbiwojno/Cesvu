/**
 * Key Facts: dates, money, percentages and durations are found as written, and the look-alikes
 * (section numbers, bare years, page numbers, plain numbers, ratios) are left out.
 * Reporting and limits are in key-facts-more.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { extractKeyFacts, type FactKind, type PageInput } from './key-facts.js';
import { isAmbiguousDate } from './key-facts-patterns.js';

const one = (text: string): PageInput[] => [{ page: 1, text }];
const found = (kind: FactKind, text: string): string[] =>
	extractKeyFacts(one(text), [kind]).kinds[0].facts.map((f) => f.text);

describe('dates', () => {
	it.each([
		['Signed on March 14, 2023 in Ohio.', 'March 14, 2023'],
		['Signed on Mar. 14 2023.', 'Mar. 14 2023'],
		['Signed on March 14th, 2023.', 'March 14th, 2023'],
		['Signed on 14 March 2023.', '14 March 2023'],
		['Signed on 14th of March, 2023.', '14th of March, 2023'],
		['Made the 14th day of March, 2023, by and between', 'the 14th day of March, 2023'],
		['Dated 2023-03-14 by the parties.', '2023-03-14'],
		['Dated 2023/03/14.', '2023/03/14'],
		['Dated 03/14/2023 by the parties.', '03/14/2023'],
		['Dated 14.03.2023 by the parties.', '14.03.2023'],
		['Dated 14-03-2023.', '14-03-2023']
	])('finds the date in "%s" as written', (text, expected) => {
		expect(found('date', text)).toEqual([expected]);
	});

	it('finds every date, in order, with none repeated', () => {
		expect(found('date', 'From January 1, 2024 to December 31, 2024, and again on 2025-06-30.')).toEqual([
			'January 1, 2024',
			'December 31, 2024',
			'2025-06-30'
		]);
	});

	it('leaves out what only looks like a date', () => {
		expect(found('date', 'See Section 4.2.1 and clause 12.3.4 on page 5. Call 555-123-4567. Version 1.2.2024.')).toEqual([]);
		expect(found('date', 'In 2024 the company grew. Revenue for fiscal 2023 was flat.')).toEqual([]);
		expect(found('date', 'It may 5 times be repeated. March 14 is a date with no year.')).toEqual([]);
		expect(found('date', 'Invoice 2023-0314 and ref 12/2023.')).toEqual([]);
	});

	it('does not read a date out of the middle of a longer number', () => {
		expect(found('date', 'Order 120230314 and 1/2/20234.')).toEqual([]);
	});

	it('keeps the text as written, never converting it', () => {
		const [f] = extractKeyFacts(one('Dated 03/04/2026.'), ['date']).kinds[0].facts;
		expect(f.text).toBe('03/04/2026');
	});
});

describe('date ambiguity', () => {
	it('flags a numeric date that can be read two ways', () => {
		expect(isAmbiguousDate('03/04/2026')).toBe(true);
		expect(isAmbiguousDate('12-01-2026')).toBe(true);
		expect(extractKeyFacts(one('Dated 03/04/2026.'), ['date']).kinds[0].facts[0].ambiguous).toBe(true);
	});

	it('does not flag a date that reads one way', () => {
		expect(isAmbiguousDate('03/14/2026')).toBe(false);
		expect(isAmbiguousDate('14.03.2026')).toBe(false);
		expect(isAmbiguousDate('03/03/2026')).toBe(false);
		expect(isAmbiguousDate('2026-03-04')).toBe(false);
		expect(isAmbiguousDate('March 4, 2026')).toBe(false);
	});
});

describe('money', () => {
	it.each([
		['The fee is $1,250.50 per month.', '$1,250.50'],
		['Pay USD 5,000 on signing.', 'USD 5,000'],
		['A deposit of \u20AC300 applies.', '\u20AC300'],
		['Capped at \u00A32.5 million in total.', '\u00A32.5 million'],
		['Raised $12M last year.', '$12M'],
		['Raised $1.2 billion.', '$1.2 billion'],
		['The price is 1,250 dollars.', '1,250 dollars'],
		['The price is 300 euros.', '300 euros'],
		['Paid in US$ 400.', 'US$ 400'],
		['Capped at 5 million dollars.', '5 million dollars']
	])('finds the amount in "%s" as written', (text, expected) => {
		expect(found('money', text)).toEqual([expected]);
	});

	it('finds each amount once', () => {
		expect(found('money', 'Rent is $1,200 and a deposit is $2,400.')).toEqual(['$1,200', '$2,400']);
	});

	it('leaves out numbers that are not money', () => {
		expect(found('money', 'See page 12 and Section 4.2. There were 1,250 employees in 2023.')).toEqual([]);
		expect(found('money', 'Room 1200, flight 450, call 555-1234.')).toEqual([]);
	});
});

describe('percentages', () => {
	it.each([
		['Interest of 5% a year.', '5%'],
		['Interest of 12.5 % a year.', '12.5 %'],
		['Interest of 12.5 percent a year.', '12.5 percent'],
		['Interest of 5 per cent a year.', '5 per cent'],
		['Up by 2 percentage points.', '2 percentage points']
	])('finds the percentage in "%s"', (text, expected) => {
		expect(found('percent', text)).toEqual([expected]);
	});

	it('leaves out ratios and bare numbers', () => {
		expect(found('percent', 'A ratio of 3:1, 50 people, and percent signs % alone.')).toEqual([]);
	});
});

describe('durations', () => {
	it.each([
		['Payable within 30 days of receipt.', '30 days'],
		['Payable within thirty (30) days of receipt.', 'thirty (30) days'],
		['Notice of 2 weeks is required.', '2 weeks'],
		['Notice of two weeks is required.', 'two weeks'],
		['A term of 6 months.', '6 months'],
		['Within 5 business days.', '5 business days'],
		['A twelve-month term.', 'twelve-month'],
		['A 6-month term.', '6-month'],
		['A term of 2.5 years.', '2.5 years'],
		['Renews each year for one year.', 'one year'],
		['Within one hundred eighty (180) days.', 'one hundred eighty (180) days'],
		['Within one hundred and twenty days.', 'one hundred and twenty days'],
		['Within twenty-one calendar days.', 'twenty-one calendar days']
	])('finds the duration in "%s" as written', (text, expected) => {
		expect(found('duration', text)).toEqual([expected]);
	});

	it('does not find a unit inside a longer word, or a bare unit', () => {
		expect(found('duration', 'Monthly yearly daily. The days are long. Weekends and hourly rates.')).toEqual([]);
	});
});
