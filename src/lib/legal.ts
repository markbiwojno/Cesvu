/**
 * src/lib/legal.ts - the one place the landing-page legal wording lives.
 *
 * Shown by LegalNotice.svelte under the file dropzone, before a file is open. Keep the disclaimer
 * text exactly as supplied (only "PROVIDER" is named "CESVU CREATOR"); have it reviewed before
 * changing it.
 */

export const COPYRIGHT_NOTICE = '\u00A9 2026 Cesvu Creator. All rights reserved.';

export const DISCLAIMER_HEADING = 'Disclaimer of Warranties and Representations.';

export const DISCLAIMER_BODY =
	'THE SOFTWARE IS PROVIDED FREE OF CHARGE, "AS IS," AND "AS AVAILABLE," WITHOUT WARRANTY OR REPRESENTATION OF ANY KIND. ' +
	'TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, CESVU CREATOR DISCLAIMS ALL WARRANTIES AND REPRESENTATIONS, ' +
	'EXPRESS, IMPLIED, OR STATUTORY, INCLUDING ANY IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ' +
	'TITLE, AND NON-INFRINGEMENT.';

/** Shown at the bottom of the contract lens, next to the clause ratings and red-flag scripts. */
export const LEGAL_COUNSEL_HEADING = 'Not a substitute for legal counsel.';

export const LEGAL_COUNSEL_BODY = 'No warranties or representations are made as to suitability for any legal use.';
