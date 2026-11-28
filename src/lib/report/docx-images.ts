/**
 * src/lib/report/docx-images.ts — pulls the embedded images out of a DOCX, in
 * document order, for the full-document Document Notes Report.
 *
 * Why this exists: parsers/docx.ts deliberately sanitises images away (they'd
 * otherwise be inline base64 in the display HTML and the AI markdown), which
 * leaves an empty `![alt]()` token at each image's position in the stored text.
 * Those tokens are the placement anchors — the n-th token is the n-th image —
 * and this module recovers the matching bytes. It runs mammoth a separate time
 * with a custom image handler, so the parser's own output (and therefore every
 * note offset) is untouched.
 *
 * Main thread only (browser canvas is used to convert non-PNG/JPEG formats).
 */

import type { DocumentImage } from './pdf-writer.js';

/** The empty token mammoth+sanitize leave at each image position. */
export const IMAGE_TOKEN_RE = /!\[[^\]]*\]\(\)/g;

/** Number of image tokens in a DOCX's stored text. */
export function countImageTokens(text: string): number {
	return (text.match(IMAGE_TOKEN_RE) ?? []).length;
}

/** Map a mammoth content type to a format pdf-lib can embed directly. */
export function directFormat(contentType: string): 'png' | 'jpg' | null {
	const t = contentType.toLowerCase();
	if (t === 'image/png') return 'png';
	if (t === 'image/jpeg' || t === 'image/jpg') return 'jpg';
	return null;
}

/**
 * Convert an image the PDF library can't embed (GIF, BMP, WebP, …) to PNG with
 * the browser's decoder. Returns null where no decoder/canvas is available
 * (EMF/WMF are never decodable by browsers) so the report draws a placeholder.
 */
export async function convertToPng(
	contentType: string,
	bytes: Uint8Array
): Promise<Uint8Array | null> {
	try {
		if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
			return null;
		}
		const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: contentType }));
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(bitmap, 0, 0);
		const blob = await canvas.convertToBlob({ type: 'image/png' });
		return new Uint8Array(await blob.arrayBuffer());
	} catch {
		return null;
	}
}

/**
 * Extract every image from a DOCX, in document order. Never throws: on any
 * failure it returns whatever was collected (possibly nothing), and the caller
 * treats a count mismatch against the text tokens as "drop the tokens".
 */
export async function extractDocxImages(bytes: ArrayBuffer): Promise<DocumentImage[]> {
	const found: Array<Promise<DocumentImage>> = [];
	try {
		const mammoth = await import('mammoth');
		type MammothImage = {
			contentType: string;
			read(): Promise<ArrayLike<number>>;
		};
		const images = (mammoth as unknown as {
			images: { imgElement(fn: (image: MammothImage) => Promise<{ src: string }>): unknown };
		}).images;

		const convertImage = images.imgElement((image) => {
			// Handlers run in document order; claim the slot synchronously so the
			// result order matches the document even if reads finish out of order.
			const slot = found.length;
			found.push(
				(async (): Promise<DocumentImage> => {
					try {
						const data = new Uint8Array(await image.read());
						const direct = directFormat(image.contentType);
						if (direct) return { format: direct, bytes: data };
						const png = await convertToPng(image.contentType, data);
						return png ? { format: 'png', bytes: png } : { format: null, bytes: null };
					} catch {
						return { format: null, bytes: null };
					}
				})()
			);
			void slot;
			return Promise.resolve({ src: '' });
		});

		// mammoth's browser build reads ONLY `arrayBuffer`; its Node build reads
		// `buffer`. The app polyfills a global Buffer in the browser, so keying
		// off `typeof Buffer` alone would hand the browser build the wrong key.
		// Always supply `arrayBuffer`, and add `buffer` where one exists — each
		// build ignores the key it doesn't use.
		const copy = bytes.slice(0);
		const input: Record<string, unknown> = { arrayBuffer: copy };
		if (typeof Buffer !== 'undefined') input.buffer = Buffer.from(copy);
		await (mammoth as unknown as {
			convertToHtml(input: Record<string, unknown>, options: { convertImage: unknown }): Promise<unknown>;
		}).convertToHtml(input, { convertImage });
	} catch {
		// fall through with whatever was collected
	}
	return Promise.all(found);
}
