// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appSetVrchatRegistryKey: vi.fn(),
    appVrchatMediaInventoryItemsCollect: vi.fn()
}));

const mocks = vi.hoisted(() => ({
    invoke: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));
// 读注册表键走 `app__get_vrchat_registry_key`（后端命令待补，见 itemSlotsData.ts）。
vi.mock('@/platform/tauri/generatedInvoke', () => ({
    invoke: mocks.invoke
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));
vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string) => url
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { ItemSlotsDialog } from './ItemSlotsDialog';

const SAVE_LABEL = 'dialog.gallery_icons.emoji_slots.save';
const REFRESH_LABEL = 'common.actions.refresh';

const inventoryItems = [
    {
        id: 'inv_1',
        name: 'My Emoji',
        flags: ['ugc'],
        metadata: { imageUrl: 'https://img/1.png' }
    },
    {
        id: 'inv_2',
        name: 'VRC Emoji',
        flags: [],
        imageUrl: 'https://img/2.png'
    }
];

function registryValues(userId: string) {
    return {
        [`${userId}_UI.Emojis.CustomGroup0`]: JSON.stringify({
            name: 'Favs',
            ids: ['inv_1']
        }),
        [`${userId}_UI.Emojis.CustomGroup1`]: JSON.stringify({
            name: 'Custom 2',
            ids: []
        }),
        [`${userId}_UI.Emojis.CustomGroup2`]: ''
    };
}

function setGameRunning(isGameRunning: boolean) {
    useRuntimeStore.setState((state) => ({
        gameState: { ...state.gameState, isGameRunning }
    }));
}

describe('ItemSlotsDialog', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        setGameRunning(false);
        const values = registryValues('usr_self');
        mocks.invoke.mockImplementation(
            async (_command: string, args: { key: string }) =>
                values[args.key] ?? null
        );
        commandMocks.appVrchatMediaInventoryItemsCollect.mockResolvedValue({
            items: inventoryItems,
            truncated: false
        });
        commandMocks.appSetVrchatRegistryKey.mockResolvedValue(true);
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        setGameRunning(false);
    });

    async function renderDialog() {
        render(<ItemSlotsDialog open onOpenChange={() => {}} kind="emoji" />);
        await screen.findByDisplayValue('Favs');
    }

    function renameInputs() {
        return screen.getAllByRole('textbox') as HTMLInputElement[];
    }

    it('loads the three groups and both palette sections', async () => {
        await renderDialog();

        expect(mocks.invoke).toHaveBeenCalledWith(
            'app__get_vrchat_registry_key',
            { key: 'usr_self_UI.Emojis.CustomGroup0' }
        );
        expect(mocks.invoke).toHaveBeenCalledWith(
            'app__get_vrchat_registry_key',
            { key: 'usr_self_UI.Emojis.CustomGroup2' }
        );
        expect(
            commandMocks.appVrchatMediaInventoryItemsCollect
        ).toHaveBeenCalledWith({ types: ['emoji'], archived: false });

        expect(renameInputs().map((input) => input.value)).toEqual([
            'Favs',
            'Custom 2',
            'Custom 3'
        ]);
        expect(screen.getByText('1/9')).toBeTruthy();
        expect(
            screen.getByText('dialog.gallery_icons.emoji_slots.your_items')
        ).toBeTruthy();
        expect(
            screen.getByText('dialog.gallery_icons.emoji_slots.vrchat_items')
        ).toBeTruthy();
        expect(screen.getByTitle('My Emoji')).toBeTruthy();
        expect(screen.getByTitle('VRC Emoji')).toBeTruthy();
    });

    it('reloads groups and items from the refresh button', async () => {
        await renderDialog();

        fireEvent.click(screen.getByRole('button', { name: REFRESH_LABEL }));

        await waitFor(() => {
            expect(mocks.invoke).toHaveBeenCalledTimes(6);
        });
        expect(
            commandMocks.appVrchatMediaInventoryItemsCollect
        ).toHaveBeenCalledTimes(2);
    });

    it('saves every group to the registry after an edit', async () => {
        const onOpenChange = vi.fn();
        render(
            <ItemSlotsDialog open onOpenChange={onOpenChange} kind="emoji" />
        );
        await screen.findByDisplayValue('Favs');

        fireEvent.change(renameInputs()[0], {
            target: { value: 'Renamed' }
        });
        fireEvent.click(screen.getByRole('button', { name: SAVE_LABEL }));

        await waitFor(() => {
            expect(commandMocks.appSetVrchatRegistryKey).toHaveBeenCalledTimes(
                3
            );
        });
        expect(commandMocks.appSetVrchatRegistryKey).toHaveBeenNthCalledWith(
            1,
            'usr_self_UI.Emojis.CustomGroup0',
            '{"name":"Renamed","ids":["inv_1"]}',
            3
        );
        expect(commandMocks.appSetVrchatRegistryKey).toHaveBeenNthCalledWith(
            2,
            'usr_self_UI.Emojis.CustomGroup1',
            '{"name":"Custom 2","ids":[]}',
            3
        );
        expect(commandMocks.appSetVrchatRegistryKey).toHaveBeenNthCalledWith(
            3,
            'usr_self_UI.Emojis.CustomGroup2',
            '{"name":"Custom 3","ids":[]}',
            3
        );
        expect(onOpenChange).toHaveBeenCalledWith(false);
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'dialog.gallery_icons.emoji_slots.saved'
        });
    });

    it('surfaces the backend message when saving fails', async () => {
        commandMocks.appSetVrchatRegistryKey.mockResolvedValue(false);
        await renderDialog();

        fireEvent.change(renameInputs()[0], {
            target: { value: 'Renamed' }
        });
        fireEvent.click(screen.getByRole('button', { name: SAVE_LABEL }));

        await waitFor(() => {
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: 'Failed to write usr_self_UI.Emojis.CustomGroup0'
            });
        });
    });

    it('locks editing while the game is running', async () => {
        setGameRunning(true);
        await renderDialog();

        expect(
            screen.getByText(
                'dialog.gallery_icons.emoji_slots.game_running_locked'
            )
        ).toBeTruthy();
        for (const input of renameInputs()) {
            expect(input.disabled).toBe(true);
        }
        const save = screen.getByRole('button', { name: SAVE_LABEL });
        expect(save).toHaveProperty('disabled', true);
        fireEvent.click(save);
        expect(commandMocks.appSetVrchatRegistryKey).not.toHaveBeenCalled();
    });

    it('shows the over-limit hint and blocks saving', async () => {
        const values = registryValues('usr_self');
        values['usr_self_UI.Emojis.CustomGroup0'] = JSON.stringify({
            name: 'Favs',
            ids: Array.from({ length: 10 }, (_, index) => `inv_${index}`)
        });
        mocks.invoke.mockImplementation(
            async (_command: string, args: { key: string }) =>
                values[args.key] ?? null
        );

        await renderDialog();

        expect(screen.getByText('10/9')).toBeTruthy();
        expect(
            screen.getByText('dialog.gallery_icons.emoji_slots.over_limit')
        ).toBeTruthy();
        expect(screen.getByRole('button', { name: SAVE_LABEL })).toHaveProperty(
            'disabled',
            true
        );
    });

    it('disables editing and saving in aggregate mode', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await renderDialog();

        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).toBeTruthy();
        for (const input of renameInputs()) {
            expect(input.disabled).toBe(true);
        }
        const save = screen.getByRole('button', { name: SAVE_LABEL });
        expect(save).toHaveProperty('disabled', true);
        fireEvent.click(save);
        expect(commandMocks.appSetVrchatRegistryKey).not.toHaveBeenCalled();
    });

    it('reads groups and items as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        const values = registryValues('usr_other');
        mocks.invoke.mockImplementation(
            async (_command: string, args: { key: string }) =>
                values[args.key] ?? null
        );

        render(<ItemSlotsDialog open onOpenChange={() => {}} kind="emoji" />);
        await screen.findByDisplayValue('Favs');

        expect(mocks.invoke).toHaveBeenCalledWith(
            'app__get_vrchat_registry_key',
            { key: 'usr_other_UI.Emojis.CustomGroup0' }
        );
        expect(
            commandMocks.appVrchatMediaInventoryItemsCollect
        ).toHaveBeenCalledWith({
            types: ['emoji'],
            archived: false,
            actingUserId: 'usr_other'
        });
    });

    it('renders no palette sections for an empty inventory', async () => {
        commandMocks.appVrchatMediaInventoryItemsCollect.mockResolvedValue({
            items: [],
            truncated: false
        });

        await renderDialog();

        expect(
            screen.queryByText('dialog.gallery_icons.emoji_slots.your_items')
        ).toBeNull();
        expect(
            screen.queryByText('dialog.gallery_icons.emoji_slots.vrchat_items')
        ).toBeNull();
        expect(screen.getAllByText('0/9')).toHaveLength(2);
    });

    it('shows the backend message when reading the registry fails', async () => {
        mocks.invoke.mockRejectedValue(
            new Error('Command app__get_vrchat_registry_key not found')
        );

        render(<ItemSlotsDialog open onOpenChange={() => {}} kind="emoji" />);

        expect(
            await screen.findByText(
                'Command app__get_vrchat_registry_key not found'
            )
        ).toBeTruthy();
    });
});
