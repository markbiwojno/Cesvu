import { describe, it, expect } from 'vitest';
import { buildReportPdf, type ReportPdfInput } from './pdf-writer.js';
import { findPairOutliers } from './pair-outliers.js';
import { buildPairSections } from './pair-sections.js';
import { fonts, pdfText } from './playbook-report-test-helpers.js';
import type { ParsedRow } from './summary-report.js';

const cell = (v: number) => ({ numeric: v, display: String(v), isBlank: false, isError: false });

function rowsWithOutlier(): ParsedRow[] {
	return Array.from({ length: 300 }, (_, i) => {
		const x = 1000 + i * 40;
		const y = i === 20 ? 400 : Math.round(x * 0.6 + ((i * 13) % 17));
		return { Amount: cell(x), Undisbursed: cell(y) } as ParsedRow;
	});
}

describe('linked-column scatter in the PDF', () => {
	it('draws the chart, the axis titles, the key and the tables without failing', async () => {
		const a = findPairOutliers(rowsWithOutlier(), [{ x: 'Amount', y: 'Undisbursed' }], 'standard', true);
		expect(a.totalFlagged).toBeGreaterThan(0);
		const input: ReportPdfInput = {
			title: 'Linked test',
			fileName: 'f.csv',
			generatedAtDisplay: 'now',
			sha256Full: 'a'.repeat(64),
			settingsLines: [],
			kpiLines: [],
			warnings: [],
			pageSize: 'A4',
			sections: buildPairSections(a, 'summary-and-detail'),
			visuals: { scatters: a.pairs.map((p) => p.scatter!) }
		};
		const text = await pdfText((await buildReportPdf(input, fonts())).bytes);
		expect(text).toContain('Undisbursed vs Amount');
		expect(text).toContain('Typical relationship');
		expect(text).toContain('Outlier fence');
		expect(text).toContain('log scale');
		expect(text).toContain('Linked columns summary');
	});

	it('draws a chart with no flagged rows and a flat fit', async () => {
		const rows = Array.from({ length: 50 }, (_, i) => ({ A: cell(i + 1), B: cell((i + 1) * 2) }) as ParsedRow);
		const a = findPairOutliers(rows, [{ x: 'A', y: 'B' }], 'standard', false);
		const input: ReportPdfInput = {
			title: 'Flat', fileName: 'f.csv', generatedAtDisplay: 'now', sha256Full: 'b'.repeat(64),
			settingsLines: [], kpiLines: [], warnings: [], pageSize: 'Letter', sections: [],
			visuals: { scatters: a.pairs.map((p) => p.scatter!) }
		};
		const text = await pdfText((await buildReportPdf(input, fonts())).bytes);
		expect(text).toContain('B vs A');
	});
});
