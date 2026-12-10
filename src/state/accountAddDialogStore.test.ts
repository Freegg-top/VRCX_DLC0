import { beforeEach, describe, expect, it } from 'vitest';

import {
    useAccountAddDialogStore,
    type AccountAddDialogPrefill
} from '@/state/accountAddDialogStore';

const PREFILL: AccountAddDialogPrefill = {
    userId: 'usr_stale',
    displayName: 'Stale',
    username: 'stale'
};

describe('accountAddDialogStore', () => {
    beforeEach(() => {
        useAccountAddDialogStore.getState().setOpen(false);
        useAccountAddDialogStore.getState().clearRecentlyAdded();
    });

    it('opens without a prefill from the regular entry', () => {
        useAccountAddDialogStore.getState().setOpen(true);

        expect(useAccountAddDialogStore.getState().open).toBe(true);
        expect(useAccountAddDialogStore.getState().prefill).toBeNull();
    });

    it('opens with a prefilled refresh target', () => {
        useAccountAddDialogStore.getState().openPrefilled(PREFILL);

        expect(useAccountAddDialogStore.getState().open).toBe(true);
        expect(useAccountAddDialogStore.getState().prefill).toEqual(PREFILL);
    });

    it('clears a stale prefill when opened again from the regular entry', () => {
        useAccountAddDialogStore.getState().openPrefilled(PREFILL);
        useAccountAddDialogStore.getState().setOpen(false);
        expect(useAccountAddDialogStore.getState().prefill).toBeNull();

        useAccountAddDialogStore.getState().openPrefilled(PREFILL);
        // 常规打开（标题栏 [+]）覆盖残留的预填：全新表单。
        useAccountAddDialogStore.getState().setOpen(true);
        expect(useAccountAddDialogStore.getState().open).toBe(true);
        expect(useAccountAddDialogStore.getState().prefill).toBeNull();
    });
});
