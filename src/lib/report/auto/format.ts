/**
* src/lib/report/auto/format.ts - display formatting for the automated reports
* (money, percentages, counts, dates). Formatting never changes a value; the
* currency only decides the symbol and decimals shown.
*/

import type { Figure } from './figures.js';

export interface CurrencyOption {
	code: string;
	label: string;
}

/** USD first: it is the default. */
export const CURRENCIES: CurrencyOption[] = [
	{ code: 'USD', label: 'US dollar (USD)' },
	{ code: 'EUR', label: 'Euro (EUR)' },
	{ code: 'GBP', label: 'British pound (GBP)' },
	{ code: 'CAD', label: 'Canadian dollar (CAD)' },
	{ code: 'AUD', label: 'Australian dollar (AUD)' },
	{ code: 'NZD', label: 'New Zealand dollar (NZD)' },
	{ code: 'CHF', label: 'Swiss franc (CHF)' },
	{ code: 'JPY', label: 'Japanese yen (JPY)' },
	{ code: 'INR', label: 'Indian rupee (INR)' },
	{ code: 'MXN', label: 'Mexican peso (MXN)' }
];

export const DEFAULT_CURRENCY = 'USD';

export const NOT_AVAILABLE = 'n/a';

export function isKnownCurrency(code: string): boolean {
	return CURRENCIES.some((c) => c.code === code);
}

export function formatMoney(value: number | null, currency: string = DEFAULT_CURRENCY): string {
	if (value === null || !Number.isFinite(value)) return NOT_AVAILABLE;
	const code = isKnownCurrency(currency) ? currency : DEFAULT_CURRENCY;
	const text = new Intl.NumberFormat('en-US', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).format(value);
	// A negative amount reads "-$1,200.00"; keep that plain minus (it exists in every font).
	return text.replace(/\u2212/g, '-');
}

export function formatFigureMoney(f: Figure, currency: string = DEFAULT_CURRENCY): string {
	return f.value === null ? NOT_AVAILABLE : formatMoney(f.value, currency);
}

export function formatPercent(value: number | null, digits = 1): string {
	if (value === null || !Number.isFinite(value)) return NOT_AVAILABLE;
	return (value * 100).toFixed(digits) + '%';
}

export function formatCount(value: number | null): string {
	if (value === null || !Number.isFinite(value)) return NOT_AVAILABLE;
	return Math.round(value).toLocaleString('en-US');
}

export function formatDecimal(value: number | null, digits = 1): string {
	if (value === null || !Number.isFinite(value)) return NOT_AVAILABLE;
	return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Epoch ms (UTC) to YYYY-MM-DD. */
export function formatDate(ms: number | null): string {
	if (ms === null || !Number.isFinite(ms)) return NOT_AVAILABLE;
	return new Date(ms).toISOString().slice(0, 10);
}

/** Epoch ms (UTC) to YYYY-MM. */
export function monthKey(ms: number): string {
	return new Date(ms).toISOString().slice(0, 7);
}

/** "2026-10-02 to 2026-12-30", one date when both ends are the same. */
export function formatPeriod(start: number | null, end: number | null): string {
	if (start === null || end === null) return NOT_AVAILABLE;
	return start === end ? formatDate(start) : formatDate(start) + ' to ' + formatDate(end);
}