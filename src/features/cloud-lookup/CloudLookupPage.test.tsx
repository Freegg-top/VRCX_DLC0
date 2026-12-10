// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    implRender: vi.fn()
}));

vi.mock('./CloudLookupPageImpl', () => ({
    CloudLookupPageImpl: () => {
        mocks.implRender();
        return <div data-testid="cloud-lookup-impl" />;
    }
}));

import { CloudLookupPage } from './CloudLookupPage';

describe('CloudLookupPage', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        mocks.implRender.mockClear();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('locks the page in the aggregate view without loading the page body', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<CloudLookupPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        // 门挡住后连懒加载模块都不会加载，页面主体不挂载。
        expect(mocks.implRender).not.toHaveBeenCalled();
        expect(screen.queryByTestId('cloud-lookup-impl')).toBeNull();
    });

    it('renders the page body once an account is focused', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<CloudLookupPage />);

        expect(await screen.findByTestId('cloud-lookup-impl')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });

    it('renders the page body unchanged for single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(<CloudLookupPage />);

        expect(await screen.findByTestId('cloud-lookup-impl')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });
});
