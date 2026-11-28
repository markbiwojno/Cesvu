import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { IMAGE_TOKEN_RE, countImageTokens, directFormat, extractDocxImages } from './docx-images.js';

// 1x1 red PNG and a second, different 1x1 PNG (blue).
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const RED = b64(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='
);
const BLUE = b64(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/lKmKjgAAAABJRU5ErkJggg=='
);

/** Minimal valid .docx with the given images (in order) as inline drawings. */
function makeDocx(images: Uint8Array[]): ArrayBuffer {
	const drawing = (i: number) => `
<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
<wp:extent cx="95250" cy="95250"/><wp:docPr id="${i + 1}" name="Picture ${i + 1}" descr="img${i + 1}"/>
<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:nvPicPr><pic:cNvPr id="${i + 1}" name="p${i + 1}"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId${i + 10}"/></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="95250" cy="95250"/></a:xfrm></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
	const body = images
		.map((_, i) => `<w:p><w:r><w:t>Paragraph ${i + 1}</w:t></w:r>${drawing(i)}</w:p>`)
		.join('');
	const rels = images
		.map(
			(_, i) =>
				`<Relationship Id="rId${i + 10}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.png"/>`
		)
		.join('');
	const files: Record<string, Uint8Array> = {
		'[Content_Types].xml': strToU8(
			`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
		),
		'_rels/.rels': strToU8(
			`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
		),
		'word/document.xml': strToU8(
			`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`
		),
		'word/_rels/document.xml.rels': strToU8(
			`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`
		)
	};
	images.forEach((img, i) => (files[`word/media/image${i + 1}.png`] = img));
	const zipped = zipSync(files);
	return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe('image tokens', () => {
	it('counts the empty ![alt]() tokens left behind by the parser', () => {
		expect(countImageTokens('a ![]() b ![alt]() c')).toBe(2);
		expect(countImageTokens('no images ![x](http://u) here')).toBe(0);
	});

	it('IMAGE_TOKEN_RE matches only empty-source tokens', () => {
		expect('![]()'.match(IMAGE_TOKEN_RE)).toHaveLength(1);
		expect('![a b]()'.match(IMAGE_TOKEN_RE)).toHaveLength(1);
		expect('![a](u)'.match(IMAGE_TOKEN_RE)).toBeNull();
	});
});

describe('directFormat', () => {
	it('embeds PNG and JPEG directly, nothing else', () => {
		expect(directFormat('image/png')).toBe('png');
		expect(directFormat('image/jpeg')).toBe('jpg');
		expect(directFormat('IMAGE/JPG')).toBe('jpg');
		expect(directFormat('image/gif')).toBeNull();
		expect(directFormat('image/x-emf')).toBeNull();
	});
});

describe('extractDocxImages', () => {
	it('returns each embedded image, in document order, with its real bytes', async () => {
		const images = await extractDocxImages(makeDocx([RED, BLUE]));
		expect(images).toHaveLength(2);
		expect(images.every((i) => i.format === 'png')).toBe(true);
		expect(Array.from(images[0].bytes!)).toEqual(Array.from(RED));
		expect(Array.from(images[1].bytes!)).toEqual(Array.from(BLUE));
	});

	it('returns no images for a document without any', async () => {
		expect(await extractDocxImages(makeDocx([]))).toEqual([]);
	});

	it('never throws on bytes that are not a docx', async () => {
		const junk = new TextEncoder().encode('not a docx').buffer as ArrayBuffer;
		expect(await extractDocxImages(junk)).toEqual([]);
	});

	it('matches the image tokens the real parser leaves in the stored text', async () => {
		// The parser is browser-oriented (mammoth `arrayBuffer`); under Node,
		// mammoth wants `buffer`, so reproduce its markdown conversion + the
		// same sanitize() pass directly rather than calling parseDOCXBytes.
		const mammoth = await import('mammoth');
		const { sanitize } = await import('$lib/parsers/docx.js');
		const buf = makeDocx([RED, BLUE]);
		const md = await (mammoth as unknown as {
			convertToMarkdown(i: { buffer: Buffer }): Promise<{ value: string }>;
		}).convertToMarkdown({ buffer: Buffer.from(buf) });
		const stored = sanitize(md.value.trim());
		const images = await extractDocxImages(buf);
		// The n-th token in the stored text is the n-th extracted image.
		expect(images).toHaveLength(2);
		expect(countImageTokens(stored)).toBe(images.length);
	});
});
