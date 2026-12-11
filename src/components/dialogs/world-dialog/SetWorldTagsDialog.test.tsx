// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorldProfileRecord } from '@/domain/entities/world';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    saveWorldTags: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('./setWorldTagsService', () => ({
    saveWorldTags: mocks.saveWorldTags
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

import { SetWorldTagsDialog } from './SetWorldTagsDialog';

const TAGS = ['author_tag_alpha', 'content_horror', 'system_approved'];

function createWorld(
    tags: string[] = TAGS,
    disabledPropAbilities: string[] = ['player_movement']
): WorldProfileRecord {
    return {
        id: 'wrld_test',
        name: 'Test World',
        tags,
        disabledPropAbilities
    } as WorldProfileRecord;
}

function renderDialog(
    overrides: {
        world?: WorldProfileRecord;
        onOpenChange?: (open: boolean) => void;
        onSaved?: () => void;
    } = {}
) {
    const onOpenChange = overrides.onOpenChange ?? vi.fn();
    const onSaved = overrides.onSaved ?? vi.fn();
    render(
        <SetWorldTagsDialog
            open
            onOpenChange={onOpenChange}
            world={overrides.world ?? createWorld()}
            onSaved={onSaved}
        />
    );
    return { onOpenChange, onSaved };
}

describe('SetWorldTagsDialog', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        vi.resetAllMocks();
        mocks.saveWorldTags.mockResolvedValue({
            tags: TAGS,
            disabledPropAbilities: []
        });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('maps the form to the command input, closes and refreshes the world', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        const { onOpenChange, onSaved } = renderDialog();

        await userEvent.click(screen.getByTestId('set-world-tags-save'));

        await waitFor(() => expect(mocks.saveWorldTags).toHaveBeenCalled());
        expect(mocks.saveWorldTags).toHaveBeenCalledWith({
            worldId: 'wrld_test',
            existingTags: TAGS,
            existingDisabledPropAbilities: ['player_movement'],
            authorTags: 'alpha',
            contentTags: 'horror',
            avatarScalingDisabled: false,
            focusViewDisabled: false,
            debugAllowed: false,
            contentHorror: true,
            contentGore: false,
            contentViolence: false,
            contentAdult: false,
            contentSex: false,
            emoji: true,
            stickers: true,
            pedestals: true,
            prints: true,
            drones: true,
            props: true,
            thirdPerson: true,
            propMovement: false
        });
        await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'dialog.world.success.world_tags_updated'
        });
    });

    it('sends checkbox and author tag edits', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        renderDialog({ world: createWorld([], []) });

        await userEvent.click(
            screen.getByRole('checkbox', {
                name: 'dialog.world.action.enable_debugging'
            })
        );
        await userEvent.click(
            screen.getByRole('checkbox', {
                name: 'dialog.world.tags.content_gore'
            })
        );
        await userEvent.click(
            screen.getByRole('checkbox', {
                name: 'dialog.gallery_icons.emoji'
            })
        );
        await userEvent.type(
            screen.getByLabelText('dialog.world.label.author_tags'),
            'one,two'
        );
        await userEvent.click(screen.getByTestId('set-world-tags-save'));

        await waitFor(() => expect(mocks.saveWorldTags).toHaveBeenCalled());
        const input = mocks.saveWorldTags.mock.calls[0][0];
        expect(input.debugAllowed).toBe(true);
        expect(input.contentGore).toBe(true);
        expect(input.emoji).toBe(false);
        expect(input.authorTags).toBe('one,two');
        expect(input.propMovement).toBe(true);
    });

    it('shows the backend error and keeps the dialog open', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        mocks.saveWorldTags.mockRejectedValue(
            new Error('You do not own this world')
        );
        const { onOpenChange, onSaved } = renderDialog();

        await userEvent.click(screen.getByTestId('set-world-tags-save'));

        await waitFor(() =>
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: 'You do not own this world'
            })
        );
        expect(onOpenChange).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
    });

    it('locks the save action in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        renderDialog();

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();
        expect(screen.getByTestId('set-world-tags-save')).toHaveProperty(
            'disabled',
            true
        );

        await userEvent.click(screen.getByTestId('set-world-tags-save'));

        expect(mocks.saveWorldTags).not.toHaveBeenCalled();
    });

    it('unlocks the save action once an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        renderDialog();

        expect(screen.getByTestId('set-world-tags-save')).toHaveProperty(
            'disabled',
            false
        );
    });
});
