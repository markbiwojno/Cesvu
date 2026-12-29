import type { StructuredText } from '../../types.js';
import { extractKeyFacts, type KeyFactsResult } from '../../report/key-facts.js';
import { IMAGE_TOKEN_RE } from '../../report/docx-images.js';

/**
 * Key Facts for the open PDF, computed once per parsed document. Held in memory only and keyed by
 * the StructuredText object, so a replaced file drops its entry. Nothing here is written to storage.
 */
const cache = new WeakMap<StructuredText, KeyFactsResult>();

let textCache: { text: string; result: KeyFactsResult } | null = null;

/** Offsets where each line starts. Line 1 starts at 0. */
function lineStarts(text: string): number[] {
	const starts = [0];
	for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
	return starts;
}

/**
 * Blank out the image placeholders a DOCX leaves in its text (`![alt]()`). The copy has exactly the
 * same length, so every offset still matches the text the highlighter draws. Image tokens hold no
 * facts, and skipping them keeps alt text from being read as a date or amount.
 */
export function maskImageTokens(text: string): string {
	return text.replace(IMAGE_TOKEN_RE, (m) => ' '.repeat(m.length));
}

/**
 * Key Facts for a plain-text or Markdown document. The whole file is one unit. Each fact is
 * labelled with its line, or with its character position when the file has no line breaks.
 * Only the last text is kept, so redrawing the strip costs nothing.
 */
export function getTextKeyFacts(text: string): KeyFactsResult {
	if (textCache !== null && textCache.text === text) return textCache.result;
	const base = extractKeyFacts([{ page: null, text }]);
	const starts = lineStarts(text);
	const label = (offset: number): string => {
		if (starts.length === 1) return 'Char ' + (offset + 1);
		// The last line that starts at or before the offset (binary search).
		let lo = 0;
		let hi = starts.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (starts[mid] <= offset) lo = mid;
			else hi = mid - 1;
		}
		return 'Line ' + (lo + 1);
	};
	const kinds = base.kinds.map((k) => ({ ...k, facts: k.facts.map((f) => ({ ...f, location: label(f.start) })) }));
	const result: KeyFactsResult = { ...base, kinds };
	textCache = { text, result };
	return result;
}

export function getKeyFacts(structured: StructuredText): KeyFactsResult {
	const hit = cache.get(structured);
	if (hit) return hit;
	const pages = (structured.pages ?? []).map((p) => ({ page: p.pageNumber, text: p.text }));
	const result = extractKeyFacts(pages);
	cache.set(structured, result);
	return result;
}
