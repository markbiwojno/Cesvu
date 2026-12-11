/**
 * The remembered "Cesvu credit" choice: on by default, off only when saved as off, and never
 * throws when storage is missing, blocked or full.
 */

import { describe, it, expect } from 'vitest';
import { BRANDING_PREF_KEY, loadReportBranding, saveReportBranding } from './branding-pref.js';

function memory(initial: Record<string, string> = {}) {
	const data = { ...initial };
	return {
		data,
		getItem: (k: string) => (k in data ? data[k] : null),
		setItem: (k: string, v: string) => {
			data[k] = v;
		}
	};
}

const throwing = {
	getItem: () => {
		throw new Error('blocked');
	},
	setItem: () => {
		throw new Error('full');
	}
};

describe('report branding preference', () => {
	it('is on when nothing has been saved', () => {
		expect(loadReportBranding(memory())).toBe(true);
	});

	it('remembers off, and remembers on again', () => {
		const s = memory();
		saveReportBranding(false, s);
		expect(s.data[BRANDING_PREF_KEY]).toBe('off');
		expect(loadReportBranding(s)).toBe(false);
		saveReportBranding(true, s);
		expect(loadReportBranding(s)).toBe(true);
	});

	it('treats an unknown stored value as on, so a bad value never hides the credit by accident', () => {
		expect(loadReportBranding(memory({ [BRANDING_PREF_KEY]: 'banana' }))).toBe(true);
		expect(loadReportBranding(memory({ [BRANDING_PREF_KEY]: '' }))).toBe(true);
	});

	it('does not throw when storage is missing or blocked', () => {
		expect(loadReportBranding(null)).toBe(true);
		expect(loadReportBranding(throwing)).toBe(true);
		expect(() => saveReportBranding(false, null)).not.toThrow();
		expect(() => saveReportBranding(false, throwing)).not.toThrow();
	});
});
