import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	KEY_FACTS_DEFAULT_H,
	KEY_FACTS_HEIGHT_KEY,
	KEY_FACTS_MIN_H,
	clampKeyFactsHeight,
	clearKeyFactsHeight,
	loadKeyFactsHeight,
	maxKeyFactsHeight,
	saveKeyFactsHeight
} from './key-facts-height.js';

function memoryStorage() {
	const data = new Map<string, string>();
	return {
		getItem: (k: string) => (data.has(k) ? (data.get(k) as string) : null),
		setItem: (k: string, v: string) => void data.set(k, String(v)),
		removeItem: (k: string) => void data.delete(k)
	};
}

describe('key facts height', () => {
	beforeEach(() => {
		vi.stubGlobal('localStorage', memoryStorage());
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('caps the height at 70% of the window and floors it at the minimum', () => {
		expect(maxKeyFactsHeight(1000)).toBe(700);
		expect(clampKeyFactsHeight(10, 1000)).toBe(KEY_FACTS_MIN_H);
		expect(clampKeyFactsHeight(5000, 1000)).toBe(700);
	});

	it('keeps an in-range height unchanged', () => {
		expect(clampKeyFactsHeight(300, 1000)).toBe(300);
	});

	it('defaults to the old fixed height of 224px', () => {
		expect(KEY_FACTS_DEFAULT_H).toBe(224);
	});

	it('saves and reloads a rounded height under its own key', () => {
		saveKeyFactsHeight(312.6);
		expect(localStorage.getItem(KEY_FACTS_HEIGHT_KEY)).toBe('313');
		expect(loadKeyFactsHeight()).toBe(313);
	});

	it('ignores a saved value below the minimum or not a number', () => {
		localStorage.setItem(KEY_FACTS_HEIGHT_KEY, '20');
		expect(loadKeyFactsHeight()).toBeNull();
		localStorage.setItem(KEY_FACTS_HEIGHT_KEY, 'tall');
		expect(loadKeyFactsHeight()).toBeNull();
	});

	it('clears the saved height so the default applies again', () => {
		saveKeyFactsHeight(300);
		clearKeyFactsHeight();
		expect(loadKeyFactsHeight()).toBeNull();
	});

	it('returns null and does not throw when storage is unavailable', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			},
			removeItem: () => {
				throw new Error('blocked');
			}
		});
		expect(loadKeyFactsHeight()).toBeNull();
		expect(() => saveKeyFactsHeight(300)).not.toThrow();
		expect(() => clearKeyFactsHeight()).not.toThrow();
	});
});
