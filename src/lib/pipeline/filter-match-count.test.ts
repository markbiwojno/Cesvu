import { describe, it, expect } from 'vitest';
import { liveMatchCountUpdate } from './filter-match-count.js';

describe('liveMatchCountUpdate', () => {
	it('writes the finished scan total over the stored zero', () => {
		const f = { pattern: 'x', matchCount: 0, filterTree: { column: 'A' } };
		expect(liveMatchCountUpdate(f, 4321, false)).toEqual({ ...f, matchCount: 4321 });
	});

	it('does nothing while the scan is still running', () => {
		expect(liveMatchCountUpdate({ matchCount: 0 }, 50, true)).toBeNull();
	});

	it('does nothing when the stored count already matches', () => {
		expect(liveMatchCountUpdate({ matchCount: 7 }, 7, false)).toBeNull();
	});

	it('keeps a real zero result', () => {
		expect(liveMatchCountUpdate({ matchCount: 5 }, 0, false)).toEqual({ matchCount: 0 });
	});
});
