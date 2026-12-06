import { describe, it, expect } from 'vitest';
import { reportDisclaimer, DISCLAIMER_BASE, DISCLAIMER_SHORT } from './disclaimer.js';

describe('report disclaimer', () => {
	it('uses the agreed wording, with no "misrepresentations"', () => {
		const d = reportDisclaimer();
		expect(d.full).toContain('For reference purposes only. Not audited. May contain errors or omissions.');
		expect(d.full).not.toMatch(/misrepresent|purporses/i);
		expect(d.short).toBe(DISCLAIMER_SHORT);
		expect(DISCLAIMER_BASE.startsWith('For reference purposes only')).toBe(true);
	});
	it('adds the extra sentence only for Benford and text analysis', () => {
		expect(reportDisclaimer('benford').full).toContain('does not show the data is wrong');
		expect(reportDisclaimer('text').full).toContain('estimates from the wording');
		expect(reportDisclaimer('general').full).not.toContain('departure');
		expect(reportDisclaimer('benford').full).not.toMatch(/\brisk\b|suspicious|fraud|anomal/i);
	});
	it('is plain ASCII so every font can draw it', () => {
		for (const k of ['general', 'benford', 'text'] as const) {
			const d = reportDisclaimer(k);
			expect(/^[\x20-\x7E]+$/.test(d.full + d.short)).toBe(true);
		}
	});
});
