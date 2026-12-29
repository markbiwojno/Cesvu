/**
 * The Key Facts strip is a Svelte component without a test harness, so its wiring is checked from
 * the source text, like key-facts-gating.test.ts. It appears only in the document lens, for a PDF,
 * and starts closed.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const wsDir = join(here, '..', 'workspace');
const read = (f: string) => readFileSync(join(wsDir, f), 'utf8').replace(/\r\n/g, '\n');

const chat = read('ChatPane.svelte');
const summary = read('KeyFactsSummary.svelte');
const doc = read('DocumentPane.svelte');
const cache = read('key-facts-cache.ts');
const store = readFileSync(join(here, '..', '..', 'stores', 'workspace.svelte.ts'), 'utf8').replace(/\r\n/g, '\n');

describe('Key Facts summary wiring', () => {
	it('mounts only in the document lens, for a PDF, txt, md or DOCX', () => {
		expect(chat).toContain("workspace.effectiveLens === 'document' && (workspace.file?.type === 'pdf' || workspace.file?.type === 'txt' || workspace.file?.type === 'md' || workspace.file?.type === 'docx')");
		expect(chat.match(/<KeyFactsSummary \/>/g)).toHaveLength(1);
	});

	it('starts closed and keeps the open state in the store, not in storage', () => {
		expect(store).toMatch(/let keyFactsOpen = \$state\(false\)/);
		expect(summary).not.toMatch(/localStorage|sessionStorage/);
		expect(cache).not.toMatch(/localStorage|sessionStorage|indexedDB/);
	});

	it('resizes from a top grip like the Row Details pane, with height kept in the helper', () => {
		const heights = read('key-facts-height.ts');
		expect(summary).toContain('onpointerdown={startDrag}');
		expect(summary).toContain('ondblclick={resetH}');
		expect(summary).toContain('cursor-row-resize');
		expect(summary).toContain('style="height: {effH}px;"');
		expect(summary).not.toContain('max-h-56');
		expect(heights).toMatch(/export const KEY_FACTS_HEIGHT_KEY = 'cesvu_key_facts_height';/);
		expect(heights).toMatch(/export const KEY_FACTS_MIN_H = 80;/);
		expect(heights).toMatch(/Math\.round\(windowHeight \* 0\.7\)/);
	});

	it('previews 20 facts per kind and offers a full list', () => {
		expect(summary).toMatch(/const PREVIEW_PER_KIND = 20;/);
		expect(summary).toMatch(/Show all \$\{k\.total\}/);
	});

	it('flashes the fact text for 1.5s, like the contract-lens flash', () => {
		const viewer = readFileSync(join(here, '..', 'viewer', 'PdfViewer.svelte'), 'utf8').replace(/\r\n/g, '\n');
		expect(summary).toContain('workspace.requestGoToPage(f.page, f.text)');
		expect(doc).toContain('if (req.text) pdfViewerRef.flashText(req.page, req.text);');
		expect(doc).toContain('else pdfViewerRef.goToPage(req.page);');
		expect(viewer).toMatch(/if \(initial\.length === 0\) goToPage\(page\)|if \(jumped\) goToPage\(page\)/);
		expect(viewer).toMatch(/!isFactInView\(scrollEl, els\[0\]\)/);
		expect(viewer).toMatch(/export function flashText\(page: number, text: string\)/);
		expect(viewer).toMatch(/const FACT_FLASH_MS = 1500;/);
		expect(viewer).toMatch(/:global\(\.fact-flash\) \{[\s\S]*?animation: fact-flash 1\.5s ease-out;/);
	});

	it('jumps the PDF viewer through the store request, not a direct call', () => {
		expect(summary).toContain('workspace.requestGoToPage(f.page, f.text)');
		expect(doc).toContain('workspace.pageJump');
		expect(doc).toContain('workspace.clearGoToPage()');
	});

	it('shows no location label for DOCX, whose line numbers would not match Word', () => {
		expect(summary).toContain("{#if workspace.file?.type !== 'docx'}");
	});

	it('reads DOCX from the same text the highlighter draws, with image tokens blanked', () => {
		expect(summary).toContain("if (file?.type === 'docx') return getTextKeyFacts(maskImageTokens(workspace.documentText));");
		expect(summary).toContain('const byRange = $derived(');
		expect(summary).toContain("workspace.file?.type === 'docx'");
	});

	it('jumps txt, md and DOCX by character range, and flashes it for 1.5s', () => {
		const highlighter = readFileSync(join(here, '..', 'lenses', 'DocumentHighlighter.svelte'), 'utf8').replace(/\r\n/g, '\n');
		expect(summary).toContain('workspace.requestGoToText(f.start, f.end)');
		expect(highlighter).toContain('workspace.textJump');
		expect(highlighter).toContain('workspace.clearGoToText()');
		expect(highlighter).toMatch(/\}, 1500\);/);
		expect(highlighter).toContain('data-fact-hit');
		expect(highlighter).toContain('isRangeInView(h.top, h.bottom, c.top, c.bottom)');
	});
});
