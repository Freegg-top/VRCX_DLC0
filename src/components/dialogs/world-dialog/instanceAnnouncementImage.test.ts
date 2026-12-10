// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import {
    checkAnnouncementImageFile,
    readFileAsBase64
} from './instanceAnnouncementImage';
import { INSTANCE_ANNOUNCEMENT_IMAGE_MAX_BYTES } from './instanceAnnouncementModel';

describe('checkAnnouncementImageFile', () => {
    it('accepts images below the size limit', () => {
        expect(
            checkAnnouncementImageFile({ type: 'image/png', size: 1024 })
        ).toBe('ok');
    });

    it('rejects non-image files', () => {
        expect(checkAnnouncementImageFile({ type: 'text/plain' })).toBe(
            'not-image'
        );
        expect(checkAnnouncementImageFile({})).toBe('not-image');
    });

    it('rejects files at or above the legacy 100MB limit', () => {
        expect(
            checkAnnouncementImageFile({
                type: 'image/png',
                size: INSTANCE_ANNOUNCEMENT_IMAGE_MAX_BYTES
            })
        ).toBe('too-large');
    });
});

describe('readFileAsBase64', () => {
    it('strips the data url prefix so the backend can decode raw base64', async () => {
        const file = new File([new Uint8Array([104, 105])], 'hi.png', {
            type: 'image/png'
        });

        await expect(readFileAsBase64(file)).resolves.toBe(btoa('hi'));
    });
});
