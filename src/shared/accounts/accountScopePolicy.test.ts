import { describe, expect, it } from 'vitest';

import {
    ACCOUNT_SCOPE_POLICY,
    resolveAccountScopeMode,
    resolveAccountScopeModeFromOwnerIds
} from './accountScopePolicy';

describe('ACCOUNT_SCOPE_POLICY', () => {
    it('covers the three modes exactly once in match order', () => {
        expect(ACCOUNT_SCOPE_POLICY.map((rule) => rule.mode)).toEqual([
            'single',
            'focused',
            'aggregate'
        ]);
    });
});

describe('resolveAccountScopeMode', () => {
    it('resolves single when the multi-account UI is not visible', () => {
        // 单账号 / 总开关关：聚焦能力本身失效，一律走旧的单活跃账号路径。
        expect(
            resolveAccountScopeMode({
                multiAccountUi: false,
                focusedUserId: null
            })
        ).toBe('single');
        expect(
            resolveAccountScopeMode({
                multiAccountUi: false,
                focusedUserId: 'usr_other'
            })
        ).toBe('single');
    });

    it('resolves focused for any focused account, including the active one', () => {
        // 聚焦的就是活跃账号也必须是聚焦态 —— 绝不能退化成聚合
        // （曾经的 bug：通知页在这里把全部账号的通知都显示了）。
        expect(
            resolveAccountScopeMode({
                multiAccountUi: true,
                focusedUserId: 'usr_self'
            })
        ).toBe('focused');
        expect(
            resolveAccountScopeMode({
                multiAccountUi: true,
                focusedUserId: 'usr_other'
            })
        ).toBe('focused');
    });

    it('resolves aggregate when no account is focused', () => {
        expect(
            resolveAccountScopeMode({
                multiAccountUi: true,
                focusedUserId: null
            })
        ).toBe('aggregate');
        expect(
            resolveAccountScopeMode({
                multiAccountUi: true,
                focusedUserId: '   '
            })
        ).toBe('aggregate');
        expect(
            resolveAccountScopeMode({
                multiAccountUi: true,
                focusedUserId: undefined
            })
        ).toBe('aggregate');
    });
});

describe('resolveAccountScopeModeFromOwnerIds', () => {
    it('is the inverse of the ownerDataScope materialization', () => {
        expect(resolveAccountScopeModeFromOwnerIds(null)).toBe('single');
        expect(resolveAccountScopeModeFromOwnerIds([])).toBe('single');
        expect(resolveAccountScopeModeFromOwnerIds(['usr_a'])).toBe('focused');
        expect(resolveAccountScopeModeFromOwnerIds(['usr_a', 'usr_b'])).toBe(
            'aggregate'
        );
    });
});
