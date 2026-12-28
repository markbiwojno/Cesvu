/**
 * Height of the Key Facts strip body, set by dragging its top grip. Remembered in localStorage so
 * it survives reloads. Storage calls live here, not in the component, so the strip itself stays
 * free of storage (its open state is session-only). Same rules as the Row Details pane: a minimum,
 * a maximum of 70% of the window, and a default that matches the old fixed height.
 */

export const KEY_FACTS_HEIGHT_KEY = 'cesvu_key_facts_height';
export const KEY_FACTS_MIN_H = 80;
export const KEY_FACTS_DEFAULT_H = 224;

/** Largest allowed height for the given window height. */
export function maxKeyFactsHeight(windowHeight: number): number {
	return Math.round(windowHeight * 0.7);
}

/** Clamp a height to the allowed range for the window. */
export function clampKeyFactsHeight(height: number, windowHeight: number): number {
	return Math.max(KEY_FACTS_MIN_H, Math.min(height, maxKeyFactsHeight(windowHeight)));
}

/** The window's inner height, or a fallback when there is no window (tests, SSR). */
export function viewportHeight(): number {
	return typeof window === 'undefined' ? 600 : window.innerHeight;
}

/** The saved height, or null when none is saved or the saved value is unusable. */
export function loadKeyFactsHeight(): number | null {
	try {
		const v = Number(localStorage.getItem(KEY_FACTS_HEIGHT_KEY));
		return Number.isFinite(v) && v >= KEY_FACTS_MIN_H ? v : null;
	} catch {
		return null;
	}
}

/** Save the height. Storage may be unavailable; the height then just isn't remembered. */
export function saveKeyFactsHeight(height: number): void {
	try {
		localStorage.setItem(KEY_FACTS_HEIGHT_KEY, String(Math.round(height)));
	} catch {
		/* storage unavailable */
	}
}

/** Forget the saved height so the default applies again. */
export function clearKeyFactsHeight(): void {
	try {
		localStorage.removeItem(KEY_FACTS_HEIGHT_KEY);
	} catch {
		/* ignore */
	}
}
