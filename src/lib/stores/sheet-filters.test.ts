/**
 * Per-sheet filter state: each sheet keeps its own filter, a sheet switch does
 * not wipe the others, the filters survive a .cesvu export/import round trip,
 * and closing the file removes every filter from memory.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { workspace } from './workspace.svelte.js';
import { createDocument, exportAsCesvu, importFromCesvuWithFilters } from './contract-store.svelte.js';
import type { Filter, FilterLeaf } from '$lib/pipeline/filter.js';
import { leafToCondition } from '$lib/pipeline/filter-condition-seed.js';
import type { ParsedFile } from '$lib/types.js';
import type { Workbook } from '$lib/data/workbook.js';

const treeA: Filter = { column: 'Region', op: 'eq', value: 'North' };
const treeB: Filter = { column: 'Status', op: 'contains', value: 'open' };

function sheet(name: string) {
	return { name, headers: ['Region', 'Status'], rows: [], rowCount: 0 };
}

function book(names: string[], active: string): Workbook {
	return { fileName: 'book.xlsx', sheets: names.map(sheet), activeSheet: active };
}

function parsedFor(wb: Workbook): ParsedFile {
	return { type: 'excel', name: wb.fileName, size: 0, rawContent: new ArrayBuffer(0), workbook: wb } as ParsedFile;
}

function blobToFile(blob: Blob, name: string): File {
	return new File([blob], name, { type: blob.type });
}

describe('per-sheet filters', () => {
	beforeEach(() => {
		workspace.closeDocument();
	});

	it('keeps each sheet filter separate when switching sheets', () => {
		workspace.setFile(parsedFor(book(['Q1', 'Q2'], 'Q1')));
		workspace.setActiveFilter({ pattern: 'a', matchCount: 3, filterTree: treeA });

		workspace.setActiveSheet('Q2');
		expect(workspace.activeFilter).toBeNull();
		workspace.setActiveFilter({ pattern: 'b', matchCount: 5, filterTree: treeB });

		workspace.setActiveSheet('Q1');
		expect(workspace.activeFilter?.filterTree).toEqual(treeA);
		workspace.setActiveSheet('Q2');
		expect(workspace.activeFilter?.filterTree).toEqual(treeB);
	});

	it('clearing one sheet filter leaves the others alone', () => {
		workspace.setFile(parsedFor(book(['Q1', 'Q2'], 'Q1')));
		workspace.setActiveFilter({ pattern: 'a', matchCount: 3, filterTree: treeA });
		workspace.setActiveSheet('Q2');
		workspace.setActiveFilter({ pattern: 'b', matchCount: 5, filterTree: treeB });

		workspace.clearActiveFilter();
		expect(workspace.activeFilter).toBeNull();
		workspace.setActiveSheet('Q1');
		expect(workspace.activeFilter?.filterTree).toEqual(treeA);
	});

	it('closeDocument() wipes every sheet filter and any staged import', () => {
		workspace.setFile(parsedFor(book(['Q1', 'Q2'], 'Q1')));
		workspace.setActiveFilter({ pattern: 'a', matchCount: 3, filterTree: treeA });
		workspace.setActiveSheet('Q2');
		workspace.setActiveFilter({ pattern: 'b', matchCount: 5, filterTree: treeB });
		workspace.stageImportedFilters([{ sheet: 'Q1', matchCount: 1, filterTree: treeA }]);

		workspace.closeDocument();

		expect(workspace.getSheetFiltersForExport()).toEqual([]);
		workspace.setFile(parsedFor(book(['Q1', 'Q2'], 'Q1')));
		expect(workspace.activeFilter).toBeNull();
		workspace.setActiveSheet('Q2');
		expect(workspace.activeFilter).toBeNull();
	});

	it('exports every sheet that has a filter, and round-trips through .cesvu', async () => {
		workspace.setFile(parsedFor(book(['Q1', 'Q2'], 'Q1')));
		workspace.setActiveFilter({ pattern: 'a', matchCount: 3, filterTree: treeA });
		workspace.setActiveSheet('Q2');
		workspace.setActiveFilter({ pattern: 'b', matchCount: 5, filterTree: treeB });

		const saved = workspace.getSheetFiltersForExport();
		expect(saved.map((s) => s.sheet).sort()).toEqual(['Q1', 'Q2']);
		expect(saved.find((s) => s.sheet === 'Q2')?.matchCount).toBe(5);

		const doc = await createDocument({ name: 'f.txt', sourceType: 'txt', text: 'hi', rawContent: null });
		const { blob } = await exportAsCesvu(doc.id, { filters: saved });
		const { filters } = await importFromCesvuWithFilters(blobToFile(blob, 'f_cesvu.zip'));

		expect(filters).not.toBeNull();
		expect(filters?.find((s) => s.sheet === 'Q1')?.filterTree).toEqual(treeA);
		expect(filters?.find((s) => s.sheet === 'Q2')?.matchCount).toBe(5);
	});

	it('restores the bar state after import: active sheet seeds its row from the saved tree', async () => {
		workspace.setFile(parsedFor(book(['Q1', 'Q2'], 'Q1')));
		workspace.setActiveFilter({ pattern: 'a', matchCount: 3, filterTree: treeA });
		workspace.setActiveSheet('Q2');
		workspace.setActiveFilter({ pattern: 'b', matchCount: 5, filterTree: treeB });
		const doc = await createDocument({ name: 'u.txt', sourceType: 'txt', text: 'hi', rawContent: null });
		const { blob } = await exportAsCesvu(doc.id, { filters: workspace.getSheetFiltersForExport() });

		workspace.closeDocument();
		const { filters } = await importFromCesvuWithFilters(blobToFile(blob, 'u_cesvu.zip'));
		workspace.stageImportedFilters(filters);
		workspace.setFile(parsedFor(book(['Q1', 'Q2'], 'Q1')));

		// FilterBar seeds its rows from workspace.activeFilter.filterTree on the active sheet.
		expect(workspace.activeFilter?.filterTree).toEqual(treeA);
		const row = leafToCondition(treeA as FilterLeaf, false, () => 'text', () => 1);
		expect(row).toMatchObject({ column: 'Region', op: 'eq', value: 'North' });

		workspace.setActiveSheet('Q2');
		expect(workspace.activeFilter?.matchCount).toBe(5);
		const second = leafToCondition(treeB as FilterLeaf, false, () => 'text', () => 2);
		expect(second).toMatchObject({ column: 'Status', value: 'open' });
	});

	it('holds an imported CSV filter until the stream completes', () => {
		workspace.stageImportedFilters([{ sheet: '', matchCount: 2, filterTree: treeA }]);
		workspace.setFile({ type: 'csv', name: 'a.csv', size: 0, rawContent: new ArrayBuffer(0), parsedData: { rows: [], columns: [] } } as unknown as ParsedFile);
		workspace.setStreamingState(false, 1, []);

		expect(workspace.activeFilter).toBeNull();

		workspace.setStreamingState(true, 4, []);
		expect(workspace.activeFilter?.filterTree).toEqual(treeA);
	});

	it('applies an imported Excel filter straight away', () => {
		workspace.stageImportedFilters([{ sheet: 'Q1', matchCount: 3, filterTree: treeA }]);
		workspace.setFile(parsedFor(book(['Q1', 'Q2'], 'Q1')));

		expect(workspace.activeFilter?.filterTree).toEqual(treeA);
	});

	it('leaves the manifest without a filters section when none are exported', async () => {
		const doc = await createDocument({ name: 'n.txt', sourceType: 'txt', text: 'hi', rawContent: null });
		const { blob } = await exportAsCesvu(doc.id);
		const { filters } = await importFromCesvuWithFilters(blobToFile(blob, 'n_cesvu.zip'));
		expect(filters).toBeNull();
	});

});
