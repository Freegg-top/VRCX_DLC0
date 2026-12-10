// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatMediaAssetUpload: vi.fn(),
    appVrchatMediaFileDelete: vi.fn(),
    appVrchatMediaPrintDelete: vi.fn(),
    appVrchatMediaGalleryImageUpload: vi.fn(),
    appVrchatPrintsFavoriteSet: vi.fn(),
    appVrchatPrintsFavoritesSet: vi.fn(),
    appVrchatPrintsFavoritesList: vi.fn(),
    appVrchatCurrentUserProfileUpdate: vi.fn(),
    controller: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

vi.mock('./components/GalleryDialogs', () => ({
    GalleryDialogs: () => null
}));

vi.mock('./components/GalleryHeader', () => ({
    GalleryHeader: () => null
}));

vi.mock('./components/GalleryTabsSection', () => ({
    GalleryTabsSection: () => <div data-testid="gallery-tabs" />
}));

vi.mock('./useGalleryPageController', () => ({
    useGalleryPageController: commandMocks.controller
}));

import userProfileRepository from '@/repositories/userProfileRepository';
import vrchatMediaRepository from '@/repositories/vrchatMediaRepository';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { GalleryPrintsTab } from './components/GalleryPrintsTab';
import { GalleryPage } from './GalleryPage';

const LOCKED_MESSAGE = 'accounts.aggregate.actions_locked';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function controllerValue() {
    const noop = vi.fn();
    return {
        pasteScopeRef: { current: null },
        uploadInputRef: { current: null },
        activeTab: 'gallery',
        assets: { gallery: [], icons: [], prints: [], inventory: [] },
        bannerCustomUrl: '',
        beginUpload: noop,
        bulkRunning: false,
        changeGridDensity: noop,
        clipboardPasting: false,
        confirmCroppedUpload: noop,
        consumeInventoryBundle: noop,
        cropRequest: null,
        currentUserId: 'usr_self',
        deleteFileAsset: noop,
        deletePrint: noop,
        deleteSelection: noop,
        fileDropActive: false,
        gridDensity: 'comfortable',
        gridDensityConfig: {
            fileTileMinWidth: 120,
            printsTileMinWidth: 160,
            tileGridGap: 8
        },
        isVrcPlusSupporter: true,
        loadingByTab: {},
        mediaProfileError: '',
        mediaProfileLoading: false,
        mutatingKey: '',
        openImagePreview: noop,
        pasteClipboardUpload: noop,
        redeemReward: noop,
        refreshAll: noop,
        refreshTab: noop,
        setActiveTab: noop,
        setCropRequest: noop,
        setFavoriteSelection: noop,
        setProfileField: noop,
        tabCounts: { gallery: '0/64', icons: '0/64', prints: '0/64' },
        uploadSelectedFile: noop,
        uploadingTab: '',
        userIcon: ''
    };
}

function renderPrintsTab() {
    return render(
        <GalleryPrintsTab
            printsTab={{
                activeTab: 'prints',
                bulkRunning: false,
                prints: [],
                loading: false,
                clipboardPasting: false,
                uploadingTab: '',
                mutatingKey: '',
                isVrcPlusSupporter: true,
                gridDensityConfig: {
                    printsTileMinWidth: 160,
                    tileGridGap: 8
                },
                onRefresh: vi.fn(),
                onBeginUpload: vi.fn(),
                onPasteUpload: vi.fn(),
                onPreview: vi.fn(),
                onDeletePrint: vi.fn(),
                onBulkDelete: vi.fn(),
                onBulkSetFavorite: vi.fn()
            }}
        />
    );
}

describe('gallery aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        commandMocks.controller.mockImplementation(controllerValue);
        commandMocks.appVrchatMediaAssetUpload.mockResolvedValue(
            okResponse({ id: 'file_1' })
        );
        commandMocks.appVrchatMediaFileDelete.mockResolvedValue(okResponse({}));
        commandMocks.appVrchatMediaPrintDelete.mockResolvedValue(
            okResponse({})
        );
        commandMocks.appVrchatMediaGalleryImageUpload.mockResolvedValue(
            okResponse({ id: 'file_1' })
        );
        commandMocks.appVrchatPrintsFavoriteSet.mockResolvedValue({
            favoriteIds: [],
            maxFavorites: 32,
            warning: null
        });
        commandMocks.appVrchatPrintsFavoritesSet.mockResolvedValue({
            state: { favoriteIds: [], maxFavorites: 32, warning: null },
            applied: 0,
            skipped: 0
        });
        commandMocks.appVrchatPrintsFavoritesList.mockResolvedValue({
            favoriteIds: [],
            maxFavorites: 32,
            warning: null
        });
        commandMocks.appVrchatCurrentUserProfileUpdate.mockResolvedValue(
            okResponse({ id: 'usr_self' })
        );
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('blocks every gallery write in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const writes: Array<() => Promise<unknown>> = [
            () =>
                vrchatMediaRepository.uploadAssetImage('base64', {
                    assetKind: 'gallery'
                }),
            () =>
                vrchatMediaRepository.uploadAssetImage('base64', {
                    assetKind: 'icons'
                }),
            () =>
                vrchatMediaRepository.uploadAssetImage('base64', {
                    assetKind: 'stickers'
                }),
            () =>
                vrchatMediaRepository.uploadAssetImage('base64', {
                    assetKind: 'emojis',
                    params: { animationStyle: 'aura' } as never
                }),
            () =>
                vrchatMediaRepository.uploadAssetImage('base64', {
                    assetKind: 'prints',
                    params: { note: '', timestamp: '' }
                }),
            () => vrchatMediaRepository.uploadGalleryImage('base64'),
            () => vrchatMediaRepository.deleteFile('file_1'),
            () => vrchatMediaRepository.deletePrint('print_1'),
            () => vrchatMediaRepository.setPrintFavorite('print_1', true),
            () => vrchatMediaRepository.setPrintFavorites(['print_1'], true),
            () =>
                userProfileRepository.updateCurrentUserProfile({
                    expectedUserId: 'usr_self',
                    params: { userIcon: 'file_1' } as never
                })
        ];

        for (const write of writes) {
            await expect(write()).rejects.toThrow(LOCKED_MESSAGE);
        }

        expect(commandMocks.appVrchatMediaAssetUpload).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatMediaFileDelete).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatMediaPrintDelete).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatPrintsFavoriteSet).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatPrintsFavoritesSet).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatCurrentUserProfileUpdate
        ).not.toHaveBeenCalled();
    });

    it('runs gallery writes as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await vrchatMediaRepository.uploadAssetImage('base64', {
            assetKind: 'gallery'
        });
        await vrchatMediaRepository.deleteFile('file_1');
        await vrchatMediaRepository.setPrintFavorite('print_1', true);
        await userProfileRepository.updateCurrentUserProfile({
            expectedUserId: 'usr_self',
            params: { userIcon: 'file_1' } as never
        });

        expect(commandMocks.appVrchatMediaAssetUpload).toHaveBeenCalledWith({
            assetKind: 'gallery',
            imageData: 'base64',
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatMediaFileDelete).toHaveBeenCalledWith({
            fileId: 'file_1',
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatPrintsFavoriteSet).toHaveBeenCalledWith({
            printId: 'print_1',
            favorite: true,
            actingUserId: 'usr_other'
        });
        expect(
            commandMocks.appVrchatCurrentUserProfileUpdate
        ).toHaveBeenCalledWith({
            params: { userIcon: 'file_1' },
            actingUserId: 'usr_other'
        });
    });

    it('leaves single-account gallery writes unchanged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await vrchatMediaRepository.deletePrint('print_1');

        expect(commandMocks.appVrchatMediaPrintDelete).toHaveBeenCalledWith({
            printId: 'print_1'
        });
    });

    it('disables print upload buttons in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderPrintsTab();

        const uploadButtons = screen.getAllByRole('button', {
            name: 'dialog.gallery_icons.upload'
        });
        expect(uploadButtons.length).toBeGreaterThan(0);
        for (const button of uploadButtons) {
            expect(button).toHaveProperty('disabled', true);
        }
    });

    it('re-enables print upload buttons while an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderPrintsTab();

        const uploadButtons = screen.getAllByRole('button', {
            name: 'dialog.gallery_icons.upload'
        });
        for (const button of uploadButtons) {
            expect(button).toHaveProperty('disabled', false);
        }
    });

    it('gates the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<GalleryPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(screen.queryByTestId('gallery-tabs')).toBeNull();
        expect(commandMocks.controller).not.toHaveBeenCalled();
    });

    it('renders the page body for focused and single-account users', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const focused = render(<GalleryPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('gallery-tabs')).toBeTruthy();
        focused.unmount();

        focusOwnerScopeAccount(null);
        seedOwnerScopeAccounts(['usr_self']);
        render(<GalleryPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('gallery-tabs')).toBeTruthy();
    });
});
