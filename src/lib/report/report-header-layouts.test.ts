/** The header in the Column Visual and Document Notes (full text) layouts. */

import { describe, it, expect, vi } from 'vitest';
import { buildColumnVisualPdf, buildDocumentNotesPdf } from './pdf-writer.js';
import { fonts } from './playbook-report-test-helpers.js';
import { ops, PNG } from './report-header-test-helpers.js';

vi.setConfig({ testTimeout: 60_000 });

type Header = { show: boolean; logo?: { bytes: Uint8Array; format: 'png' | 'jpg' } };

describe('header in the other layouts', () => {
	it('Column Visual: drawn when on, nothing when off', async () => {
		const input = (header?: Header) => ({ title: 'c.xlsx \u2014 Column Visual Analysis', fileName: 'c.xlsx', generatedAtDisplay: 'x', sha256Full: 'c'.repeat(64), pageSize: 'Letter' as const, columns: [], header });
		const on = await ops((await buildColumnVisualPdf(input({ show: true }), fonts())).bytes);
		const off = await ops((await buildColumnVisualPdf(input({ show: false }), fonts())).bytes);
		expect(on.paths).toBeGreaterThan(off.paths);
		expect(on.text).toContain('Column Visual Analysis');
	});

	it('Document Notes (full text): drawn when on, nothing when off, own logo works', async () => {
		const input = (header?: Header) => ({
			title: 'n.txt \u2014 Document Notes Report', fileName: 'n.txt', generatedAtDisplay: 'x', sha256Full: 'b'.repeat(64), settingsLines: ['s'], pageSize: 'Letter' as const,
			segments: [{ kind: 'text' as const, text: 'Some text.' }], notes: [], header
		});
		const on = await ops((await buildDocumentNotesPdf(input({ show: true }), fonts())).bytes);
		const off = await ops((await buildDocumentNotesPdf(input({ show: false }), fonts())).bytes);
		const own = await ops((await buildDocumentNotesPdf(input({ show: true, logo: { bytes: PNG, format: 'png' } }), fonts())).bytes);
		expect(on.paths).toBeGreaterThan(off.paths);
		expect(own.images).toBe(on.images + 1);
	});
});
