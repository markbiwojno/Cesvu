/**
 * src/lib/export/source-match.ts — decide whether a file a recipient picked is
 * the source the sender used for a shared `.cesvu` export.
 *
 * Pure and browser-safe (Web Crypto only). Used by the "Add source file" card
 * for spreadsheets (csv | excel) so notes anchored on {sheet, column, rowIndex}
 * can be re-linked to the recipient's own copy of the file.
 */

import type { SourceType } from '$lib/schema.js';

/** What the manifest records about the original source file. */
export interface SourceFingerprint {
	sha256: string | null;
	size: number | null;
	name: string | null;
}

export type SourceMatchResult =
	/** SHA-256 equals the manifest's. Same bytes as the sender's file. */
	| 'match'
	/** Manifest has a hash and it differs. Warn, allow override. */
	| 'mismatch'
	/** Manifest has no hash (older export). Cannot verify, allow continuing. */
	| 'unverifiable'
	/** The file is not the kind of file this document came from. */
	| 'wrong-type';

const CSV_EXT = ['csv', 'tsv', 'txt'];
const EXCEL_EXT = ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods'];

/** Source types the attach flow supports for now. */
export function canAttachSource(sourceType: SourceType): boolean {
	return sourceType === 'csv' || sourceType === 'excel';
}

function extOf(name: string): string {
	const i = name.lastIndexOf('.');
	return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

/** True when the file name's extension fits the document's source type. */
export function fileFitsSourceType(fileName: string, sourceType: SourceType): boolean {
	const ext = extOf(fileName);
	if (sourceType === 'csv') return CSV_EXT.includes(ext);
	if (sourceType === 'excel') return EXCEL_EXT.includes(ext);
	return false;
}

/** Lower-case hex SHA-256 of `bytes`. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compare a picked file's hash and name with the manifest fingerprint. */
export function matchSource(
	expected: SourceFingerprint | null,
	picked: { sha256: string; name: string },
	sourceType: SourceType
): SourceMatchResult {
	if (!fileFitsSourceType(picked.name, sourceType)) return 'wrong-type';
	if (!expected || !expected.sha256) return 'unverifiable';
	return expected.sha256.toLowerCase() === picked.sha256.toLowerCase() ? 'match' : 'mismatch';
}
