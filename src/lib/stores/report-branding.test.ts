/**
 * The shared "report branding" setting: on by default, switched by the checkbox on every report's
 * options screen, remembered, and NOT reset when a document is closed (it is a preference, not
 * document state). The Svelte screens have no test harness, so their wiring is checked from the
 * source text, like show-note-pins.test.ts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspace } from './workspace.svelte.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(join(here, rel), 'utf8').replace(/\r\n/g, '\n');

describe('workspace.reportBranding', () => {
	beforeEach(() => {
		workspace.setReportBranding(true);
	});

	it('is on by default', () => {
		expect(workspace.reportBranding).toBe(true);
	});

	it('can be turned off and on again', () => {
		workspace.setReportBranding(false);
		expect(workspace.reportBranding).toBe(false);
		workspace.setReportBranding(true);
		expect(workspace.reportBranding).toBe(true);
	});

	it('survives closing a document', () => {
		workspace.setReportBranding(false);
		workspace.closeDocument();
		expect(workspace.reportBranding).toBe(false);
	});
});

describe('branding wiring in the report screens', () => {
	const modal = read('../components/report/GenerateReportModal.svelte');
	const panel = read('../components/report/AutoReportPanel.svelte');

	it('shows the checkbox once on every options screen of the modal', () => {
		// Every options screen has exactly one "Page size" field, so it is a count of the screens.
		const screens = (modal.match(/>Page size<\/span>/g) ?? []).length;
		expect(screens).toBe(11);
		expect((modal.match(/<BrandingCheckbox \/>/g) ?? []).length).toBe(screens);
	});

	it('passes the setting to every report request in the modal', () => {
		expect((modal.match(/branding: workspace\.reportBranding,/g) ?? []).length).toBe(11);
	});

	it('shows the checkbox on the Automated Report panel and passes the setting with its settings', () => {
		expect(panel).toContain('<BrandingCheckbox />');
		expect(panel).toContain('branding: workspace.reportBranding');
	});

	it('writes the label the user sees, and one shared component reads and writes the same setting', () => {
		const box = read('../components/report/BrandingCheckbox.svelte');
		expect(box).toContain('Add Cesvu credit to report footer');
		expect(box).toContain('workspace.reportBranding');
		expect(box).toContain('workspace.setReportBranding(e.currentTarget.checked)');
	});
});
