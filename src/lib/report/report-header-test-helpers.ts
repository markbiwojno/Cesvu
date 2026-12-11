/** Shared by the report header tests: a tiny PNG and a reader for what page N draws. */

export const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

/** Vector paths and images drawn on a page, and its text. The Cesvu logo is drawn from vector paths. */
export async function ops(bytes: Uint8Array, page = 1): Promise<{ paths: number; images: number; text: string }> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	const p = await doc.getPage(page);
	const list = await p.getOperatorList();
	const { OPS } = pdfjs;
	const text = (await p.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
	return {
		paths: list.fnArray.filter((f) => f === OPS.constructPath).length,
		images: list.fnArray.filter((f) => f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject).length,
		text
	};
}

/** Text items on page 1 with their position (PDF coordinates). */
export async function textItems(bytes: Uint8Array) {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const page = await (await pdfjs.getDocument({ data: bytes.slice() }).promise).getPage(1);
	return (await page.getTextContent()).items as Array<{ str: string; transform: number[]; width: number; height: number }>;
}
