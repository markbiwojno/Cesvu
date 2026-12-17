import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { buildCsvIndex, readRowBlock } from './csv-index.js';
import { filterCsvFile } from './csv-file-filter.js';
import { compileFilter, requiredRawNeedle } from '../pipeline/filter-fast.js';
import type { Filter } from '../pipeline/filter.js';

const enc = (s: string) => {
	const u = new TextEncoder().encode(s);
	return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
};

/** Rows with commas, quotes and line breaks inside quoted fields, plus the odd blank line. */
function makeCsv(n: number, opts: { bom?: boolean; crlf?: boolean; trailingNewline?: boolean } = {}) {
	const nl = opts.crlf ? '\r\n' : '\n';
	const lines = ['id,name,note,amount'];
	for (let i = 0; i < n; i++) {
		const note = i % 7 === 0 ? `"multi${nl.replace('\r', '')}line, ""q"" ${i}"` : `plain ${i}`;
		lines.push(`${i},name ${i},${note},${i * 2}`);
		if (i % 50 === 25) lines.push('');
	}
	return (opts.bom ? '\uFEFF' : '') + lines.join(nl) + (opts.trailingNewline === false ? '' : nl);
}

function reference(text: string) {
	const res = Papa.parse<Record<string, unknown>>(text.replace(/^\uFEFF/, ''), {
		header: true,
		skipEmptyLines: true,
		dynamicTyping: true
	});
	return { columns: res.meta.fields ?? [], rows: res.data };
}

const strip = (r: Record<string, unknown>) => {
	const { __rowIdx__, ...rest } = r;
	void __rowIdx__;
	return rest;
};

describe('csv index', () => {
	for (const variant of [
		{ name: 'LF', opts: {} },
		{ name: 'CRLF + BOM', opts: { crlf: true, bom: true } },
		{ name: 'no trailing newline', opts: { trailingNewline: false } }
	]) {
		it(`counts rows and reads blocks exactly like a full parse (${variant.name})`, async () => {
			const text = makeCsv(3500, variant.opts);
			const buf = enc(text);
			const ref = reference(text);
			const index = await buildCsvIndex(buf, { step: 100 });
			expect(index).not.toBeNull();
			expect(index!.totalRows).toBe(ref.rows.length);
			expect(index!.delimiter).toBe(',');
			for (const target of [1, 2, 50, 99, 100, 101, 1000, 1750, 3499, 3500, 9999]) {
				const blk = await readRowBlock(buf, index!, ref.columns, target, 100);
				const t = Math.min(ref.rows.length, target);
				expect(blk.targetRow).toBe(t);
				expect(blk.firstRow).toBe(Math.max(1, t - 100));
				expect(blk.lastRow).toBe(Math.min(ref.rows.length, t + 100));
				expect(blk.rows.length).toBe(blk.lastRow - blk.firstRow + 1);
				blk.rows.forEach((r, i) => {
					expect(r.__rowIdx__).toBe(blk.firstRow - 1 + i);
					expect(strip(r)).toEqual(ref.rows[blk.firstRow - 1 + i]);
				});
			}
		});
	}

	it('handles a header-only file', async () => {
		const buf = enc('a,b\n');
		const index = await buildCsvIndex(buf);
		expect(index!.totalRows).toBe(0);
		const blk = await readRowBlock(buf, index!, ['a', 'b'], 5);
		expect(blk.rows).toEqual([]);
	});

	it('detects a tab delimiter', async () => {
		const buf = enc('a\tb\n1\tx\n2\ty\n');
		const index = await buildCsvIndex(buf);
		expect(index!.delimiter).toBe('\t');
		const blk = await readRowBlock(buf, index!, ['a', 'b'], 2);
		expect(strip(blk.rows[1])).toEqual({ a: 2, b: 'y' });
	});

	it('can be cancelled', async () => {
		const ctl = new AbortController();
		ctl.abort();
		expect(await buildCsvIndex(enc(makeCsv(500)), { signal: ctl.signal })).toBeNull();
	});
});

describe('filterCsvFile', () => {
	it('finds the same rows as filtering a full parse, with real row numbers', async () => {
		const text = makeCsv(6000);
		const buf = enc(text);
		const ref = reference(text);
		const index = await buildCsvIndex(buf, { step: 100 });
		const pred = (r: Record<string, unknown>) => String(r.note).includes('line, "q"') || r.id === 5999;
		const res = await filterCsvFile(buf, index!, ref.columns, pred, { pieceBytes: 4000 });
		const want = ref.rows.map((r, i) => ({ r, i })).filter((x) => pred(x.r));
		expect(res!.scanned).toBe(ref.rows.length);
		expect(res!.totalMatches).toBe(want.length);
		expect(res!.rows.map((r) => r.__rowIdx__)).toEqual(want.map((x) => x.i));
		expect(res!.rows.map(strip)).toEqual(want.map((x) => x.r));
		expect(res!.truncated).toBe(false);
	});

	it('caps listed rows but counts every match', async () => {
		const buf = enc(makeCsv(2000));
		const index = await buildCsvIndex(buf, { step: 100 });
		const res = await filterCsvFile(buf, index!, ['id', 'name', 'note', 'amount'], () => true, { maxResults: 50, pieceBytes: 3000 });
		expect(res!.rows.length).toBe(50);
		expect(res!.totalMatches).toBe(2000);
		expect(res!.truncated).toBe(true);
	});

	it('returns null when cancelled', async () => {
		const buf = enc(makeCsv(2000));
		const index = await buildCsvIndex(buf, { step: 100 });
		const ctl = new AbortController();
		ctl.abort();
		expect(await filterCsvFile(buf, index!, ['id'], () => true, { signal: ctl.signal })).toBeNull();
	});
});

describe('filterCsvFile block skipping', () => {
	const any = (value: string): Filter => ({ column: '_any_', op: 'contains', value });

	it('gives identical results with and without skipping, and parses far fewer blocks', async () => {
		const text = makeCsv(6000).replace('plain 4243', 'Zebra crossing');
		const buf = enc(text);
		const ref = reference(text);
		const index = await buildCsvIndex(buf, { step: 100 });
		for (const q of ['ZEBRA', 'MULTI', 'line, "q" 4200'.replace(/"/g, ''), 'plain 59', 'nomatchanywhere']) {
			const f = any(q);
			const pred = compileFilter(f, { columns: ref.columns });
			const needle = requiredRawNeedle(f, ',');
			const slow = await filterCsvFile(buf, index!, ref.columns, pred, { pieceBytes: 3000 });
			let calls = 0;
			const counting = (r: Record<string, unknown>) => (calls++, pred(r));
			const fast = await filterCsvFile(buf, index!, ref.columns, counting, { pieceBytes: 3000, requiredText: needle });
			expect(fast!.totalMatches).toBe(slow!.totalMatches);
			expect(fast!.rows.map((r) => r.__rowIdx__)).toEqual(slow!.rows.map((r) => r.__rowIdx__));
			expect(fast!.scanned).toBe(slow!.scanned);
			if (q === 'ZEBRA' || q === 'nomatchanywhere') expect(calls).toBeLessThan(ref.rows.length / 5);
		}
	});

	it('only offers a raw needle when it is safe', () => {
		expect(requiredRawNeedle(any('Smith'), ',')).toBe('smith');
		expect(requiredRawNeedle({ and: [{ column: 'a', op: 'eq', value: 'x' }, any('Smith')] }, ',')).toBe('smith');
		expect(requiredRawNeedle(any('12'), ',')).toBeNull();
		expect(requiredRawNeedle(any('1e5'), ',')).toBeNull();
		expect(requiredRawNeedle(any('2024-01-02'), ',')).toBeNull();
		expect(requiredRawNeedle(any('a,b'), ',')).toBeNull();
		expect(requiredRawNeedle(any('say "hi"'), ',')).toBeNull();
		expect(requiredRawNeedle(any('caf\u00e9'), ',')).toBeNull();
		expect(requiredRawNeedle(any(' padded '), ',')).toBeNull();
		expect(requiredRawNeedle({ or: [any('Smith'), any('Jones')] }, ',')).toBeNull();
		expect(requiredRawNeedle({ not: any('Smith') }, ',')).toBeNull();
		expect(requiredRawNeedle({ column: 'name', op: 'contains', value: 'Smith' }, ',')).toBeNull();
		expect(requiredRawNeedle({ column: '_any_', op: 'startsWith', value: 'Smith' }, ',')).toBeNull();
	});
});
