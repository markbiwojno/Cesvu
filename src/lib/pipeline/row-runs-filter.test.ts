import { describe, expect, it } from 'vitest';
import { evaluate, describeFilter, rowRunsActiveFilter } from './filter.js';
import type { Filter } from './filter.js';
import { compileFilter, requiredRowRuns } from './filter-fast.js';
import { rangeRowUnion } from '../stores/note-range.js';
import { filterCsvFile } from '../parsers/csv-file-filter.js';
import { buildCsvIndex } from '../parsers/csv-index.js';

describe('row-set filter', () => {
	const f = rowRunsActiveFilter([[2, 3], [10, 10]]);

	it('keeps exactly the rows whose original index is in the runs', () => {
		const tree = f.filterTree;
		const hit = (i: number) => evaluate(tree, { __rowIdx__: i, A: 'x' });
		expect([0, 1, 2, 3, 4, 9, 10, 11].filter(hit)).toEqual([2, 3, 10]);
		const fast = compileFilter(tree);
		expect([0, 2, 3, 10, 11].filter((i) => fast({ __rowIdx__: i }))).toEqual([2, 3, 10]);
		expect(f.matchCount).toBe(3);
		expect(describeFilter(tree)).toContain('3 rows');
	});

	it('combines with other filters and exposes the required runs', () => {
		const both: Filter = { and: [f.filterTree, { column: 'A', op: 'eq', value: 'x' }] };
		expect(evaluate(both, { __rowIdx__: 2, A: 'x' })).toBe(true);
		expect(evaluate(both, { __rowIdx__: 2, A: 'y' })).toBe(false);
		expect(requiredRowRuns(both)).toEqual([[2, 3], [10, 10]]);
		expect(requiredRowRuns({ or: [f.filterTree] })).toBeNull();
	});

	it('rangeRowUnion merges rows touched by any column', () => {
		const u = rangeRowUnion({
			kind: 'range',
			sheet: '',
			cols: [
				{ column: 'A', runs: [[5, 6], [20, 20]] },
				{ column: 'B', runs: [[7, 8], [1, 1]] }
			]
		});
		expect(u).toEqual([[1, 1], [5, 8], [20, 20]]);
	});

	it('big-file filter parses only the pieces that hold the rows', async () => {
		const lines = ['A,B'];
		for (let i = 0; i < 5000; i++) lines.push(`r${i},v${i}`);
		const buf = new TextEncoder().encode(lines.join('\n')).buffer as ArrayBuffer;
		const ix = await buildCsvIndex(buf);
		expect(ix).not.toBeNull();
		const runs: [number, number][] = [[1500, 1502], [4000, 4000]];
		const tree = rowRunsActiveFilter(runs).filterTree;
		const res = await filterCsvFile(buf, ix!, ['A', 'B'], compileFilter(tree), {
			pieceBytes: 1,
			rowRuns: requiredRowRuns(tree)
		});
		expect(res!.rows.map((r) => r.__rowIdx__)).toEqual([1500, 1501, 1502, 4000]);
	});
});
