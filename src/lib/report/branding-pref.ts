/**
 * src/lib/report/branding-pref.ts - the remembered "add the Cesvu credit to report footers" choice.
 *
 * On unless the user switched it off. Stored as the word "off" under one localStorage key; anything
 * else (nothing stored, an old value, storage blocked) means on, so a failure never hides the credit
 * by accident or throws. Pure apart from the storage object passed in, so it is easy to test.
 */

export const BRANDING_PREF_KEY = 'cesvu_report_branding';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null; // some privacy modes throw on access
	}
}

/** The saved choice: false only when the user switched it off. */
export function loadReportBranding(storage: StorageLike | null = defaultStorage()): boolean {
	try {
		return storage?.getItem(BRANDING_PREF_KEY) !== 'off';
	} catch {
		return true;
	}
}

/** Remember the choice. Never throws: if storage is unavailable the choice lasts for this session only. */
export function saveReportBranding(on: boolean, storage: StorageLike | null = defaultStorage()): void {
	try {
		storage?.setItem(BRANDING_PREF_KEY, on ? 'on' : 'off');
	} catch {
		/* storage full or blocked: keep the in-memory choice */
	}
}
export const HEADER_PREF_KEY = 'cesvu_report_header';

/** The saved header choice: false only when the user switched it off. */
export function loadReportHeader(storage: StorageLike | null = defaultStorage()): boolean {
	try {
		return storage?.getItem(HEADER_PREF_KEY) !== 'off';
	} catch {
		return true;
	}
}

/** Remember the header choice. Never throws. */
export function saveReportHeader(on: boolean, storage: StorageLike | null = defaultStorage()): void {
	try {
		storage?.setItem(HEADER_PREF_KEY, on ? 'on' : 'off');
	} catch {
		/* storage full or blocked: keep the in-memory choice */
	}
}