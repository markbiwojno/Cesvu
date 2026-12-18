import { describe, it, expect } from 'vitest';
import { selectFilteredRowsFromFile } from './filtered-rows.js';
import { getCsvIndex, peekCsvIndex } from '../parsers/csv-index-cache.js';
import type { Filter } from '../pipeline/filter.js';

const cols = ['id', 'vendor', 'amount'];

function makeCsv(rows: number): ArrayBuffer {
	const lines = ['id,vendor,amount'];
	for (let i = 0; i < rows; i++) lines.push(`${i},${i % 5 === 0 ? 'Acme' : 'Other'},${i * 10}`);
	const bytes = new TextEncoder().encode(lines.join('\n') + '\n');
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('selectFilteredRowsFromFile', () => {
	const tree: Filter = { column: 'vendor', op: 'contains', value: 'acme' };

	it('finds every match in the file, as strings, in file order', async () => {
		const buf = makeCsv(5000);
		const ix = (await getCsvIndex(buf))!;
		expect(peekCsvIndex(buf)).toBe(ix);
		const r = (await selectFilteredRowsFromFile(buf, ix, cols, tree))!;
		expect(r.total).toBe(5000);
		expect(r.matched).toBe(1000);
		expect(r.truncated).toBe(false);
		expect(r.rows).toHaveLength(1000);
		expect(r.rows[0]).toEqual({ id: '0', vendor: 'Acme', amount: '0' });
		expect(r.rows[999]).toEqual({ id: '4995', vendor: 'Acme', amount: '49950' });
	});

	it('numeric filters match by value like the view does', async () => {
		const buf = makeCsv(300);
		const ix = (await getCsvIndex(buf))!;
		const r = (await selectFilteredRowsFromFile(buf, ix, cols, { column: 'id', op: 'eq', value: '7' }))!;
		expect(r.rows.map((x) => x.id)).toEqual(['7']);
	});

	it('keeps only maxRows but still counts every match', async () => {
		const buf = makeCsv(1000);
		const ix = (await getCsvIndex(buf))!;
		const r = (await selectFilteredRowsFromFile(buf, ix, cols, tree, { maxRows: 50 }))!;
		expect(r.matched).toBe(200);
		expect(r.rows).toHaveLength(50);
		expect(r.truncated).toBe(true);
	});

	it('resolves null when already aborted', async () => {
		const buf = makeCsv(100);
		const ix = (await getCsvIndex(buf))!;
		const ctl = new AbortController();
		ctl.abort();
		expect(await selectFilteredRowsFromFile(buf, ix, cols, tree, { signal: ctl.signal })).toBeNull();
	});
});
