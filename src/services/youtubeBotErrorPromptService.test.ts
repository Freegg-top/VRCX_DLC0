import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getBool: vi.fn(),
    confirm: vi.fn(),
    openExternalLink: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: { getBool: mocks.getBool }
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: { getState: () => ({ confirm: mocks.confirm }) }
}));

import {
    handleYoutubeBotErrorRow,
    isYoutubeBotErrorRow,
    resetYoutubeBotErrorPromptState
} from './youtubeBotErrorPromptService';

const botErrorRow = [
    'output_log.txt',
    '2026-11-10 00:00:00',
    'event',
    'VideoError: Sign in to confirm you are not a bot'
];

describe('isYoutubeBotErrorRow', () => {
    it('matches only video errors about the YouTube bot check', () => {
        expect(isYoutubeBotErrorRow(botErrorRow)).toBe(true);
        expect(
            isYoutubeBotErrorRow([
                'output_log.txt',
                '2026-11-10 00:00:00',
                'event',
                'VideoError: HTTP 403 Forbidden'
            ])
        ).toBe(false);
        expect(
            isYoutubeBotErrorRow([
                'output_log.txt',
                '2026-11-10 00:00:00',
                'video-play',
                'https://example.test/watch'
            ])
        ).toBe(false);
    });
});

describe('handleYoutubeBotErrorRow', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetYoutubeBotErrorPromptState();
        mocks.getBool.mockResolvedValue(false);
        mocks.confirm.mockResolvedValue({ ok: true, reason: 'ok' });
    });

    it('prompts once and opens the VRCVideoCacher store page on confirm', async () => {
        await handleYoutubeBotErrorRow(botErrorRow);

        expect(mocks.getBool).toHaveBeenCalledWith(
            'VRCX_hideYoutubeBotErrorPrompt',
            false
        );
        expect(mocks.confirm).toHaveBeenCalledTimes(1);
        expect(mocks.openExternalLink).toHaveBeenCalledWith(
            'https://store.steampowered.com/app/4296960'
        );

        await handleYoutubeBotErrorRow(botErrorRow);
        expect(mocks.confirm).toHaveBeenCalledTimes(1);
    });

    it('stays silent when the preference hides the prompt', async () => {
        mocks.getBool.mockResolvedValue(true);

        await handleYoutubeBotErrorRow(botErrorRow);

        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(mocks.openExternalLink).not.toHaveBeenCalled();
    });

    it('ignores unrelated game log rows', async () => {
        await handleYoutubeBotErrorRow([
            'output_log.txt',
            '2026-11-10 00:00:00',
            'event',
            'VideoError: Attempted to play an untrusted URL'
        ]);

        expect(mocks.getBool).not.toHaveBeenCalled();
        expect(mocks.confirm).not.toHaveBeenCalled();
    });
});
