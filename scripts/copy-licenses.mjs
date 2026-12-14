// scripts/copy-licenses.mjs
//
// Copies THIRD_PARTY_LICENSES.txt (repo root, the single source of truth) to
// static/THIRD_PARTY_LICENSES.txt so the app's "Third-Party Legal Notices" popup can fetch it
// same-origin. Runs before every build / dev start. Fails loudly if the source is missing.

import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'THIRD_PARTY_LICENSES.txt');
const DEST = path.join(ROOT, 'static', 'THIRD_PARTY_LICENSES.txt');

if (!existsSync(SRC)) {
	console.error('[copy-licenses] THIRD_PARTY_LICENSES.txt is missing. Run `pnpm licenses:build`.');
	process.exit(1);
}
copyFileSync(SRC, DEST);
console.log('[copy-licenses] Copied THIRD_PARTY_LICENSES.txt to static/');
