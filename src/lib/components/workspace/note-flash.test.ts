import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFlasher, FLASH_MS } from './note-flash';

describe('createFlasher', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('sets the key, then clears it after 500 ms', () => {
		const seen: (string | null)[] = [];
		const f = createFlasher((k) => seen.push(k));
		f.trigger('a');
		expect(seen).toEqual(['a']);
		vi.advanceTimersByTime(FLASH_MS - 1);
		expect(seen).toEqual(['a']);
		vi.advanceTimersByTime(1);
		expect(seen).toEqual(['a', null]);
	});

	it('restarts the timer when re-triggered', () => {
		let cur: string | null = null;
		const f = createFlasher((k) => (cur = k));
		f.trigger('a');
		vi.advanceTimersByTime(400);
		f.trigger('b');
		vi.advanceTimersByTime(400);
		expect(cur).toBe('b');
		vi.advanceTimersByTime(100);
		expect(cur).toBeNull();
	});

	it('cancel clears immediately and stops the timer', () => {
		let cur: string | null = null;
		const f = createFlasher((k) => (cur = k));
		f.trigger('a');
		f.cancel();
		expect(cur).toBeNull();
		expect(vi.getTimerCount()).toBe(0);
	});
});