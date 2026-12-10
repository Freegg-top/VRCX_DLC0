import { describe, expect, it } from 'vitest';

import {
    AGGREGATE_ACTIONS_LOCKED_I18N_KEY,
    canUseAccountBoundActions,
    resolveAccountBoundActionLockReason
} from './aggregateActionPolicy';

describe('canUseAccountBoundActions', () => {
    it('allows everything for single-account users (multi-account UI hidden)', () => {
        expect(
            canUseAccountBoundActions({
                multiAccountUi: false,
                focusedUserId: null
            })
        ).toBe(true);
        // 单账号用户即使残留了聚焦值（理论上不会）也必须零变化。
        expect(
            canUseAccountBoundActions({
                multiAccountUi: false,
                focusedUserId: 'usr_other'
            })
        ).toBe(true);
    });

    it('locks actions in the aggregate view', () => {
        expect(
            canUseAccountBoundActions({
                multiAccountUi: true,
                focusedUserId: null
            })
        ).toBe(false);
        expect(
            canUseAccountBoundActions({
                multiAccountUi: true,
                focusedUserId: '   '
            })
        ).toBe(false);
    });

    it('allows actions while an account is focused', () => {
        expect(
            canUseAccountBoundActions({
                multiAccountUi: true,
                focusedUserId: 'usr_other'
            })
        ).toBe(true);
        expect(
            canUseAccountBoundActions({
                multiAccountUi: true,
                focusedUserId: ' usr_other '
            })
        ).toBe(true);
    });
});

describe('resolveAccountBoundActionLockReason', () => {
    it('reports the aggregate lock only in the aggregate view', () => {
        expect(
            resolveAccountBoundActionLockReason({
                multiAccountUi: true,
                focusedUserId: null
            })
        ).toBe('aggregate');
        expect(
            resolveAccountBoundActionLockReason({
                multiAccountUi: true,
                focusedUserId: 'usr_other'
            })
        ).toBeNull();
        expect(
            resolveAccountBoundActionLockReason({
                multiAccountUi: false,
                focusedUserId: null
            })
        ).toBeNull();
    });

    it('exposes the locked hint i18n key', () => {
        expect(AGGREGATE_ACTIONS_LOCKED_I18N_KEY).toBe(
            'accounts.aggregate.actions_locked'
        );
    });
});
