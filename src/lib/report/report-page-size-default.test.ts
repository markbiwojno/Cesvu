import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

describe('Generate Report modal page-size default', () => {
	// The modal is a Svelte component with no test harness, so this checks the
	// source: A4 is the default for every report type, with no locale switch.
	const source = readFileSync(
		join(here, '../components/report/GenerateReportModal.svelte'),
		'utf8'
	).replace(/\r\n/g, '\n');

	it('defaults the shared page size to A4', () => {
		const decl = source.match(/let pageSize = \$state<'Letter' \| 'A4'>\(([\s\S]*?)\n\t\);/);
		expect(decl).not.toBeNull();
		const init = decl![1].replace(/\/\/.*$/gm, '').trim();
		expect(init).toBe("'A4'");
	});

	it('no longer picks Letter from the browser locale', () => {
		expect(source).not.toMatch(/en-\(us\|ca\)/i);
		expect(source).not.toMatch(/navigator\.language/);
	});

	it('still offers Letter as a selectable option', () => {
		expect(source).toContain('<option value="Letter">Letter</option>');
		expect(source).toContain('<option value="A4">A4</option>');
	});
});

describe('Generate Report modal PDF tag-position default', () => {
	const source = readFileSync(
		join(here, '../components/report/GenerateReportModal.svelte'),
		'utf8'
	).replace(/\r\n/g, '\n');

	it('defaults to the exact position', () => {
		expect(source).toMatch(/let pdfTagPlacement = \$state<PdfTagPlacementMode>\('exact'\);/);
	});

	it('lists Exact position first, so the first radio button is the default', () => {
		const exact = source.indexOf('name="pdf-tag-placement" value="exact"');
		const margin = source.indexOf('name="pdf-tag-placement" value="margin"');
		expect(exact).toBeGreaterThan(-1);
		expect(exact).toBeLessThan(margin);
	});

	it('offers both positions and passes the choice to the PDF overlay request', () => {
		expect(source).toContain('name="pdf-tag-placement" value="margin"');
		expect(source).toContain('name="pdf-tag-placement" value="exact"');
		expect(source).toContain('tagPlacement: pdfTagPlacement');
	});

	it('only shows the choice for PDFs in full-document mode', () => {
		expect(source).toContain("documentNotesMode === 'full' && workspace.file?.type === 'pdf'");
	});
});
