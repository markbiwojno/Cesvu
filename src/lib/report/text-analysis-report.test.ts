import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildTextAnalysisReport, type TextAnalysisBuildRequest } from './report-worker.js';
import { analyzeTextColumn } from './text-analysis.js';
import {
	buildTextAnalysisSections,
	buildTextAnalysisKpis,
	buildTextAnalysisWarnings,
	clip,
	CELL_TEXT_LIMIT,
	ROWS_PER_LINE,
	MAX_LISTED_ROWS,
	buildTextAnalysisVisuals,
	CLOUD_COMMON_COLOR,
	CLOUD_DISTINCT_COLOR
} from './text-analysis-report.js';

const here = dirname(fileURLToPath(import.meta.url));
let fonts: { regular: ArrayBuffer; bold: ArrayBuffer };

const toAb = (b: Buffer): ArrayBuffer =>
	b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

beforeAll(() => {
	fonts = {
		regular: toAb(readFileSync(join(here, 'fonts/NotoSans-Regular.ttf'))),
		bold: toAb(readFileSync(join(here, 'fonts/NotoSans-Bold.ttf')))
	};
});

/** Invented rows (not real data): garden and pet-care service descriptions. */
const ROWS: string[] = [
	'Lawn mowing, hedge trimming, mulching',
	'Hedge trimming and tree pruning',
	'Lawn mowing and edging',
	'Dog walking, pet sitting, dog grooming',
	'Pet sitting and dog walking',
	'Mulching, planting, garden design',
	'Garden design and planting',
	'Tree pruning, stump removal',
	'Lawn mowing, edging, leaf removal, hedge trimming, mulching, planting, tree pruning, garden design',
	'Dog grooming and boarding',
	'Pet boarding, dog daycare',
	'Leaf removal and gutter cleaning',
	'Lawn mowing, hedge trimming, mulching',
	'GARDENING',
	'N/A',
	'Hedge trimming, lawn mowing, planting',
	'Dog walking',
	'Pet sitting, dog walking, dog boarding',
	'Stump removal and tree pruning',
	'Plantng and mulching',
	'Lawn mowing and hedge trimming for homes',
	'Dog grooming, dog daycare, pet boarding',
	'Garden design, planting, mulching',
	'Tree pruning and leaf removal'
];

function csvBytes(columns: Record<string, string[]>): ArrayBuffer {
	const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
	const names = Object.keys(columns);
	const n = Math.max(...names.map((k) => columns[k].length));
	const lines = [names.join(',')];
	for (let i = 0; i < n; i++) lines.push(names.map((k) => q(columns[k][i] ?? '')).join(','));
	return new TextEncoder().encode(lines.join('\n')).buffer as ArrayBuffer;
}

function request(overrides: Partial<TextAnalysisBuildRequest> = {}): TextAnalysisBuildRequest {
	return {
		fileName: 'services.csv',
		sourceType: 'csv',
		fileBytes: csvBytes({ Name: ROWS.map((_, i) => `Biz ${i + 1}`), Description: ROWS }),
		title: 'services.csv \u2014 Text Column Analysis',
		columns: ['Description'],
		pageSize: 'A4',
		generatedAtDisplay: '2024-01-01 12:00 UTC',
		...overrides
	};
}

async function pdfText(bytes: Uint8Array): Promise<string> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	let out = '';
	for (let p = 1; p <= doc.numPages; p++) {
		const page = await doc.getPage(p);
		out += (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ') + ' ';
	}
	return out.replace(/\s+/g, ' ');
}

describe('clip', () => {
	it('collapses whitespace and shortens long text with an ellipsis', () => {
		expect(clip('a   b\n c')).toBe('a b c');
		const long = clip('word '.repeat(100));
		expect(long.length).toBeLessThanOrEqual(CELL_TEXT_LIMIT);
		expect(long.endsWith('...')).toBe(true);
	});
});

describe('buildTextAnalysisSections', () => {
	const results = [{ column: 'Description', analysis: analyzeTextColumn(ROWS) }];
	const sections = buildTextAnalysisSections(results);
	const headings = sections.map((s) => s.heading);

	it('makes one block of sections per column, headed with the column name', () => {
		expect(headings.every((h) => h?.startsWith('Description: '))).toBe(true);
		expect(headings).toContain('Description: overview');
		expect(headings.some((h) => h?.includes('most listed offerings'))).toBe(true);
		expect(headings.some((h) => h?.includes('key terms'))).toBe(true);
		expect(headings.some((h) => h?.includes('entries that stand out'))).toBe(true);
	});

	it('puts the overview first', () => {
		expect(headings[0]).toBe('Description: overview');
	});

	it('lists the offerings with row counts', () => {
		const s = sections.find((x) => x.heading?.includes('most listed offerings'))!;
		const first = s.lines[0];
		expect(first.kind).toBe('data');
		if (first.kind === 'data') {
			expect(first.cells).toHaveLength(3);
			expect(first.cells[1]).toMatch(/^\d/);
		}
	});

	it('gives every section matching column samples', () => {
		for (const s of sections) {
			expect(s.columnSamples).toHaveLength(s.columns.length);
		}
	});

	it('names the row and the reason for entries that stand out', () => {
		const s = sections.find((x) => x.heading?.includes('entries that stand out'))!;
		const rowOf = (n: string) =>
			s.lines.find((l) => l.kind === 'data' && l.cells[0] === n) as { cells: string[] } | undefined;
		expect(rowOf('15')?.cells[2]).toContain('placeholder');
		expect(rowOf('14')?.cells[2]).toContain('capitals');
	});

	it('lists spelling variants with their rows', () => {
		const s = sections.find((x) => x.heading?.includes('spelling variants'));
		expect(s).toBeDefined();
		const line = s!.lines[0];
		if (line.kind === 'data') {
			expect(line.cells[0]).toBe('plantng');
			expect(line.cells[1]).toBe('planting');
			expect(line.cells[2]).toBe('20');
		}
	});

	it('wraps a long list of row numbers over several lines instead of one huge cell', () => {
		const same = Array.from({ length: 60 }, () => 'Lawn mowing and hedge trimming');
		const sections = buildTextAnalysisSections([{ column: 'D', analysis: analyzeTextColumn(same) }]);
		const s = sections.find((x) => x.heading?.includes('same or similar'))!;
		const rowLines = s.lines.filter((l) => l.kind === 'data' && (l.cells[0] === 'All rows' || l.cells[0] === ''));
		expect(rowLines.length).toBeGreaterThan(1);
		expect(rowLines[0].kind === 'data' && rowLines[0].cells[0]).toBe('All rows');
		for (const l of rowLines) if (l.kind === 'data') expect(l.cells[1].split(', ').length).toBeLessThanOrEqual(ROWS_PER_LINE);
		const all = rowLines.flatMap((l) => (l.kind === 'data' ? l.cells[1].split(', ').map(Number) : []));
		expect(all).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
	});

	it('lists at most 500 row numbers of a big cluster and counts the rest', () => {
		const same = Array.from({ length: 1300 }, () => 'Lawn mowing and hedge trimming');
		const sections = buildTextAnalysisSections([{ column: 'D', analysis: analyzeTextColumn(same) }]);
		const s = sections.find((x) => x.heading?.includes('same or similar'))!;
		const cells = s.lines.flatMap((l) => (l.kind === 'data' ? [l.cells] : []));
		const labelIdx = cells.findIndex((c) => c[0].startsWith('First '));
		expect(cells[labelIdx][0]).toBe('First ' + MAX_LISTED_ROWS + ' rows');
		const listed = cells.slice(labelIdx).filter((c) => /^[0-9]/.test(c[1])).flatMap((c) => c[1].split(', ').map(Number));
		expect(listed).toHaveLength(MAX_LISTED_ROWS);
		expect(listed[MAX_LISTED_ROWS - 1]).toBe(MAX_LISTED_ROWS);
		expect(cells[cells.length - 1][1]).toBe('and 800 more rows');
	});

	it('says All rows when the whole cluster fits under the cap', () => {
		const same = Array.from({ length: 30 }, () => 'Lawn mowing and hedge trimming');
		const sections = buildTextAnalysisSections([{ column: 'D', analysis: analyzeTextColumn(same) }]);
		const s = sections.find((x) => x.heading?.includes('same or similar'))!;
		const labels = s.lines.flatMap((l) => (l.kind === 'data' ? [l.cells[0]] : []));
		expect(labels).toContain('All rows');
		expect(labels.some((x) => x.startsWith('First '))).toBe(false);
	});

	it('has no row cap: every row of a large column is analysed', () => {
		const many = Array.from({ length: 30000 }, (_, i) => 'Service number ' + (i % 50) + ', repair work');
		const a = analyzeTextColumn(many);
		expect(a.filled).toBe(30000);
		expect(a.truncated).toBe(false);
		expect(buildTextAnalysisWarnings([{ column: 'D', analysis: a }])).toEqual([]);
	}, 30000);

	it('skips a column with no text', () => {
		const none = buildTextAnalysisSections([{ column: 'Empty', analysis: analyzeTextColumn(['', null]) }]);
		expect(none).toEqual([]);
	});

	it('writes summary lines and warnings', () => {
		expect(buildTextAnalysisKpis(results)[0]).toBe('Columns analyzed: 1');
		expect(buildTextAnalysisKpis(results)[1]).toContain('Description: 24 descriptions');
		const capped = [{ column: 'D', analysis: analyzeTextColumn(ROWS, { maxRows: 5 }) }];
		expect(buildTextAnalysisWarnings(capped)[0]).toContain('only the first 5');
		const blank = [{ column: 'D', analysis: analyzeTextColumn([]) }];
		expect(buildTextAnalysisWarnings(blank)[0]).toContain('nothing to analyse');
	});
});

describe('buildTextAnalysisVisuals', () => {
	it('builds one cloud per column, sized by rows and coloured by how common the term is', () => {
		const v = buildTextAnalysisVisuals([{ column: 'Description', analysis: analyzeTextColumn(ROWS) }]);
		expect(v?.clouds).toHaveLength(1);
		const cloud = v!.clouds![0];
		expect(cloud.title).toBe('Description: word cloud');
		const mowing = cloud.words.find((w) => w.text === 'mowing')!;
		expect(mowing.weight).toBe(6);
		expect(mowing.color).toBe(CLOUD_COMMON_COLOR);
		const edging = cloud.words.find((w) => w.text === 'edging')!;
		expect(edging.color).toBe(CLOUD_DISTINCT_COLOR);
	});

	it('skips a column with too few terms, and returns nothing when no column qualifies', () => {
		const few = analyzeTextColumn(['Roofing', 'Roofing', 'Siding']);
		expect(buildTextAnalysisVisuals([{ column: 'D', analysis: few }])).toBeUndefined();
		expect(buildTextAnalysisVisuals([])).toBeUndefined();
	});
});

describe('buildTextAnalysisReport: end to end (CSV source)', () => {
	it('builds a PDF with the expected sections and settings', async () => {
		const r = await buildTextAnalysisReport(request(), fonts);
		expect(r.columnsAnalyzed).toBe(1);
		expect(r.descriptionsAnalyzed).toBe(24);
		expect(r.pdfBytes.length).toBeGreaterThan(1000);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('Text Column Analysis');
		expect(text).toContain('Description: overview');
		expect(text).toContain('Description: most listed offerings');
		expect(text).toContain('Description: key terms');
		expect(text).toContain('Columns analyzed: Description');
		expect(text).toContain('Row numbers count data rows');
		expect(text).toContain('Plantng');
		expect(text).not.toContain('${');
		if (process.env.CESVU_WRITE_SAMPLE_PDF) {
			writeFileSync(join(tmpdir(), 'text-analysis-sample.pdf'), r.pdfBytes);
		}
	});

	it('lets short sections share a page, so a small column is not one section per page', async () => {
		const r = await buildTextAnalysisReport(request(), fonts);
		const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const doc = await pdfjs.getDocument({ data: r.pdfBytes.slice() }).promise;
		expect(doc.numPages).toBeLessThanOrEqual(5); // was 8 when every section started a new page
	});

	it('does not call reordered descriptions 100% similar', async () => {
		const r = await buildTextAnalysisReport(request(), fonts);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('same terms in a different order or form');
		expect(text).not.toContain('at least 100%');
	});
	it('draws a word cloud only when asked', async () => {
		const on = await buildTextAnalysisReport(request({ wordCloud: true }), fonts);
		const onText = await pdfText(on.pdfBytes);
		expect(onText).toContain('Description: word cloud');
		expect(onText).toContain('Word cloud: included');
		expect(onText).toContain('hedge');
		const off = await buildTextAnalysisReport(request(), fonts);
		expect(await pdfText(off.pdfBytes)).not.toContain('word cloud');
		if (process.env.CESVU_WRITE_SAMPLE_PDF) writeFileSync(join(tmpdir(), 'text-analysis-cloud.pdf'), on.pdfBytes);
	});

	it('analyses several columns, each on its own', async () => {
		const r = await buildTextAnalysisReport(
			request({
				fileBytes: csvBytes({ A: ROWS, B: ROWS.map((s) => s.toUpperCase().replace(/MOWING/g, 'WASHING')) }),
				columns: ['A', 'B']
			}),
			fonts
		);
		expect(r.columnsAnalyzed).toBe(2);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('A: overview');
		expect(text).toContain('B: overview');
	});

	it('honours the spelling switch and the ignore list', async () => {
		const r = await buildTextAnalysisReport(request({ spellingMerge: false, ignoreWords: ['lawn', ' garden '] }), fonts);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('not merged');
		expect(text).toContain('Words ignored: lawn, garden');
		expect(text).not.toContain('spelling variants counted together');
	});

	it('reports a blank column instead of failing', async () => {
		const r = await buildTextAnalysisReport(request({ fileBytes: csvBytes({ Description: ['', '', ''] }) }), fonts);
		expect(r.descriptionsAnalyzed).toBe(0);
		const text = await pdfText(r.pdfBytes);
		expect(text).toContain('no text found');
	});
});