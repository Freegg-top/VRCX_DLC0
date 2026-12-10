// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { FriendListPage } from './FriendListPage';

describe('FriendListPage 账号绑定门', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('locks the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<FriendListPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        // 页面主体不挂载：聚合态不做任何名册计算。
        expect(document.querySelector('table')).toBeNull();
    });
});
