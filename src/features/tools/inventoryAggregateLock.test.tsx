// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatMediaProfileDecorationEquip: vi.fn(),
    appVrchatMediaProfileDecorationUnequip: vi.fn(),
    appVrchatMediaInventoryBundleConsume: vi.fn(),
    appVrchatMediaInventoryItemUpdate: vi.fn(),
    appVrchatMediaRewardRedeem: vi.fn(),
    appVrchatMediaFileDelete: vi.fn(),
    appVrchatMediaEmojiUpload: vi.fn(),
    appVrchatMediaStickerUpload: vi.fn(),
    state: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

vi.mock('@/components/layout/ToolPageHeader', () => ({
    ToolPageHeader: () => null
}));

vi.mock('./useInventoryPageState', () => ({
    useInventoryPageState: commandMocks.state
}));

import vrchatMediaRepository from '@/repositories/vrchatMediaRepository';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { CATEGORY_DEFINITIONS } from './inventoryHelpers';
import { InventoryItemCard, InventoryPage } from './InventoryPage';

const LOCKED_MESSAGE = 'accounts.aggregate.actions_locked';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const decorationItem = {
    id: 'inv_1',
    name: 'Frame',
    itemType: 'iconFrame',
    equipSlots: ['iconFrame'],
    flags: ['equippable'],
    holderId: 'usr_self'
} as never;

const bundleItem = {
    id: 'inv_bundle',
    name: 'Bundle',
    itemType: 'bundle'
} as never;

function stateValue() {
    const noop = vi.fn();
    return {
        activeCategory: 'emojis',
        activeSubTab: 'custom',
        activeSubTabs: { emojis: 'custom' },
        archiveInventoryItem: noop,
        beginUpload: noop,
        changeGridDensity: noop,
        clipboardPasting: false,
        closeCropRequest: noop,
        confirmCroppedUpload: noop,
        consumeInventoryBundle: noop,
        cropRequest: null,
        currentUserId: 'usr_self',
        deleteFileAsset: noop,
        emojiAnimFps: 15,
        emojiAnimFrameCount: 4,
        emojiAnimLoopPingPong: false,
        emojiAnimType: false,
        emojiAnimationStyle: 'Stop',
        fileDropActive: false,
        gridDensity: 'comfortable',
        gridDensityConfig: { inventoryGridClass: 'grid' },
        isVrcPlusSupporter: true,
        loadingByScope: {},
        mutatingKey: '',
        openImagePreview: noop,
        pasteClipboardUpload: noop,
        pasteScopeRef: { current: null },
        profileDecorationMutationPending: false,
        redeemReward: noop,
        refreshScope: noop,
        rowsByScope: {},
        setActiveCategory: noop,
        setActiveSubTabs: noop,
        setEmojiAnimFps: noop,
        setEmojiAnimFrameCount: noop,
        setEmojiAnimLoopPingPong: noop,
        setEmojiAnimType: noop,
        setEmojiAnimationStyle: noop,
        setProfileDecorationEquipped: noop,
        uploadInputRef: { current: null },
        uploadSelectedFile: noop,
        uploadingTarget: '',
        visibleTabsByCategory: {
            emojis: CATEGORY_DEFINITIONS.emojis.tabs,
            stickers: CATEGORY_DEFINITIONS.stickers.tabs,
            items: CATEGORY_DEFINITIONS.items.tabs,
            cosmetics: CATEGORY_DEFINITIONS.cosmetics.tabs
        }
    };
}

describe('inventory aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        commandMocks.state.mockImplementation(stateValue);
        for (const [name, command] of Object.entries(commandMocks)) {
            if (name === 'state') {
                continue;
            }
            command.mockResolvedValue(okResponse({}));
        }
        commandMocks.appVrchatMediaRewardRedeem.mockResolvedValue(
            okResponse({})
        );
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('blocks every inventory write in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const writes: Array<() => Promise<unknown>> = [
            () =>
                vrchatMediaRepository.equipProfileDecoration({
                    expectedUserId: 'usr_self',
                    inventoryId: 'inv_1',
                    equipSlot: 'iconFrame' as never
                }),
            () =>
                vrchatMediaRepository.unequipProfileDecoration({
                    expectedUserId: 'usr_self',
                    equipSlot: 'iconFrame' as never
                }),
            () => vrchatMediaRepository.consumeInventoryBundle('inv_1'),
            () => vrchatMediaRepository.redeemReward('CODE'),
            () =>
                vrchatMediaRepository.updateInventoryItem('inv_1', {
                    isArchived: true
                } as never),
            () => vrchatMediaRepository.deleteFile('file_1'),
            () =>
                vrchatMediaRepository.uploadEmoji('base64', {
                    animationStyle: 'aura'
                } as never),
            () => vrchatMediaRepository.uploadSticker('base64')
        ];

        for (const write of writes) {
            await expect(write()).rejects.toThrow(LOCKED_MESSAGE);
        }

        expect(
            commandMocks.appVrchatMediaProfileDecorationEquip
        ).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatMediaProfileDecorationUnequip
        ).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatMediaInventoryBundleConsume
        ).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatMediaRewardRedeem).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatMediaInventoryItemUpdate
        ).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatMediaFileDelete).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatMediaEmojiUpload).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatMediaStickerUpload).not.toHaveBeenCalled();
    });

    it('runs inventory writes as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await vrchatMediaRepository.equipProfileDecoration({
            expectedUserId: 'usr_self',
            inventoryId: 'inv_1',
            equipSlot: 'iconFrame' as never
        });
        await vrchatMediaRepository.consumeInventoryBundle('inv_1');
        await vrchatMediaRepository.redeemReward('CODE');
        await vrchatMediaRepository.updateInventoryItem('inv_1', {
            isArchived: true
        } as never);

        expect(
            commandMocks.appVrchatMediaProfileDecorationEquip
        ).toHaveBeenCalledWith({
            inventoryId: 'inv_1',
            equipSlot: 'iconFrame',
            actingUserId: 'usr_other'
        });
        expect(
            commandMocks.appVrchatMediaInventoryBundleConsume
        ).toHaveBeenCalledWith({
            inventoryId: 'inv_1',
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatMediaRewardRedeem).toHaveBeenCalledWith({
            code: 'CODE',
            actingUserId: 'usr_other'
        });
        expect(
            commandMocks.appVrchatMediaInventoryItemUpdate
        ).toHaveBeenCalledWith({
            inventoryId: 'inv_1',
            params: { isArchived: true },
            actingUserId: 'usr_other'
        });
    });

    it('leaves single-account inventory writes unchanged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await vrchatMediaRepository.redeemReward('CODE');

        expect(commandMocks.appVrchatMediaRewardRedeem).toHaveBeenCalledWith({
            code: 'CODE'
        });
    });

    it('disables equip and consume actions in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { unmount } = render(
            <InventoryItemCard
                item={decorationItem}
                currentUserId="usr_self"
                mutatingKey=""
                profileDecorationMutationPending={false}
                onPreview={vi.fn()}
                onArchive={vi.fn()}
                onConsumeBundle={vi.fn()}
                onSetProfileDecorationEquipped={vi.fn()}
            />
        );
        expect(
            screen.getByRole('button', { name: 'dialog.inventory.equip' })
        ).toHaveProperty('disabled', true);
        unmount();

        render(
            <InventoryItemCard
                item={bundleItem}
                currentUserId="usr_self"
                mutatingKey=""
                profileDecorationMutationPending={false}
                onPreview={vi.fn()}
                onArchive={vi.fn()}
                onConsumeBundle={vi.fn()}
                onSetProfileDecorationEquipped={vi.fn()}
            />
        );
        expect(
            screen.getByRole('button', {
                name: 'dialog.gallery_icons.consume_bundle'
            })
        ).toHaveProperty('disabled', true);
    });

    it('re-enables inventory actions while an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(
            <InventoryItemCard
                item={decorationItem}
                currentUserId="usr_self"
                mutatingKey=""
                profileDecorationMutationPending={false}
                onPreview={vi.fn()}
                onArchive={vi.fn()}
                onConsumeBundle={vi.fn()}
                onSetProfileDecorationEquipped={vi.fn()}
            />
        );

        expect(
            screen.getByRole('button', { name: 'dialog.inventory.equip' })
        ).toHaveProperty('disabled', false);
    });

    it('gates the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<InventoryPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(commandMocks.state).not.toHaveBeenCalled();
    });

    it('renders the page body for focused and single-account users', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const focused = render(<InventoryPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(commandMocks.state).toHaveBeenCalled();
        focused.unmount();

        focusOwnerScopeAccount(null);
        seedOwnerScopeAccounts(['usr_self']);
        render(<InventoryPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(commandMocks.state).toHaveBeenCalled();
    });
});
