import { describe, expect, it } from 'vitest';
import { buildCsvIndex, readRowRange, LOAD_MORE_ROWS } from './csv-index.js';

const enc = (s: string) => {
	const u = new TextEncoder().encode(s);
	return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
};

describe('readRowRange (Load more rows)', () => {
	const N = 5300;
	const lines = ['id,name'];
	for (let i = 0; i < N; i++) lines.push(`${i},"n, ${i}"`);
	const buf = enc(lines.join('\n') + '\n');
	const cols = ['id', 'name'];

	it('is a 50,000-row batch', () => expect(LOAD_MORE_ROWS).toBe(50_000));

	it('returns exactly the requested rows, across checkpoint boundaries', async () => {
		const ix = (await buildCsvIndex(buf))!;
		const rows = await readRowRange(buf, ix, cols, 1001, 3500);
		expect(rows.length).toBe(2500);
		expect(rows[0].id).toBe(1000);
		expect(rows[0].__rowIdx__).toBe(1000);
		expect(rows[2499].id).toBe(3499);
		expect(rows[2499].name).toBe('n, 3499');
	});

	it('clamps to the end of the file and returns [] past it', async () => {
		const ix = (await buildCsvIndex(buf))!;
		const tail = await readRowRange(buf, ix, cols, N - 9, N + 1000);
		expect(tail.length).toBe(10);
		expect(tail[9].id).toBe(N - 1);
		expect(await readRowRange(buf, ix, cols, N + 1, N + 50)).toEqual([]);
	});
});