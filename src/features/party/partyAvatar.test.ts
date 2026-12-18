// 头像地址校验：只接受 https。

import { describe, expect, it } from 'vitest';

import { safePartyAvatarUrl } from './partyAvatar';

describe('safePartyAvatarUrl', () => {
    it('接受 https 地址', () => {
        expect(safePartyAvatarUrl('https://img.example.com/a.png')).toBe(
            'https://img.example.com/a.png'
        );
        expect(safePartyAvatarUrl('  HTTPS://img.example.com/a.png  ')).toBe(
            'HTTPS://img.example.com/a.png'
        );
    });

    it('其它一律拒绝（占位头像）', () => {
        expect(safePartyAvatarUrl('http://img.example.com/a.png')).toBeNull();
        expect(safePartyAvatarUrl('javascript:alert(1)')).toBeNull();
        expect(safePartyAvatarUrl('data:image/png;base64,AAAA')).toBeNull();
        expect(safePartyAvatarUrl('//img.example.com/a.png')).toBeNull();
        expect(safePartyAvatarUrl('/assets/a.png')).toBeNull();
        expect(safePartyAvatarUrl('https:img.example.com')).toBeNull();
        expect(safePartyAvatarUrl('https://')).toBeNull();
        expect(safePartyAvatarUrl('')).toBeNull();
        expect(safePartyAvatarUrl('   ')).toBeNull();
        expect(safePartyAvatarUrl(null)).toBeNull();
        expect(safePartyAvatarUrl(undefined)).toBeNull();
        expect(safePartyAvatarUrl(42)).toBeNull();
        expect(safePartyAvatarUrl({ href: 'https://x' })).toBeNull();
    });
});
