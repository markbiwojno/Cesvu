/**
 * src/lib/report/key-facts-patterns.ts - the patterns behind the Key Facts report.
 *
 * Four kinds of fact are found by fixed patterns (no model, no guessing), always shown as written:
 *   dates, money amounts, percentages, and durations ("30 days", "within two weeks").
 * Each pattern is written to leave out what looks similar but isn't: a section number (4.2.1),
 * a bare year, a page number, a phone number, a plain number with no currency, a ratio (3:1).
 * Dates with no year ("March 14") are left out on purpose: "may 5" is mostly the word "may".
 */

export type FactKind = 'date' | 'money' | 'percent' | 'duration';
export const FACT_KINDS: FactKind[] = ['date', 'money', 'percent', 'duration'];

export const FACT_LABELS: Record<FactKind, string> = {
	date: 'Dates',
	money: 'Money amounts',
	percent: 'Percentages',
	duration: 'Durations and deadlines'
};

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';
const MONTH_ABBR = 'Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
const MONTH = `(?:${MONTHS}|${MONTH_ABBR})`;
const ORD = '(?:st|nd|rd|th)?';

/** Date shapes, longest first. Every one ends in a four-digit year. */
const DATE_SOURCES = [
	// the 14th day of March, 2023
	`(?:the\\s+)?\\d{1,2}${ORD}\\s+day\\s+of\\s+${MONTH}\\.?,?\\s+\\d{4}`,
	// March 14, 2023 / Mar. 14 2023 / March 14th, 2023
	`${MONTH}\\.?\\s+\\d{1,2}${ORD},?\\s+\\d{4}`,
	// 14 March 2023 / 14th of March, 2023
	`\\d{1,2}${ORD}\\s+(?:of\\s+)?${MONTH}\\.?,?\\s+\\d{4}`,
	// 2023-03-14 / 2023/03/14 / 2023.03.14
	'\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}',
	// 03/14/2023 / 14-03-2023 (slash or hyphen)
	'\\d{1,2}[-/]\\d{1,2}[-/]\\d{4}',
	// 14.03.2023: dots are also how version numbers are written (1.2.2024), so a dotted date needs a
	// real day and month: 13-31 or 01-31 first, and 01-12 second.
	'(?:0?[1-9]|[12]\\d|3[01])\\.(?:0?[1-9]|1[0-2])\\.\\d{4}'
];

/** A version number: "v1.2.2024", "version 1.2.2024". Not a date. */
const VERSION_BEFORE = '(?<!(?:v|ver|version|rev|release)\\.?\\s?)';

export const DATE_RE = new RegExp(`(?<![\\w/.-])${VERSION_BEFORE}(?:${DATE_SOURCES.join('|')})(?![\\w/-]|\\.\\d)`, 'gi');

const CURRENCY_WORDS = '(?:USD|US\\$|CAD|AUD|NZD|EUR|GBP|CHF|JPY|CNY|INR|MXN|SGD|HKD)';
const SYMBOL = '(?:US\\$|C\\$|A\\$|NZ\\$|\\$|\\u20AC|\\u00A3|\\u00A5|\\u20B9)';
const AMOUNT = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
const SCALE = '(?:\\s?(?:thousand|million|billion|trillion|[KkMmBb](?![A-Za-z])))?';

/** $1,250.50 / USD 5,000 / EUR 300 / £2.5 million / $12M, or a number followed by dollars, euros or pounds. */
export const MONEY_RE = new RegExp(
	[
		`(?<![\\w$])${SYMBOL}\\s?(?:${AMOUNT})${SCALE}`,
		`(?<![\\w])${CURRENCY_WORDS}\\s?(?:${AMOUNT})${SCALE}`,
		`(?<![\\w.,])(?:${AMOUNT})${SCALE}\\s+(?:US\\s+dollars?|dollars?|euros?|pounds(?:\\s+sterling)?|yen|rupees?|${CURRENCY_WORDS})\\b`
	].join('|'),
	'gi'
);

/** 5% / 12.5 % / 12.5 percent / 5 per cent / 5 percentage points. */
export const PERCENT_RE = /(?<![\w.,])\d+(?:\.\d+)?\s?(?:%|percent\b|per\s?cent\b|percentage\s+points?\b)/gi;

const NUMBER_WORDS =
	'(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)';
const UNIT = '(?:business\\s+days?|working\\s+days?|calendar\\s+days?|banking\\s+days?|days?|weeks?|fortnights?|months?|years?|hours?|quarters?)';

/** 30 days / thirty (30) days / within 2 weeks / 6 months / 5 business days / twelve-month. */
export const DURATION_RE = new RegExp(
	[
		// thirty (30) days / one hundred eighty (180) days / one hundred and eighty (180) days
		`(?<![\\w])${NUMBER_WORDS}(?:[- ](?:and\\s+)?${NUMBER_WORDS}){0,3}\\s*\\(\\d+\\)[\\s-]*${UNIT}\\b`,
		// 30 days / 2.5 years / 6-month
		`(?<![\\w.,/-])\\d+(?:\\.\\d+)?[\\s-]*${UNIT}(?![\\w])`,
		// thirty days / two weeks / twenty-one days / one hundred twenty days
		`(?<![\\w])${NUMBER_WORDS}(?:[- ](?:and\\s+)?${NUMBER_WORDS}){0,3}[\\s-]+${UNIT}\\b`
	].join('|'),
	'gi'
);

export const FACT_PATTERNS: Record<FactKind, RegExp> = {
	date: DATE_RE,
	money: MONEY_RE,
	percent: PERCENT_RE,
	duration: DURATION_RE
};

/**
 * "03/04/2026" could be 3 April or 4 March. True only for a numeric date whose first two numbers
 * are both 12 or under and different (03/03/2026 is the same either way). A year-first date
 * (2026-03-04) is unambiguous.
 */
export function isAmbiguousDate(text: string): boolean {
	const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{4}$/.exec(text.trim());
	if (!m) return false;
	const a = Number(m[1]);
	const b = Number(m[2]);
	return a >= 1 && a <= 12 && b >= 1 && b <= 12 && a !== b;
}
