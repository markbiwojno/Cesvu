/**
* src/lib/report/auto/image-format.ts - recognise a PNG or JPEG by its first bytes.
* Kept apart from brand.ts so the page can check an uploaded logo without
* loading the PDF library.
*/

/** The format to embed with, or null when the bytes are neither a PNG nor a JPEG. */
export function sniffImageFormat(bytes: Uint8Array): 'png' | 'jpg' | null {
	if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
	if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
	return null;
}

/** Largest logo accepted, in bytes. */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
