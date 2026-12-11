// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatMediaGalleryImageUpload: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

import vrchatMediaRepository from '@/repositories/vrchatMediaRepository';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { ScreenshotDetailViewer } from './components/ScreenshotDetailViewer';

const LOCKED_MESSAGE = 'accounts.aggregate.actions_locked';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const metadata = {
    filePath: 'C:/shots/a.png',
    fileName: 'a.png',
    fileSizeBytes: 1024
} as never;

function renderViewer() {
    return render(
        <ScreenshotDetailViewer
            metadata={metadata}
            metadataError=""
            imageUrl="file:///a.png"
            placeholderUrl=""
            isMetadataLoading={false}
            filmstripImages={[]}
            positionLabel=""
            canNavigatePrev={false}
            canNavigateNext={false}
            isDetailsVisible={false}
            readOnly={false}
            offline={false}
            isFavorite={false}
            isVrcPlusSupporter
            isUploadingScreenshot={false}
            isDeletingMetadata={false}
            isDeletingFile={false}
            backLabel="back"
            onBack={vi.fn()}
            onNavigatePrev={vi.fn()}
            onNavigateNext={vi.fn()}
            onSelectPath={vi.fn()}
            onToggleDetails={vi.fn()}
            onToggleFavorite={vi.fn()}
            onCopyImage={vi.fn()}
            onOpenPrint={vi.fn()}
            onOpenFolder={vi.fn()}
            onOpenFullscreen={vi.fn()}
            onUpload={vi.fn()}
            onDeleteMetadata={vi.fn()}
            onDeleteFile={vi.fn()}
        />
    );
}

async function openMoreMenu() {
    const trigger = document.querySelector(
        '[data-slot="dropdown-menu-trigger"]'
    );
    if (!(trigger instanceof HTMLElement)) {
        throw new Error('Missing screenshot detail overflow trigger');
    }
    await userEvent.click(trigger);
    await waitFor(() => {
        expect(
            document.querySelectorAll('[role="menuitem"]').length
        ).toBeGreaterThan(0);
    });
}

function uploadMenuItem() {
    const item = screen
        .getByText('dialog.screenshot_metadata.upload')
        .closest('[role="menuitem"]');
    if (!(item instanceof HTMLElement)) {
        throw new Error('Missing upload menu item');
    }
    return item;
}

describe('screenshot metadata aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        commandMocks.appVrchatMediaGalleryImageUpload.mockResolvedValue(
            okResponse({ id: 'file_1' })
        );
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('blocks uploading a screenshot in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(
            vrchatMediaRepository.uploadGalleryImage('base64')
        ).rejects.toThrow(LOCKED_MESSAGE);
        expect(
            commandMocks.appVrchatMediaGalleryImageUpload
        ).not.toHaveBeenCalled();
    });

    it('uploads as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await vrchatMediaRepository.uploadGalleryImage('base64');

        expect(
            commandMocks.appVrchatMediaGalleryImageUpload
        ).toHaveBeenCalledWith({
            imageData: 'base64',
            actingUserId: 'usr_other'
        });
    });

    it('leaves single-account uploads unchanged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await vrchatMediaRepository.uploadGalleryImage('base64');

        expect(
            commandMocks.appVrchatMediaGalleryImageUpload
        ).toHaveBeenCalledWith({ imageData: 'base64' });
    });

    it('disables the upload entry but keeps local browsing in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderViewer();
        await openMoreMenu();

        expect(uploadMenuItem().getAttribute('aria-disabled')).toBe('true');
        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();

        // 本机文件浏览（收藏 / 复制 / 打印 / 打开目录）不受聚合锁定影响。
        expect(
            screen.getByRole('button', {
                name: 'dialog.screenshot_metadata.favorite'
            })
        ).toHaveProperty('disabled', false);
        expect(
            screen.getByRole('button', {
                name: 'dialog.screenshot_metadata.copy_image'
            })
        ).toHaveProperty('disabled', false);
        expect(
            screen.getByRole('button', {
                name: 'view.tools.screenshot_print.menu'
            })
        ).toHaveProperty('disabled', false);
    });

    it('re-enables the upload entry while an account is focused', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderViewer();
        await openMoreMenu();

        expect(uploadMenuItem().getAttribute('aria-disabled')).toBeNull();
        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).toBeNull();
    });
});
