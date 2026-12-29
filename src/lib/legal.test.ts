import { describe, it, expect } from 'vitest';
import * as legal from './legal.js';

describe('photosensitivity warning', () => {
	it('names photosensitive epilepsy and advises people with it not to use Cesvu', () => {
		expect(legal.PHOTOSENSITIVITY_BODY).toContain('photosensitive epilepsy (PSE)');
		expect(legal.PHOTOSENSITIVITY_BODY).toContain('should not use Cesvu');
	});

	it('keeps the supplied disclaimer text separate and unchanged', () => {
		expect(legal.DISCLAIMER_BODY).toContain('PROVIDED FREE OF CHARGE');
		expect(legal.DISCLAIMER_BODY).not.toContain('photosensitive');
	});
});
