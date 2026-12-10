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
    appVrchatInfoPushGet: vi.fn()
}));

const mocks = vi.hoisted(() => ({
    actingUserId: undefined as string | undefined,
    openExternalLink: vi.fn(),
    openImagePreview: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/features/tools/useActingUserId', () => ({
    useActingUserId: () => mocks.actingUserId
}));

vi.mock('@/components/layout/ToolPageHeader', () => ({
    ToolPageHeader: ({ toolKey }: { toolKey: string }) => (
        <div data-testid="tool-header">{toolKey}</div>
    )
}));

vi.mock('@/lib/dateTime', () => ({
    formatDateFilter: (value: unknown) => `date:${String(value ?? '')}`
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: (
        selector: (state: { openImagePreview: unknown }) => unknown
    ) => selector({ openImagePreview: mocks.openImagePreview })
}));

import { InfoPushPage } from './InfoPushPage';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const articleEntry = {
    id: 'ip_article',
    type: 'HelpArticle',
    tags: ['help-article'],
    isEnabled: true,
    startDate: '2026-05-01T00:00:00.000Z',
    endDate: '2026-06-01T00:00:00.000Z',
    requireClientTags: ['client-a'],
    data: {
        name: { fallback: 'How to fly' },
        description: { fallback: 'A short description' },
        thumbnailImageUrl: 'https://img/thumb.png',
        domainList: [{ domain: 'vrchat.com' }],
        onPressed: {
            command: 'OpenHelpArticle',
            parameters: ['ip_banner']
        },
        article: {
            content: [
                { text: '<size=20><b>Heading</b></size>' },
                { text: 'Body <i>text</i>' },
                { imageUrl: 'https://img/body.png' },
                { videoUrl: 'https://video/1' }
            ],
            moreInfoLinks: [
                {
                    command: 'OpenURL',
                    parameters: ['https://a'],
                    name: 'Site A'
                }
            ],
            embeddedLinkData: [{ command: 'Unknown', parameters: ['x'] }]
        }
    }
};

const bannerEntry = {
    id: 'ip_banner',
    type: 'Banner',
    tags: ['quick-menu-banner'],
    isEnabled: false,
    createdAt: '2026-04-01T00:00:00.000Z',
    data: {
        title: 'Banner title',
        imageUrl: 'https://img/banner.png',
        onPressed: { command: 'OpenURL', parameters: ['https://banner'] }
    }
};

describe('InfoPushPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.actingUserId = undefined;
        commandMocks.appVrchatInfoPushGet.mockResolvedValue(
            okResponse([articleEntry, bannerEntry])
        );
    });

    afterEach(() => {
        cleanup();
    });

    async function renderPage() {
        render(<InfoPushPage />);
        await screen.findByText('How to fly');
    }

    it('loads with the legacy query as the session account and lists categories', async () => {
        await renderPage();

        expect(commandMocks.appVrchatInfoPushGet).toHaveBeenCalledWith(
            {
                params: {
                    require: ['user-all'],
                    include: [
                        'help-article',
                        'quick-menu-banner',
                        'loading-screen-banners'
                    ]
                }
            },
            null
        );
        expect(screen.getByTestId('tool-header').textContent).toBe('info-push');
        expect(
            screen.getByRole('button', {
                name: 'dialog.info_push.categories.help-article (1)'
            })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', {
                name: 'dialog.info_push.categories.quick-menu-banner (1)'
            })
        ).toBeTruthy();
        expect(screen.queryByText('dialog.info_push.disabled')).toBeNull();
        expect(screen.getByText('A short description')).toBeTruthy();
        expect(screen.getByText('client-a')).toBeTruthy();
    });

    it('reads as the focused account when one is focused', async () => {
        mocks.actingUserId = 'usr_other';

        await renderPage();

        expect(commandMocks.appVrchatInfoPushGet).toHaveBeenCalledWith(
            expect.anything(),
            'usr_other'
        );
    });

    it('renders banner categories as full-width images with the action button', async () => {
        await renderPage();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'dialog.info_push.categories.quick-menu-banner (1)'
            })
        );

        const bannerImage = await screen.findByAltText('Banner title');
        expect(bannerImage.getAttribute('src')).toBe('https://img/banner.png');
        expect(screen.queryByText('How to fly')).toBeNull();
        expect(
            screen.getByRole('button', {
                name: 'dialog.info_push.open_link'
            })
        ).toBeTruthy();

        fireEvent.click(bannerImage);
        expect(mocks.openImagePreview).toHaveBeenCalledWith({
            url: 'https://img/banner.png',
            title: 'Banner title'
        });

        fireEvent.click(
            screen.getByRole('button', {
                name: 'dialog.info_push.open_link'
            })
        );
        expect(mocks.openExternalLink).toHaveBeenCalledWith('https://banner');
    });

    it('expands a row into article blocks, domains and links', async () => {
        await renderPage();

        fireEvent.click(screen.getByText('How to fly'));

        expect(await screen.findByText('Heading')).toBeTruthy();
        expect(screen.getByText('Body text')).toBeTruthy();
        expect(
            screen
                .getAllByAltText('How to fly')
                .map((image) => image.getAttribute('src'))
        ).toContain('https://img/body.png');
        expect(
            screen.getByRole('button', {
                name: 'dialog.info_push.open_video'
            })
        ).toBeTruthy();
        expect(screen.getByText('vrchat.com')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Site A' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Unknown' })).toHaveProperty(
            'disabled',
            true
        );

        fireEvent.click(screen.getByRole('button', { name: 'Site A' }));
        expect(mocks.openExternalLink).toHaveBeenCalledWith('https://a');

        fireEvent.click(
            screen.getByRole('button', {
                name: 'dialog.info_push.open_video'
            })
        );
        expect(mocks.openExternalLink).toHaveBeenCalledWith('https://video/1');
    });

    it('jumps to the linked help article category and expands it', async () => {
        await renderPage();

        // 条目里的 OpenHelpArticle 动作（目标 = 横幅分类里的条目）→ 切分类 + 展开。
        fireEvent.click(screen.getByRole('button', { name: 'Banner title' }));

        await waitFor(() => {
            expect(screen.getByAltText('Banner title')).toBeTruthy();
        });
        expect(screen.queryByText('How to fly')).toBeNull();
    });

    it('shows the empty state for an empty list', async () => {
        commandMocks.appVrchatInfoPushGet.mockResolvedValue(okResponse([]));

        render(<InfoPushPage />);

        expect(await screen.findByText('common.no_data')).toBeTruthy();
    });

    it('shows the error state and retries', async () => {
        commandMocks.appVrchatInfoPushGet.mockResolvedValueOnce({
            status: 500,
            data: JSON.stringify({ error: { message: 'boom' } })
        });

        render(<InfoPushPage />);

        expect(
            await screen.findByText('dialog.info_push.failed_to_load')
        ).toBeTruthy();
        expect(screen.getByText('boom')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'common.action.retry' })
        );

        expect(await screen.findByText('How to fly')).toBeTruthy();
        expect(commandMocks.appVrchatInfoPushGet).toHaveBeenCalledTimes(2);
    });

    it('reloads from the refresh button', async () => {
        await renderPage();

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.refresh' })
        );

        await waitFor(() => {
            expect(commandMocks.appVrchatInfoPushGet).toHaveBeenCalledTimes(2);
        });
    });
});
