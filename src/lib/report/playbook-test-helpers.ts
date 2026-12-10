/** Shared by the Playbook Search tests: build pages, run one phrase, and a small sample contract. */

import { searchPlaybook, parsePhraseList, type Fuzziness, type PageInput } from './playbook-search.js';

export const doc = (...pages: string[]): PageInput[] => pages.map((text, i) => ({ page: i + 1, text }));

/** Run one line as an "Alert if Not Present" phrase. */
export const find = (pages: PageInput[], phrase: string, level: Fuzziness = 'balanced') =>
	searchPlaybook(pages, parsePhraseList(phrase), [], level).notPresent[0];

/** Run one line as an "Alert if Present" phrase. */
export const flag = (pages: PageInput[], phrase: string, level: Fuzziness = 'balanced') =>
	searchPlaybook(pages, [], parsePhraseList(phrase), level).present[0];

export const CONTRACT = doc(
	'This Agreement is governed by the governing law of the State of Delaware.',
	'Neither party is liable for Force Majeure events. Each party shall indemnify the other. The Agreement automatically renews each year.'
);
