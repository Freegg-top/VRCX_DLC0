// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { FriendGroupsPage } from './FriendGroupsPage';

describe('FriendGroupsPage 账号绑定门', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('locks the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<FriendGroupsPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        // 懒加载的页面主体不挂载（连加载态都不出现）。
        expect(screen.queryByText('common.loading')).toBeNull();
    });
});
