/**
 * The Key Dates Calendar is a contract-lens row placed directly after Key Facts Report, it has its
 * own review panel, and every thumbnail says what file it makes (PDF or ICS). The "Generate"
 * button is named the same for every lens. The picker and thumbnails are Svelte components without
 * a test harness, so these are checked from the source text, like key-facts-gating.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), 'utf8').replace(/\r\n/g, '\n');
const modal = read('GenerateReportModal.svelte');
const thumb = read('ReportThumb.svelte');
const panel = read('KeyDatesPanel.svelte');
const workspace = read('../workspace/Workspace.svelte');

function blockOf(condition: string): string {
	const start = modal.indexOf('{#if ' + condition + '}');
	expect(start, condition).toBeGreaterThan(-1);
	let depth = 0;
	const re = /\{#if |\{\/if\}/g;
	re.lastIndex = start;
	for (let m = re.exec(modal); m; m = re.exec(modal)) {
		depth += m[0] === '{#if ' ? 1 : -1;
		if (depth === 0) return modal.slice(start, m.index + m[0].length);
	}
	throw new Error('unbalanced block for ' + condition);
}

describe('Key Dates Calendar row', () => {
	it('is one row, in the contract lens only', () => {
		expect(modal.match(/kind="key-dates"/g)).toHaveLength(1);
		expect(blockOf('isContractLens').match(/kind="key-dates"/g)).toHaveLength(1);
		expect(blockOf('isDocumentLens')).not.toContain('key-dates');
		expect(blockOf('isTabularFile')).not.toContain('key-dates');
	});

	it('comes directly after the Key Facts row', () => {
		const contract = blockOf('isContractLens');
		const facts = contract.indexOf('kind="key-facts"');
		const dates = contract.indexOf('kind="key-dates"');
		expect(facts).toBeGreaterThan(-1);
		expect(dates).toBeGreaterThan(facts);
		const between = contract.slice(facts, dates);
		expect(between.match(/<ReportOption/g)).toHaveLength(1);
	});

	it('is locked when there is no readable text', () => {
		const contract = blockOf('isContractLens');
		expect(contract.slice(contract.indexOf('kind="key-dates"'))).toContain('lockedHint={noTextToSearch}');
	});

	it('opens its own review panel and has no PDF step', () => {
		expect(modal).toContain("phase = 'key-dates-options'");
		expect(modal).toContain('<KeyDatesPanel');
		const factsPhase = modal.indexOf("reportType === 'key-dates'");
		expect(factsPhase).toBe(-1);
	});

	it('passes the contract lens dates to the panel', () => {
		expect(modal).toMatch(/<KeyDatesPanel[^>]*lensDates=\{contractProfile\?\.dates \?\? \[\]\}/);
	});
});

describe('Key Dates review panel', () => {
	it('shows the review warning and needs a confirmation before download', () => {
		expect(panel).toContain('REVIEW_NOTICE');
		expect(panel).toContain('I will check these dates and the rest of the contract myself.');
		expect(panel).toMatch(/canDownload = \$derived\(confirmed && rows\.length > 0\)/);
		expect(panel).toMatch(/disabled=\{!canDownload\}/);
	});

	it('writes a calendar file on the device and sends nothing', () => {
		expect(panel).toContain("type: 'text/calendar;charset=utf-8'");
		expect(panel).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon/);
	});
});

describe('file-type badges', () => {
	it('draws a red PDF badge for every report and a blue ICS badge for the calendar', () => {
		expect(thumb).toContain("'key-dates'");
		expect(thumb).toMatch(/label: 'PDF', fill: '#dc2626'/);
		expect(thumb).toMatch(/label: 'ICS', fill: '#2563eb'/);
		expect(thumb.match(/data-testid="file-badge"/g)).toHaveLength(1);
	});

	it('draws the badge outside the per-report branches, so every kind has one', () => {
		const badgeAt = thumb.indexOf('data-testid="file-badge"');
		const lastBranch = thumb.lastIndexOf('{:else}');
		const closeIf = thumb.indexOf('{/if}', lastBranch);
		expect(badgeAt).toBeGreaterThan(closeIf);
	});
});

describe('Generate button', () => {
	it('is named Generate in the toolbar, shown for every lens, and in the modal title', () => {
		expect(workspace).toMatch(/\{#if isTabularFile \|\| isContract \|\| isDocumentLens\}[\s\S]*?>\s*Generate\s*<\/button>/);
		expect(workspace).not.toContain('Generate Report\n');
		expect(modal).toContain("'Automated Report Generator' : 'Generate'}");
		expect(modal).not.toContain("'Generate Report'");
	});
});
