/**
 * The shared report header setting and logo: the header is on by default and remembered, the logo is
 * the user's own upload (session only, null = the Cesvu logo), and both are independent of the footer
 * credit. The Svelte screens have no test harness, so their wiring is checked from the source text,
 * like report-branding.test.ts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspace } from './workspace.svelte.js';
import { HEADER_PREF_KEY, loadReportHeader, saveReportHeader } from '../report/branding-pref.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(join(here, rel), 'utf8').replace(/\r\n/g, '\n');
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe('workspace.reportHeader and reportLogo', () => {
	beforeEach(() => {
		workspace.setReportHeader(true);
		workspace.setReportLogo(null);
		workspace.setReportBranding(true);
	});

	it('the header is on and there is no own logo by default', () => {
		expect(workspace.reportHeader).toBe(true);
		expect(workspace.reportLogo).toBeNull();
	});

	it('the header can be switched off and on, independently of the footer credit', () => {
		workspace.setReportHeader(false);
		expect(workspace.reportHeader).toBe(false);
		expect(workspace.reportBranding).toBe(true);
		workspace.setReportHeader(true);
		workspace.setReportBranding(false);
		expect(workspace.reportHeader).toBe(true);
	});

	it('keeps a logo until it is removed, and survives closing a document', () => {
		const logo = { name: 'acme.png', bytes: new Uint8Array([1, 2, 3]), format: 'png' as const };
		workspace.setReportLogo(logo);
		expect(workspace.reportLogo).toEqual(logo);
		workspace.closeDocument();
		expect(workspace.reportLogo).toEqual(logo);
		workspace.setReportLogo(null);
		expect(workspace.reportLogo).toBeNull();
	});
});

describe('header preference storage', () => {
	const memory = (initial: Record<string, string> = {}) => {
		const data = { ...initial };
		return { data, getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => void (data[k] = v) };
	};

	it('is on when nothing is saved, off only when saved as off, and uses its own key', () => {
		expect(loadReportHeader(memory())).toBe(true);
		const s = memory();
		saveReportHeader(false, s);
		expect(s.data[HEADER_PREF_KEY]).toBe('off');
		expect(HEADER_PREF_KEY).not.toBe('cesvu_report_branding');
		expect(loadReportHeader(s)).toBe(false);
		expect(loadReportHeader(memory({ [HEADER_PREF_KEY]: 'banana' }))).toBe(true);
	});

	it('never throws when storage is missing or blocked', () => {
		const blocked = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
		expect(loadReportHeader(null)).toBe(true);
		expect(loadReportHeader(blocked)).toBe(true);
		expect(() => saveReportHeader(false, blocked)).not.toThrow();
	});
});

describe('header wiring in the report screens', () => {
	const modal = read('../components/report/GenerateReportModal.svelte');
	const panel = read('../components/report/AutoReportPanel.svelte');
	const options = read('../components/report/ReportHeaderOptions.svelte');

	it('shows the header options once on every options screen, beside the credit checkbox', () => {
		const screens = count(modal, />Page size<\/span>/g);
		expect(count(modal, /<ReportHeaderOptions \/>/g)).toBe(screens);
		expect(count(modal, /<ReportHeaderOptions \/>\n\s*<BrandingCheckbox \/>/g)).toBe(screens);
	});

	it('passes the header to every report request in the modal', () => {
		expect(count(modal, /header: reportHeaderOption\(\),/g)).toBe(11);
		expect(modal).toContain('show: workspace.reportHeader');
		expect(modal).toContain('workspace.reportLogo');
	});

	it('the Automated panel uses the shared options and its own copy of the logo is gone', () => {
		expect(panel).toContain('<ReportHeaderOptions />');
		expect(panel).toContain('header: workspace.reportHeader');
		expect(panel).toContain('workspace.reportLogo');
		expect(panel).not.toContain('chooseLogo');
		expect(panel).not.toContain('let logo =');
	});

	it('has the labels the user sees, and the logo upload only shows while the header is on', () => {
		expect(options).toContain('Add a header with logo to the first page');
		expect(options).toContain('Company logo (PNG or JPG, optional)');
		expect(options).toContain('The Cesvu logo is used when none is added');
		expect(options).toMatch(/\{#if workspace\.reportHeader\}[\s\S]*Company logo/);
		expect(options).toContain('MAX_LOGO_BYTES');
		expect(options).toContain('sniffImageFormat');
	});
});
