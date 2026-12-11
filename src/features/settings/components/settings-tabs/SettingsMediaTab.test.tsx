// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ChildrenProps = { children?: ReactNode };

const mocks = vi.hoisted(() => ({
    getBool: vi.fn(),
    setBool: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: mocks.getBool,
        setBool: mocks.setBool
    }
}));

vi.mock('../SettingsViewParts', () => ({
    SettingsTabContent: ({ children }: ChildrenProps) => <div>{children}</div>
}));

vi.mock('../SettingsField', () => ({
    Field: ({
        children,
        label,
        settingId
    }: ChildrenProps & { label?: ReactNode; settingId?: string }) => (
        <section data-setting-id={settingId}>
            <span>{label}</span>
            {children}
        </section>
    )
}));

vi.mock('../../SettingsPageStateContext', () => ({
    useSettingsPageSection: () => ({
        onScreenshotHelperChange: vi.fn(),
        onScreenshotHelperModifyFilenameChange: vi.fn(),
        onScreenshotHelperCopyToClipboardChange: vi.fn(),
        onDeleteAllScreenshotMetadata: vi.fn(),
        onOpenUgcPhotosFolder: vi.fn(),
        onOpenUgcFolderSelector: vi.fn(),
        onResetUgcFolder: vi.fn(),
        onSaveInstancePrintsChange: vi.fn(),
        onCropInstancePrintsChange: vi.fn(),
        onAutoDeleteOldPrintsChange: vi.fn(),
        onAutoDeletePrintsLimitChange: vi.fn(),
        onAutoDeletePrintsLimitBlur: vi.fn(),
        onSaveInstanceStickersChange: vi.fn(),
        onSaveInstanceEmojiChange: vi.fn()
    })
}));

import { SettingsMediaTab } from './SettingsMediaTab';

describe('SettingsMediaTab VRC emoji/sticker toggles', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(false);
        mocks.setBool.mockResolvedValue(null);
    });

    afterEach(cleanup);

    it('writes the emoji and sticker visibility preferences back to config', async () => {
        const { container } = render(<SettingsMediaTab />);

        await waitFor(() =>
            expect(mocks.getBool).toHaveBeenCalledWith(
                'VRCX_showVrcEmojis',
                false
            )
        );

        const emojiSwitch = container.querySelector(
            '[data-setting-id="media.emoji.show-vrc-emojis"] [role="switch"]'
        );
        const stickerSwitch = container.querySelector(
            '[data-setting-id="media.stickers.show-vrc-stickers"] [role="switch"]'
        );
        expect(emojiSwitch).toBeTruthy();
        expect(stickerSwitch).toBeTruthy();

        fireEvent.click(emojiSwitch!);
        fireEvent.click(stickerSwitch!);

        expect(mocks.setBool).toHaveBeenCalledWith('VRCX_showVrcEmojis', true);
        expect(mocks.setBool).toHaveBeenCalledWith(
            'VRCX_showVrcStickers',
            true
        );
    });
});
