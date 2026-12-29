import { describe, it, expect } from 'vitest';
import { getTextKeyFacts, maskImageTokens } from './key-facts-cache.js';

describe('getTextKeyFacts', () => {
	it('labels each fact with its line and records its exact character range', () => {
		const text = ['Intro line', 'The fee is $1,250.50 due.', 'We meet on 03/04/2026 to sign.'].join('\n');
		const r = getTextKeyFacts(text);
		const money = r.kinds.find((k) => k.kind === 'money')!.facts;
		expect(money).toHaveLength(1);
		expect(money[0].location).toBe('Line 2');
		expect(text.slice(money[0].start, money[0].end)).toBe('$1,250.50');
		const date = r.kinds.find((k) => k.kind === 'date')!.facts;
		expect(date).toHaveLength(1);
		expect(date[0].location).toBe('Line 3');
		expect(text.slice(date[0].start, date[0].end)).toBe('03/04/2026');
	});

	it('labels by character position when the file has no line breaks', () => {
		const money = getTextKeyFacts('The fee is $1,250.50 due.').kinds.find((k) => k.kind === 'money')!.facts;
		expect(money[0].location).toBe('Char 12');
	});

	it('returns the same result for the same text', () => {
		const text = 'Paid $40 on 01/02/2026.';
		expect(getTextKeyFacts(text)).toBe(getTextKeyFacts(text));
	});

	it('blanks DOCX image tokens without changing the length, so offsets still line up', () => {
		const text = 'See the chart ![Fee table]() due 03/04/2026.';
		const masked = maskImageTokens(text);
		expect(masked).toHaveLength(text.length);
		expect(masked).not.toContain('![');
		expect(masked).toContain('due 03/04/2026.');
		expect(maskImageTokens('no images here')).toBe('no images here');
	});

	it('does not read a date or amount inside an image token', () => {
		const masked = maskImageTokens('Table ![Paid $900 on 01/02/2026]() end.');
		expect(getTextKeyFacts(masked).kinds.every((k) => k.total === 0)).toBe(true);
	});

	it('finds nothing in an empty document', () => {
		expect(getTextKeyFacts('').kinds.every((k) => k.total === 0)).toBe(true);
	});
});
