import { describe, it, expect } from 'vitest';
import { columnToText, COLUMN_COPY_MAX_ROWS } from './column-copy.js';

const pos = (_r: Record<string, unknown>, i: number) => i;

describe('columnToText', () => {
	it('copies values only, one per line, in row order', () => {
		const r = columnToText([{ a: 'x', b: 1 }, { a: 'y', b: 2 }, { a: 'z', b: 3 }], 'a', pos);
		expect(r).toEqual({ text: 'x\ny\nz', count: 3 });
	});
	it('keeps blank and missing cells as blank lines', () => {
		const r = columnToText([{ a: 'x' }, { a: null }, {}, { a: 'w' }], 'a', pos);
		expect(r.text).toBe('x\n\n\nw');
		expect(r.count).toBe(4);
	});
	it('flattens line breaks and tabs inside a value', () => {
		const r = columnToText([{ a: 'one\ntwo' }, { a: 'p\tq' }], 'a', pos);
		expect(r.text).toBe('one two\np q');
	});
	it('uses full date-times by original row when given', () => {
		const rows = [{ d: '1/2/2024', __rowIdx__: 5 }, { d: '3/4/2024', __rowIdx__: 2 }];
		const full: Record<string, string>[] = [];
		full[5] = { d: '2024-01-02 10:30:00' };
		const r = columnToText(rows, 'd', (row) => row.__rowIdx__ as number, full);
		expect(r.text).toBe('2024-01-02 10:30:00\n3/4/2024');
	});
	it('handles an empty table', () => {
		expect(columnToText([], 'a', pos)).toEqual({ text: '', count: 0 });
	});
	it('has a 250K row ceiling', () => {
		expect(COLUMN_COPY_MAX_ROWS).toBe(250_000);
	});
});
