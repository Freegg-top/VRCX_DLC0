// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appVrchatAvatarSave: vi.fn(),
    appVrchatAvatarImpostorCreate: vi.fn(),
    appVrchatAvatarSelect: vi.fn(),
    appAvatarTagsPatch: vi.fn(),
    controller: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appVrchatAvatarSave: mocks.appVrchatAvatarSave,
        appVrchatAvatarImpostorCreate: mocks.appVrchatAvatarImpostorCreate,
        appVrchatAvatarSelect: mocks.appVrchatAvatarSelect,
        appAvatarTagsPatch: mocks.appAvatarTagsPatch
    }
}));

vi.mock('./components/MyAvatarsDialogs', () => ({
    MyAvatarsDialogs: () => null
}));

vi.mock('./components/MyAvatarsGridView', () => ({
    MyAvatarsGridView: () => <div data-testid="my-avatars-grid" />
}));

vi.mock('./components/MyAvatarsTableView', () => ({
    MyAvatarsTableView: () => null
}));

vi.mock('./components/MyAvatarsToolbar', () => ({
    MyAvatarsToolbar: () => null
}));

vi.mock('./components/MyAvatarsViewParts', () => ({
    MyAvatarsEmptyState: () => <div data-testid="my-avatars-empty" />
}));

vi.mock('./useMyAvatarsPageController', () => ({
    useMyAvatarsPageController: mocks.controller
}));

import avatarLocalRepository from '@/repositories/avatarLocalRepository';
import avatarProfileRepository from '@/repositories/avatarProfileRepository';
import myAvatarRepository from '@/repositories/myAvatarRepository';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { AvatarActionMenuItems } from './components/MyAvatarGridCard';
import { MyAvatarsPage } from './MyAvatarsPage';
import type { MyAvatarRow } from './myAvatarsTypes';

const LOCKED_MESSAGE = 'accounts.aggregate.actions_locked';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function controllerValue() {
    const noop = vi.fn();
    return {
        actions: {
            applyAvatarUpdate: noop,
            confirmAvatarImageUpload: noop,
            handleAvatarAction: noop,
            handleSaveAvatarTags: noop,
            onAvatarImageFileChange: noop,
            savingTagsAvatarId: '',
            updatingAvatarId: '',
            uploadingImageAvatarId: ''
        },
        dialogs: {
            clearImageUploadRequest: noop,
            contentTagsAvatar: null,
            editDetailsAvatar: null,
            imageCropRequest: null,
            imageUploadInputRef: { current: null },
            manageTagsAvatar: null,
            setContentTagsAvatar: noop,
            setEditDetailsAvatar: noop,
            setManageTagsAvatar: noop
        },
        filters: {
            clearFilters: noop,
            gridDensity: 'comfortable',
            handleGridDensityChange: noop,
            handleViewModeChange: noop,
            platformFilter: 'all',
            releaseStatusFilter: 'all',
            searchQuery: '',
            setPlatformFilter: noop,
            setReleaseStatusFilter: noop,
            setSearchQuery: noop,
            setSource: noop,
            setTagFilters: noop,
            source: 'own',
            tagFilters: new Set<string>(),
            viewMode: 'grid'
        },
        grid: {
            densityConfig: {},
            gridColumnCount: 1,
            gridGap: 0,
            gridMinWidth: 0,
            gridPadding: 0,
            gridScrollRef: { current: null },
            gridTotalHeight: 0,
            visibleGridRows: []
        },
        rowsState: {
            avatars: [],
            detail: '',
            loadStatus: 'ready',
            refresh: noop,
            setDetail: noop
        },
        table: {},
        tableState: {
            handlePageSizeChange: noop,
            pageSizes: [],
            pagination: {}
        },
        viewData: {
            activeFilterCount: 0,
            allTags: [],
            filteredAvatars: []
        }
    };
}

function MenuItem({
    children,
    ...props
}: ComponentProps<'button'> & { children?: ReactNode }) {
    return (
        <button type="button" {...props}>
            {children}
        </button>
    );
}

function renderActionMenu() {
    const avatar = {
        id: 'avtr_1',
        name: 'Avatar One',
        releaseStatus: 'private'
    } as MyAvatarRow;
    return render(
        <AvatarActionMenuItems
            avatar={avatar}
            isActive={false}
            disabled={false}
            Item={MenuItem}
            Group={({ children }: { children?: ReactNode }) => (
                <div>{children}</div>
            )}
            Label={({ children }: { children?: ReactNode }) => (
                <div>{children}</div>
            )}
            Separator={() => <hr />}
            onAction={vi.fn()}
        />
    );
}

function buttonByLabel(label: string) {
    const button = screen.getByText(label).closest('button');
    if (!(button instanceof HTMLButtonElement)) {
        throw new Error(`Missing menu button: ${label}`);
    }
    return button;
}

describe('my avatars aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        mocks.controller.mockImplementation(controllerValue);
        mocks.appVrchatAvatarSave.mockResolvedValue(
            okResponse({ id: 'avtr_1' })
        );
        mocks.appVrchatAvatarImpostorCreate.mockResolvedValue(
            okResponse({ id: 'avtr_1' })
        );
        mocks.appVrchatAvatarSelect.mockResolvedValue({
            applied: true,
            response: okResponse({ id: 'usr_self' })
        });
        mocks.appAvatarTagsPatch.mockResolvedValue(undefined);
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('blocks every avatar write in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(
            myAvatarRepository.saveAvatar({ avatarId: 'avtr_1', params: {} })
        ).rejects.toThrow(LOCKED_MESSAGE);
        await expect(
            myAvatarRepository.createImpostor({ avatarId: 'avtr_1' })
        ).rejects.toThrow(LOCKED_MESSAGE);
        await expect(
            myAvatarRepository.updateAvatarTags({
                avatarId: 'avtr_1',
                nextTags: [{ tag: 'new' }]
            })
        ).rejects.toThrow(LOCKED_MESSAGE);
        await expect(
            avatarLocalRepository.patchAvatarTags(
                'avtr_1',
                [],
                [{ tag: 'new' }]
            )
        ).rejects.toThrow(LOCKED_MESSAGE);
        await expect(
            avatarProfileRepository.selectAvatar({ avatarId: 'avtr_1' })
        ).rejects.toThrow(LOCKED_MESSAGE);

        expect(mocks.appVrchatAvatarSave).not.toHaveBeenCalled();
        expect(mocks.appVrchatAvatarImpostorCreate).not.toHaveBeenCalled();
        expect(mocks.appVrchatAvatarSelect).not.toHaveBeenCalled();
        expect(mocks.appAvatarTagsPatch).not.toHaveBeenCalled();
    });

    it('runs avatar writes as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await myAvatarRepository.saveAvatar({
            avatarId: 'avtr_1',
            params: { name: 'Renamed' }
        });
        await myAvatarRepository.createImpostor({ avatarId: 'avtr_1' });
        await avatarProfileRepository.selectAvatar({ avatarId: 'avtr_1' });

        expect(mocks.appVrchatAvatarSave).toHaveBeenCalledWith(
            expect.objectContaining({
                avatarId: 'avtr_1',
                actingUserId: 'usr_other'
            })
        );
        expect(mocks.appVrchatAvatarImpostorCreate).toHaveBeenCalledWith({
            avatarId: 'avtr_1',
            actingUserId: 'usr_other'
        });
        expect(mocks.appVrchatAvatarSelect).toHaveBeenCalledWith({
            avatarId: 'avtr_1',
            actingUserId: 'usr_other'
        });
    });

    it('leaves single-account users untouched', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await myAvatarRepository.saveAvatar({
            avatarId: 'avtr_1',
            params: { name: 'Renamed' }
        });
        await avatarProfileRepository.selectAvatar({ avatarId: 'avtr_1' });

        expect(mocks.appVrchatAvatarSave).toHaveBeenCalledWith({
            avatarId: 'avtr_1',
            params: { id: 'avtr_1', name: 'Renamed' }
        });
        expect(mocks.appVrchatAvatarSelect).toHaveBeenCalledWith({
            avatarId: 'avtr_1'
        });
    });

    it('disables write menu items but keeps browsing in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderActionMenu();

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();
        expect(buttonByLabel('common.actions.view_details').disabled).toBe(
            false
        );
        expect(buttonByLabel('dialog.avatar.actions.select').disabled).toBe(
            true
        );
        expect(
            buttonByLabel('dialog.avatar.actions.manage_tags').disabled
        ).toBe(true);
        expect(
            buttonByLabel('dialog.avatar.actions.create_impostor').disabled
        ).toBe(true);
    });

    it('re-enables write menu items while an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderActionMenu();

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).toBeNull();
        expect(buttonByLabel('dialog.avatar.actions.select').disabled).toBe(
            false
        );
    });

    it('gates the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<MyAvatarsPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(screen.queryByTestId('my-avatars-empty')).toBeNull();
        expect(mocks.controller).not.toHaveBeenCalled();
    });

    it('renders the page body for focused and single-account users', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const focused = render(<MyAvatarsPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('my-avatars-empty')).toBeTruthy();
        focused.unmount();

        focusOwnerScopeAccount(null);
        seedOwnerScopeAccounts(['usr_self']);
        render(<MyAvatarsPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('my-avatars-empty')).toBeTruthy();
    });
});
