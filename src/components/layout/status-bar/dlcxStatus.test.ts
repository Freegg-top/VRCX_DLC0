import { describe, expect, it } from 'vitest';

import {
    dlcxStatusDotClassName,
    dlcxStatusLabelKey,
    getDLCXStatus,
    normalizeDlcxConnectionState
} from './dlcxStatus';

describe('getDLCXStatus', () => {
    it('hides the indicator until a license key is configured', () => {
        expect(getDLCXStatus({})).toBeNull();
        expect(getDLCXStatus({ licenseKey: '   ' })).toBeNull();
        expect(
            getDLCXStatus({
                licenseKey: '',
                licenseStatus: 'ok',
                connState: 'live'
            })
        ).toBeNull();
    });

    it('short-circuits on invalid and expired licenses', () => {
        expect(
            getDLCXStatus({
                licenseKey: 'key',
                licenseStatus: 'invalid',
                connState: 'live'
            })
        ).toBe('invalid');
        expect(
            getDLCXStatus({
                licenseKey: 'key',
                licenseStatus: 'expired',
                connState: 'connecting'
            })
        ).toBe('expired');
    });

    it('maps the realtime stream states', () => {
        const base = { licenseKey: 'key', licenseStatus: 'ok' };
        expect(getDLCXStatus({ ...base, connState: 'live' })).toBe('live');
        expect(getDLCXStatus({ ...base, connState: 'connecting' })).toBe(
            'connecting'
        );
        expect(getDLCXStatus({ ...base, connState: 'reconnecting' })).toBe(
            'connecting'
        );
        expect(getDLCXStatus({ ...base, connState: 'error' })).toBe('error');
    });

    it('falls back to paused for idle and unknown stream states', () => {
        const base = { licenseKey: 'key', licenseStatus: 'ok' };
        expect(getDLCXStatus({ ...base, connState: 'off' })).toBe('paused');
        expect(getDLCXStatus({ ...base, connState: 'notConfigured' })).toBe(
            'paused'
        );
        expect(getDLCXStatus({ ...base, connState: undefined })).toBe('paused');
        expect(getDLCXStatus({ ...base, connState: 'nonsense' })).toBe(
            'paused'
        );
        expect(getDLCXStatus({ licenseKey: 'key' })).toBe('paused');
    });

    it('treats a stream that stopped on 401/403 as invalid or expired', () => {
        const base = { licenseKey: 'key', licenseStatus: 'ok' };
        expect(getDLCXStatus({ ...base, connState: 'invalid' })).toBe(
            'invalid'
        );
        expect(getDLCXStatus({ ...base, connState: 'expired' })).toBe(
            'expired'
        );
    });
});

describe('normalizeDlcxConnectionState', () => {
    it('keeps contract values and falls back to off', () => {
        expect(normalizeDlcxConnectionState('live')).toBe('live');
        expect(normalizeDlcxConnectionState('notConfigured')).toBe(
            'notConfigured'
        );
        expect(normalizeDlcxConnectionState(undefined)).toBe('off');
        expect(normalizeDlcxConnectionState('LIVE')).toBe('off');
    });
});

describe('dlcx indicator presentation', () => {
    it('uses the legacy status bar label keys', () => {
        expect(dlcxStatusLabelKey('live')).toBe('status_bar.dlcx_live');
        expect(dlcxStatusLabelKey('paused')).toBe('status_bar.dlcx_paused');
    });

    it('colours the dot like the legacy indicator', () => {
        expect(dlcxStatusDotClassName('live')).toBeUndefined();
        expect(dlcxStatusDotClassName('paused')).toBeUndefined();
        expect(dlcxStatusDotClassName('connecting')).toBe(
            'bg-[var(--status-askme)]'
        );
        expect(dlcxStatusDotClassName('invalid')).toBe('bg-destructive');
        expect(dlcxStatusDotClassName('expired')).toBe('bg-destructive');
        expect(dlcxStatusDotClassName('error')).toBe('bg-destructive');
    });
});
