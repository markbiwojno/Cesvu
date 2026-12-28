import type { StructuredText } from '../../types.js';
import { extractKeyFacts, type KeyFactsResult } from '../../report/key-facts.js';

/**
 * Key Facts for the open PDF, computed once per parsed document. Held in memory only and keyed by
 * the StructuredText object, so a replaced file drops its entry. Nothing here is written to storage.
 */
const cache = new WeakMap<StructuredText, KeyFactsResult>();

export function getKeyFacts(structured: StructuredText): KeyFactsResult {
	const hit = cache.get(structured);
	if (hit) return hit;
	const pages = (structured.pages ?? []).map((p) => ({ page: p.pageNumber, text: p.text }));
	const result = extractKeyFacts(pages);
	cache.set(structured, result);
	return result;
}
