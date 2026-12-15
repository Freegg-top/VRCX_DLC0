import { describe, expect, it } from 'vitest';

import { parseChromiumMajorVersion } from './platform';

describe('parseChromiumMajorVersion', () => {
    it('reads the major version from an Android WebView user agent', () => {
        const webViewUa =
            'Mozilla/5.0 (Linux; Android 10; SM-G975F Build/QP1A.190711.020; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/92.0.4515.159 Mobile Safari/537.36';
        expect(parseChromiumMajorVersion(webViewUa)).toBe(92);
    });

    it('reads the major version from a desktop Chrome user agent', () => {
        expect(
            parseChromiumMajorVersion(
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
            )
        ).toBe(131);
    });

    it('returns null when there is no Chromium token', () => {
        expect(parseChromiumMajorVersion('')).toBeNull();
        expect(
            parseChromiumMajorVersion(
                'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Version/4.0 Mobile Safari/537.36'
            )
        ).toBeNull();
        expect(parseChromiumMajorVersion('Chrome/')).toBeNull();
        expect(parseChromiumMajorVersion('Chrome/abc.0')).toBeNull();
    });
});
