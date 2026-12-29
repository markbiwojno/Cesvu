/**
 * src/lib/legal.ts - the one place the landing-page legal wording lives.
 *
 * Shown by LegalNotice.svelte under the file dropzone, before a file is open. Keep the disclaimer
 * text exactly as supplied (only "PROVIDER" is named "CESVU CREATOR"); have it reviewed before
 * changing it. The photosensitivity warning is a separate notice, not part of the disclaimer.
 */

export const COPYRIGHT_NOTICE = '\u00A9 2026 Cesvu Creator. All rights reserved.';

export const DISCLAIMER_HEADING = 'Disclaimer of Warranties and Representations.';

export const DISCLAIMER_BODY =
	'THE SOFTWARE IS PROVIDED FREE OF CHARGE, "AS IS," AND "AS AVAILABLE," WITHOUT WARRANTY OR REPRESENTATION OF ANY KIND. ' +
	'TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, CESVU CREATOR DISCLAIMS ALL WARRANTIES AND REPRESENTATIONS, ' +
	'EXPRESS, IMPLIED, OR STATUTORY, INCLUDING ANY IMPLIED WARRANTIES OF MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE.';

/** Shown above the copyright line. Cesvu flashes highlights, so people with PSE are advised not to use it. */
export const PHOTOSENSITIVITY_HEADING = 'Photosensitive epilepsy warning.';
export const PHOTOSENSITIVITY_BODY =
	'Cesvu can flash light and visual patterns, such as highlights and other animated effects. ' +
	'People with photosensitive epilepsy (PSE) should not use Cesvu.';

/** One-line notice under the disclaimer; the button opens the third-party notices popup. */
export const THIRD_PARTY_LINE = 'Cesvu includes third-party software licensed by others.';
export const THIRD_PARTY_LINK = 'Third-Party Legal Notices';
export const THIRD_PARTY_TITLE = 'Third-Party Legal Notices';
export const THIRD_PARTY_URL = '/THIRD_PARTY_LICENSES.txt';

export const THIRD_PARTY_INTRO =
	'Cesvu is proprietary software owned by Cesvu Creator. It incorporates third-party open-source software and models, ' +
	'each owned by its respective authors and licensed under its own terms, which are reproduced below. Those licenses ' +
	'apply only to the components they cover. They grant no rights in Cesvu\u2019s own software, name, or logo, and ' +
	'Cesvu Creator claims no ownership of the third-party components.';

export const THIRD_PARTY_NOTES =
	'Where a component is offered under more than one license, Cesvu uses it under the permissive option stated in the list. ' +
	'Language models are separate works from the software that runs them and carry their own licenses, listed in Section 1. ' +
	'The appearance of a name here does not imply endorsement. This list is generated from package metadata at build time ' +
	'and may be incomplete or out of date. It is provided for notice and attribution, not as legal advice.';

export const THIRD_PARTY_WARRANTY =
	'THIRD-PARTY COMPONENTS ARE PROVIDED BY THEIR LICENSORS \"AS IS,\" WITHOUT WARRANTY OF ANY KIND, AS SET OUT IN THEIR LICENSES. ' +
	'CESVU CREATOR MAKES NO WARRANTY OR REPRESENTATION REGARDING THEM.';

/** Shown at the bottom of the contract lens, next to the clause ratings and red-flag scripts. */
export const LEGAL_COUNSEL_HEADING = 'Not a substitute for legal counsel.';

export const LEGAL_COUNSEL_BODY = 'No warranties or representations are made as to suitability for any legal use.';
