// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    within
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { InventoryItemRecord } from '@/repositories/vrchatMediaRepository';
import { useFavoriteStore } from '@/state/favoriteStore';

import {
    UserDialogHeaderSection,
    type UserHeaderCommands,
    type UserHeaderModel
} from './UserDialogHeaderSection';

let notifyResize: (() => void) | null = null;

class ResizeObserverMock {
    constructor(callback: ResizeObserverCallback) {
        notifyResize = () => callback([], this as unknown as ResizeObserver);
    }

    observe() {}
    unobserve() {}
    disconnect() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

afterEach(cleanup);

const nameplateEffect: InventoryItemRecord = {
    id: 'invt_nameplate',
    metadata: {
        assets: [
            {
                type: 'base',
                url: 'https://example.test/nameplate.webp'
            }
        ]
    }
};

const iconFrame: InventoryItemRecord = {
    id: 'invt_frame',
    metadata: {
        assets: [
            {
                type: 'base',
                url: 'https://example.test/frame.webp'
            }
        ]
    }
};

const profileEffect: InventoryItemRecord = {
    id: 'invt_profile',
    metadata: {
        assets: [
            {
                type: 'base',
                url: 'https://example.test/profile-effect.webp'
            }
        ]
    }
};

function createHeaderModel(effect?: InventoryItemRecord): UserHeaderModel {
    return {
        actionStatus: 'idle',
        appearanceVisibility: {
            profileBackground: true,
            avatarFrame: true,
            profileEffect: true,
            nameplateEffect: true
        },
        bioLinks: [],
        avatarOverrideState: {
            hideAvatar: false,
            showAvatar: false
        },
        bannerColor: '',
        bannerFallbackUrl: '',
        canInviteFromCurrentLocation: false,
        currentAvatarTarget: '',
        currentUserAccountStanding: '',
        currentUserBoopingEnabled: false,
        detail: '',
        extendedModerationState: {
            interactOff: false,
            muteChat: false
        },
        fallbackAvatarTarget: '',
        friendNumberRemap: false,
        friendRequestState: {
            incoming: false,
            outgoing: false
        },
        imageUrl: '',
        isCurrentUser: true,
        isFriend: false,
        isWatched: false,
        watchStatus: 'ready',
        loadStatus: 'ready',
        moderationState: {
            block: false,
            mute: false
        },
        platform: {
            icon: null,
            label: 'PC'
        },
        PlatformIcon: null,
        previousDisplayNames: [],
        profile: {
            displayName: 'Map1en_',
            id: 'usr_test'
        },
        profileAppearance: effect ? { nameplateEffect: effect } : {},
        profileIconUrl: '',
        profileLanguages: [],
        profileTitle: 'Map1en_',
        recentDialogShortcut: () => null,
        statusDotClassName: '',
        statusStateText: '',
        username: '',
        userUrl: ''
    };
}

function createHeaderCommands(): UserHeaderCommands {
    const noop = () => undefined;

    return {
        onAvatarOverride: noop,
        onBoop: noop,
        onCopyDisplayName: noop,
        onCopyUserId: noop,
        onCopyUserUrl: noop,
        onCopyLink: noop,
        onOpenLink: noop,
        onEditMemo: noop,
        onEditSelfProfile: noop,
        onEditSelfStatus: noop,
        onExtendedModeration: noop,
        onFriendRequest: noop,
        onGroupModeration: noop,
        onImageClick: noop,
        onInvite: noop,
        onInviteMessage: noop,
        onInviteRequest: noop,
        onInviteRequestMessage: noop,
        onInviteToGroup: noop,
        onModeration: noop,
        onOpenDiscordProfile: noop,
        onOpenFallbackAvatar: noop,
        onOpenImagePreview: noop,
        onOpenUserIcon: noop,
        onOpenUserUrl: noop,
        onRefresh: noop,
        onReportUser: noop,
        onShowVrchatAccount: noop,
        onShowAvatarAuthor: noop,
        onShowInstanceHistory: noop,
        onToggleBadgeShowcased: noop,
        onToggleBadgeVisibility: noop,
        onToggleSelfAgeVerification: noop,
        onToggleSelfAvatarCopying: noop,
        onToggleSelfBooping: noop,
        onToggleSelfDiscordConnections: noop,
        onToggleSelfSharedConnections: noop,
        onToggleWatch: noop,
        onUnfriend: noop
    };
}

describe('UserDialogHeaderSection nameplate', () => {
    it('copies the current display name from the title', () => {
        const headerCommands = createHeaderCommands();
        headerCommands.onCopyDisplayName = vi.fn();

        render(
            <UserDialogHeaderSection
                headerModel={createHeaderModel()}
                headerCommands={headerCommands}
            />
        );

        const displayNameButton = screen.getByText('Map1en_').closest('button');
        expect(displayNameButton).not.toBeNull();
        fireEvent.click(displayNameButton as HTMLButtonElement);

        expect(headerCommands.onCopyDisplayName).toHaveBeenCalledOnce();
        expect(headerCommands.onCopyDisplayName).toHaveBeenCalledWith(
            'Map1en_'
        );
    });

    it('shrinks a long display name to the available width', () => {
        const headerModel = createHeaderModel();
        headerModel.profile.displayName = 'A very long display name';
        headerModel.profileTitle = 'A very long display name';

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        const displayName = screen.getByText('A very long display name');
        Object.defineProperty(displayName, 'clientWidth', {
            configurable: true,
            value: 150
        });
        Object.defineProperty(displayName, 'scrollWidth', {
            configurable: true,
            value: 180
        });

        act(() => notifyResize?.());

        expect(displayName.style.fontSize).toBe('15px');
    });
});

describe('UserDialogHeaderSection name readability', () => {
    const nameShadowClassName =
        'text-shadow-[0_1px_2px_rgba(0,0,0,0.55),0_0_3px_rgba(0,0,0,0.35)]';
    // 只有资料特效时，浅色主题下名字是深色字：改用浅色光晕，不用黑色阴影。
    const nameLightGlowClassName =
        'text-shadow-[0_1px_2px_rgba(255,255,255,0.75),0_0_3px_rgba(255,255,255,0.65)]';
    // 有名牌时：白字 + 贴字描边 + 多层深色阴影，没有任何整块衬底。
    const nameplateOutlineShadowClassName =
        'text-shadow-[0_0_1px_rgba(0,0,0,0.75),0_1px_2px_rgba(0,0,0,0.6),0_0_4px_rgba(0,0,0,0.45)]';
    const nameplateOutlineStrokeClassName =
        '[-webkit-text-stroke:0.06em_rgba(0,0,0,0.35)]';

    function renderHeader(headerModel: UserHeaderModel) {
        return render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );
    }

    function nameRow() {
        return screen.getByText('Map1en_').closest('[data-slot="card-title"]');
    }

    // 承载名字文字的元素：可复制时是名字按钮，否则是纯文本 span。
    // 阴影类名挂在这一层（浏览器默认样式给 <button> 设了 text-shadow: none，
    // 挂在名字行容器上继承不到按钮里的文字）。
    function nameText() {
        const text = screen.getByText('Map1en_');
        return text.closest('button') ?? text;
    }

    it('outlines the white name instead of covering the nameplate image', () => {
        const { container } = renderHeader(createHeaderModel(nameplateEffect));

        // 名牌图片照旧渲染；整块衬底已经没有了（以前那层左深右浅的渐变会把名牌
        // 左端自己的图案 / 高光盖掉一块）。
        const nameplateImage = container.querySelector(
            'img[src="https://example.test/nameplate.webp"]'
        );
        expect(nameplateImage).not.toBeNull();
        expect(
            container.querySelector('[data-nameplate-scrim="true"]')
        ).toBeNull();

        // 名字仍是白字，可读性靠贴字描边 + 深色阴影。
        const title = nameRow();
        expect(title?.className).toContain('text-white');
        expect(nameText().className).toContain(nameplateOutlineShadowClassName);
        expect(nameText().className).toContain(nameplateOutlineStrokeClassName);
        expect(nameText().className).toContain('[paint-order:stroke_fill]');
    });

    it('outlines the plain-text name when it cannot be copied', () => {
        const headerModel = createHeaderModel(nameplateEffect);
        headerModel.profile.displayName = '';
        headerModel.profile.username = '';

        renderHeader(headerModel);

        const name = screen.getByText('Map1en_');
        expect(name.tagName).toBe('SPAN');
        expect(name.className).toContain(nameplateOutlineShadowClassName);
        expect(name.className).toContain(nameplateOutlineStrokeClassName);
    });

    it('keeps the plain name untouched without any decoration', () => {
        const { container } = renderHeader(createHeaderModel());

        expect(
            container.querySelector('[data-nameplate-scrim="true"]')
        ).toBeNull();
        expect(nameText().className).not.toContain('text-shadow');
        expect(nameText().className).not.toContain('-webkit-text-stroke');
        expect(nameRow()?.className).not.toContain('text-white');
    });

    it('shadows the name when a profile effect covers it', () => {
        const headerModel = createHeaderModel();
        headerModel.profileAppearance.profileEffect = profileEffect;

        const { container } = renderHeader(headerModel);

        expect(
            container.querySelector(
                'img[src="https://example.test/profile-effect.webp"]'
            )
        ).not.toBeNull();
        // 资料特效不带衬底，只给名字加衬底效果：测试环境是浅色主题，名字是深色字，用浅色光晕。
        expect(
            container.querySelector('[data-nameplate-scrim="true"]')
        ).toBeNull();
        expect(nameText().className).toContain(nameLightGlowClassName);
        expect(nameText().className).not.toContain(nameShadowClassName);
    });

    it('leaves the name untouched when the decorations are hidden', () => {
        const headerModel = createHeaderModel(nameplateEffect);
        headerModel.profileAppearance.profileEffect = profileEffect;
        headerModel.appearanceVisibility.nameplateEffect = false;
        headerModel.appearanceVisibility.profileEffect = false;

        const { container } = renderHeader(headerModel);

        expect(
            container.querySelector('[data-nameplate-scrim="true"]')
        ).toBeNull();
        expect(nameText().className).not.toContain('text-shadow');
    });
});

describe('UserDialogHeaderSection identity lines', () => {
    it('puts the pronouns directly under the display name', () => {
        const headerModel = createHeaderModel();
        headerModel.pronounsText = 'she/her';

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        const pronouns = screen.getByText('she/her');
        expect(pronouns.className).toContain('font-mono');
        expect(pronouns.className).toContain('text-xs');
        expect(pronouns.className).toContain('text-muted-foreground');

        // 代词排在名字之后（名字正下方），不再落在属性 / 曾用名那一列。
        const nameButton = screen.getByText('Map1en_').closest('button');
        expect(nameButton).not.toBeNull();
        expect(
            Boolean(
                (nameButton as HTMLButtonElement).compareDocumentPosition(
                    pronouns
                ) & Node.DOCUMENT_POSITION_FOLLOWING
            )
        ).toBe(true);
    });

    it('shows the social status line with the status dot right after the name', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.pronounsText = 'she/her';
        headerModel.statusDotClassName = 'bg-status-online';
        headerModel.statusStateText = 'online / active';

        const { container } = render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        const pronouns = screen.getByText('she/her');
        const statusText = screen.getByText('online / active');
        expect(statusText).toBeTruthy();
        // 状态圆点复用传进来的 statusDotClassName，不新造一套颜色。
        expect(container.querySelector('.bg-status-online')).not.toBeNull();
        // 顺序：名字 → 代词 → 状态行。
        expect(
            Boolean(
                pronouns.compareDocumentPosition(statusText) &
                Node.DOCUMENT_POSITION_FOLLOWING
            )
        ).toBe(true);
    });

    it('prefers the status signature over the state text and keeps the state as tooltip', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.statusDotClassName = 'bg-status-online';
        headerModel.statusStateText = 'online / active';
        headerModel.profile.statusDescription = '在摸鱼';

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(screen.getAllByText('在摸鱼')).toHaveLength(1);
        expect(screen.queryByText('online / active')).toBeNull();
    });

    it('opens the status editor from the status line for the current user', () => {
        const headerModel = createHeaderModel();
        headerModel.statusDotClassName = 'bg-status-online';
        headerModel.statusStateText = 'online / active';
        const headerCommands = createHeaderCommands();
        headerCommands.onEditSelfStatus = vi.fn();

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={headerCommands}
            />
        );

        fireEvent.click(screen.getByText('online / active'));

        expect(headerCommands.onEditSelfStatus).toHaveBeenCalledOnce();
    });

    it('keeps the previous names in the identity row', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.previousDisplayNames = [
            { displayName: 'OldName', updated_at: '' }
        ];

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(screen.getByText('OldName')).toBeTruthy();
    });
});

describe('UserDialogHeaderSection facts', () => {
    it('lists bio links as rail rows', () => {
        const headerModel = createHeaderModel();
        headerModel.bioLinks = ['https://x.com/example'];

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(screen.getByText('x.com')).toBeTruthy();
    });

    it('keeps the account creation date out of the rail facts', () => {
        const headerModel = createHeaderModel();
        headerModel.profile.date_joined = '2022-04-30';

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(screen.queryByText('dialog.user.info.date_joined')).toBeNull();
        expect(screen.queryByText('dialog.user.info.id')).toBeNull();
        expect(screen.queryByText('dialog.user.info.url')).toBeNull();
    });
});

describe('UserDialogHeaderSection age verification', () => {
    it.each([
        ['18+', true],
        ['verified', false]
    ])(
        'shows the 18+ label only for adult verification (%s)',
        (ageVerificationStatus, showsAdultLabel) => {
            const headerModel = createHeaderModel();
            headerModel.profile.ageVerified = true;
            headerModel.profile.ageVerificationStatus = ageVerificationStatus;

            render(
                <UserDialogHeaderSection
                    headerModel={headerModel}
                    headerCommands={createHeaderCommands()}
                />
            );

            expect(Boolean(screen.queryByText('18+'))).toBe(showsAdultLabel);
        }
    );

    function ageVerificationToggle() {
        const label = screen.queryByText(
            'dialog.user.info.show_age_verification'
        );
        return label?.parentElement
            ? within(label.parentElement).getByRole('button')
            : null;
    }

    it.each([false, undefined])(
        'hides the own age verification toggle when ageVerified is %s',
        (ageVerified) => {
            const headerModel = createHeaderModel();
            headerModel.profile.ageVerified = ageVerified;
            headerModel.profile.ageVerificationStatus = '18+';

            render(
                <UserDialogHeaderSection
                    headerModel={headerModel}
                    headerCommands={createHeaderCommands()}
                />
            );

            expect(ageVerificationToggle()).toBeNull();
        }
    );

    it.each([
        ['18+', 'true'],
        ['hidden', 'false']
    ])(
        'shows the own age verification toggle for a verified user (%s)',
        (ageVerificationStatus, pressed) => {
            const headerModel = createHeaderModel();
            headerModel.profile.ageVerified = true;
            headerModel.profile.ageVerificationStatus = ageVerificationStatus;
            const headerCommands = createHeaderCommands();
            headerCommands.onToggleSelfAgeVerification = vi.fn();

            render(
                <UserDialogHeaderSection
                    headerModel={headerModel}
                    headerCommands={headerCommands}
                />
            );

            const toggle = ageVerificationToggle();
            expect(toggle?.getAttribute('aria-pressed')).toBe(pressed);
            fireEvent.click(toggle as HTMLButtonElement);
            expect(
                headerCommands.onToggleSelfAgeVerification
            ).toHaveBeenCalledOnce();
        }
    );
});

describe('UserDialogHeaderSection appearance visibility', () => {
    it('hides the profile background without changing the card structure', () => {
        const headerModel = createHeaderModel();
        headerModel.profile.backgroundType = 'gradient';
        headerModel.profile.backgroundGradientTop = '#ff0000';
        headerModel.profile.backgroundGradientBottom = '#0000ff';
        headerModel.appearanceVisibility.profileBackground = false;

        const { container } = render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );
        const card = container.querySelector<HTMLElement>('[data-slot="card"]');

        expect(card).not.toBeNull();
        // 背景图铺在整张资料页上（UserDialogTabbedView），卡片自身不带背景图。
        expect(card?.style.backgroundImage).toBe('');
        expect(card?.className).not.toContain('bg-transparent');
    });

    it('gives the header card the 80% card color when a page background is active', () => {
        const headerModel = createHeaderModel();
        headerModel.profile.backgroundType = 'gradient';
        headerModel.profile.backgroundGradientTop = '#ff0000';
        headerModel.profile.backgroundGradientBottom = '#0000ff';

        const { container } = render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );
        const card = container.querySelector<HTMLElement>('[data-slot="card"]');

        expect(card).not.toBeNull();
        expect(card?.style.backgroundImage).toBe('');
        expect(card?.className).toContain('bg-card/80');
        expect(card?.className).not.toContain('bg-transparent');
    });

    it('keeps the header card opaque without a decoration background', () => {
        const { container } = render(
            <UserDialogHeaderSection
                headerModel={createHeaderModel()}
                headerCommands={createHeaderCommands()}
            />
        );
        const card = container.querySelector<HTMLElement>('[data-slot="card"]');

        expect(card).not.toBeNull();
        expect(card?.className).not.toContain('bg-transparent');
    });

    it.each([
        ['avatar frame', 'avatarFrame', false, true],
        ['nameplate effect', 'nameplateEffect', true, false]
    ] as const)(
        'hides only the %s when its visibility is off',
        (_label, hiddenSlot, frameVisible, nameplateVisible) => {
            const headerModel = createHeaderModel(nameplateEffect);
            headerModel.profileAppearance.iconFrame = iconFrame;
            headerModel.profileIconUrl = 'https://example.test/icon.webp';
            headerModel.appearanceVisibility[hiddenSlot] = false;

            const { container } = render(
                <UserDialogHeaderSection
                    headerModel={headerModel}
                    headerCommands={createHeaderCommands()}
                />
            );

            expect(
                container.querySelector(
                    'img[src="https://example.test/frame.webp"]'
                ) !== null
            ).toBe(frameVisible);
            expect(
                container.querySelector(
                    'img[src="https://example.test/nameplate.webp"]'
                ) !== null
            ).toBe(nameplateVisible);
        }
    );

    it('hides the profile effect without hiding the nameplate effect', () => {
        const headerModel = createHeaderModel(nameplateEffect);
        headerModel.profileAppearance.profileEffect = profileEffect;
        headerModel.appearanceVisibility.profileEffect = false;

        const { container } = render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(
            container.querySelector(
                'img[src="https://example.test/profile-effect.webp"]'
            )
        ).toBeNull();
        expect(
            container.querySelector(
                'img[src="https://example.test/nameplate.webp"]'
            )
        ).not.toBeNull();
    });
});

describe('UserDialogHeaderSection friend number', () => {
    it('shows the stored friend number for a current friend', () => {
        const headerModel = createHeaderModel();
        headerModel.friendNumber = 42;
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(screen.getByText('#42')).toBeTruthy();
    });

    it('hides the stored friend number for a former friend', () => {
        const headerModel = createHeaderModel();
        headerModel.friendNumber = 42;
        headerModel.isCurrentUser = false;
        headerModel.isFriend = false;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(screen.queryByText('#42')).toBeNull();
    });
});

describe('UserDialogHeaderSection friend actions', () => {
    it('opens instance history before its rows have been loaded', async () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        const headerCommands = createHeaderCommands();
        headerCommands.onShowInstanceHistory = vi.fn();

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={headerCommands}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );

        const label = await screen.findByText(
            'dialog.user.actions.show_previous_instances'
        );
        fireEvent.click(label);

        expect(headerCommands.onShowInstanceHistory).toHaveBeenCalledOnce();
    });

    it('offers cancellation for an outgoing friend request', async () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.friendRequestState.outgoing = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );

        expect(
            await screen.findByText('dialog.user.actions.cancel_friend_request')
        ).toBeTruthy();
        expect(
            screen.queryByText('dialog.user.actions.send_friend_request')
        ).toBeNull();
    });

    it('marks unfriend as destructive', async () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );

        const label = await screen.findByText('dialog.user.actions.unfriend');
        expect(
            label
                .closest('[data-slot="dropdown-menu-item"]')
                ?.getAttribute('data-variant')
        ).toBe('destructive');
    });
});

describe('UserDialogHeaderSection watch action', () => {
    it('offers watching a user and forwards the toggle command', async () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        const headerCommands = createHeaderCommands();
        headerCommands.onToggleWatch = vi.fn();

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={headerCommands}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );

        const label = await screen.findByText('dialog.user.actions.watch');
        fireEvent.click(label);

        expect(headerCommands.onToggleWatch).toHaveBeenCalledOnce();
        expect(screen.queryByText('dialog.user.actions.unwatch')).toBeNull();
    });

    it('shows the unwatch label for a watched user', async () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isWatched = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );

        expect(
            await screen.findByText('dialog.user.actions.unwatch')
        ).toBeTruthy();
        expect(screen.queryByText('dialog.user.actions.watch')).toBeNull();
    });

    it('hides the watch action for the current user', async () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );

        expect(await screen.findByText('common.actions.refresh')).toBeTruthy();
        expect(screen.queryByText('dialog.user.actions.watch')).toBeNull();
    });

    it('hides the watch action for friends', async () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );

        expect(
            await screen.findByText('dialog.user.actions.unfriend')
        ).toBeTruthy();
        expect(screen.queryByText('dialog.user.actions.watch')).toBeNull();
        expect(screen.queryByText('dialog.user.actions.unwatch')).toBeNull();
    });

    it('disables the watch action until the watched list is ready', async () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.watchStatus = 'loading';

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );

        const label = await screen.findByText('dialog.user.actions.watch');
        expect(
            label
                .closest('[data-slot="dropdown-menu-item"]')
                ?.hasAttribute('data-disabled')
        ).toBe(true);
    });
});

describe('UserDialogHeaderSection incoming friend request', () => {
    it('accepts and declines from the header banner', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.friendRequestState.incoming = true;
        const headerCommands = createHeaderCommands();
        headerCommands.onFriendRequest = vi.fn();

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={headerCommands}
            />
        );

        const banner = screen.getByRole('group', {
            name: 'dialog.user.friend_request.incoming_banner'
        });
        fireEvent.click(
            within(banner).getByRole('button', {
                name: 'common.actions.accept'
            })
        );
        fireEvent.click(
            within(banner).getByRole('button', {
                name: 'common.actions.decline'
            })
        );

        expect(headerCommands.onFriendRequest).toHaveBeenNthCalledWith(
            1,
            'accept'
        );
        expect(headerCommands.onFriendRequest).toHaveBeenNthCalledWith(
            2,
            'decline'
        );
    });

    it('disables the banner actions while another action runs', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.friendRequestState.incoming = true;
        headerModel.actionStatus = 'friend-request:accept';

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        const banner = screen.getByRole('group', {
            name: 'dialog.user.friend_request.incoming_banner'
        });
        expect(
            within(banner)
                .getByRole('button', { name: 'common.actions.accept' })
                .hasAttribute('disabled')
        ).toBe(true);
    });
});

describe('UserDialogHeaderSection relationship', () => {
    it('labels moderation states with text next to the header', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;
        headerModel.moderationState.mute = true;
        headerModel.extendedModerationState.muteChat = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(
            screen.getByText('dialog.user.relationship.friend')
        ).toBeTruthy();
        expect(screen.getByText('dialog.user.label.muted')).toBeTruthy();
        expect(
            screen.getByText('dialog.user.relationship.chatbox_muted')
        ).toBeTruthy();
    });

    it('shows the watched flag as plain icon + text with a quiet colour', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isWatched = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        const watchedFlag = screen
            .getByText('dialog.user.relationship.watched')
            .closest('[data-relationship-badge="watched"]');
        expect(watchedFlag).not.toBeNull();
        expect(watchedFlag?.className).toContain('inline-flex');
        expect(watchedFlag?.className).toContain('text-muted-foreground');
        // 纯样式：不套徽标框。
        expect(watchedFlag?.closest('[data-slot="badge"]')).toBeNull();
        expect(
            watchedFlag?.querySelector('svg')?.getAttribute('class')
        ).toContain('size-3.5');
    });

    it('prefers the friend badge over watched for friends', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;
        headerModel.isWatched = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(
            screen.getByText('dialog.user.relationship.friend')
        ).toBeTruthy();
        expect(
            screen.queryByText('dialog.user.relationship.watched')
        ).toBeNull();
    });
});

describe('UserDialogHeaderSection header flags', () => {
    function renderFlags(headerModel: UserHeaderModel) {
        return render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );
    }

    it('renders every status flag as plain icon + text without a badge frame', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;
        headerModel.moderationState.block = true;
        headerModel.moderationState.mute = true;
        headerModel.avatarOverrideState.hideAvatar = true;
        headerModel.extendedModerationState.interactOff = true;
        headerModel.extendedModerationState.muteChat = true;
        headerModel.profile.$isTroll = true;
        headerModel.profile.$isProbableTroll = true;
        headerModel.profile.$isModerator = true;
        headerModel.profile.$customTag = 'Tag';
        headerModel.profile.$customTagColour = '#00ff00';

        renderFlags(headerModel);

        const labels = [
            'dialog.user.relationship.friend',
            'dialog.user.error.blocked',
            'dialog.user.label.muted',
            'dialog.user.relationship.avatar_hidden',
            'dialog.user.relationship.interaction_off',
            'dialog.user.relationship.chatbox_muted',
            'view.settings.appearance.user_colors.trust_levels.nuisance',
            'view.favorite.avatars.almost_nuisance',
            'dialog.user.label.moderator',
            'Tag'
        ];

        for (const label of labels) {
            const item = screen.getByText(label);
            expect(item.tagName).toBe('SPAN');
            expect(item.className).toContain('inline-flex');
            // 图标槽与资料头其它行一致：16px 槽 + 8px 间距，文字左边界对齐。
            expect(item.className).toContain('gap-2');
            expect(item.closest('[data-slot="badge"]')).toBeNull();
            expect(item.querySelector('[data-slot="badge"]')).toBeNull();
            expect(item.querySelector('svg')?.getAttribute('class')).toContain(
                'size-3.5'
            );
            expect(item.firstElementChild?.className).toContain('size-4');
        }

        // 语义颜色：弱化灰 / 提醒琥珀 / 负面红。
        expect(
            screen.getByText('dialog.user.relationship.friend').className
        ).toContain('text-muted-foreground');
        expect(
            screen.getByText('dialog.user.relationship.avatar_hidden').className
        ).toContain('text-amber-400');
        expect(
            screen.getByText('dialog.user.relationship.interaction_off')
                .className
        ).toContain('text-amber-400');
        expect(
            screen.getByText('dialog.user.relationship.chatbox_muted').className
        ).toContain('text-amber-400');
        expect(
            screen.getByText('dialog.user.error.blocked').className
        ).toContain('text-destructive');
        expect(screen.getByText('dialog.user.label.muted').className).toContain(
            'text-destructive'
        );

        // 老版口径：捣乱者 / 疑似捣乱者走 x-tag-troll，管理员走 x-tag-vip（设置里的信誉配色）。
        const trollColor = 'rgb(120, 47, 47)';
        expect(
            screen.getByText(
                'view.settings.appearance.user_colors.trust_levels.nuisance'
            ).style.color
        ).toBe(trollColor);
        expect(
            screen.getByText('view.favorite.avatars.almost_nuisance').style
                .color
        ).toBe(trollColor);
        expect(
            screen.getByText('dialog.user.label.moderator').style.color
        ).toBe('rgb(255, 38, 38)');

        // 自定义标签走 $customTagColour。
        expect(screen.getByText('Tag').style.color).toBe('rgb(0, 255, 0)');
    });

    it('keeps the relationship flag lookup attribute for every key', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;
        headerModel.moderationState.mute = true;

        renderFlags(headerModel);

        expect(
            document.querySelector('[data-relationship-badge="friend"]')
        ).not.toBeNull();
        expect(
            document.querySelector('[data-relationship-badge="muted"]')
        ).not.toBeNull();
    });

    it('falls back to a quiet colour for a custom tag without a colour', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.profile.$customTag = 'Tag';

        renderFlags(headerModel);

        const item = screen.getByText('Tag');
        expect(item.className).toContain('text-muted-foreground');
        expect(item.style.color).toBe('');
    });

    it('renders the favorite flag as plain icon + text when the friend is favorited', async () => {
        useFavoriteStore.setState({
            localFriendFavoriteGroups: [
                { id: 1, kind: 'friend', name: 'Local', shared: false }
            ],
            localFriendFavorites: { '1': ['usr_test'] },
            loadStatus: 'ready'
        });

        try {
            const headerModel = createHeaderModel();
            headerModel.isCurrentUser = false;
            headerModel.isFriend = true;

            renderFlags(headerModel);

            const trigger = screen.getByTitle('Local');
            expect(trigger.className).toContain('inline-flex');
            expect(trigger.className).toContain('text-muted-foreground');
            expect(trigger.closest('[data-slot="badge"]')).toBeNull();
            expect(
                trigger.querySelector('svg')?.getAttribute('class')
            ).toContain('size-3.5');

            // 菜单行为保持不变：点开仍然是收藏分组菜单。
            fireEvent.click(trigger);
            expect(
                await screen.findByText('view.favorite.worlds.new_group')
            ).toBeTruthy();
        } finally {
            useFavoriteStore.setState({
                localFriendFavoriteGroups: [],
                localFriendFavorites: {},
                loadStatus: 'idle'
            });
        }
    });
});

describe('UserDialogHeaderSection account standing', () => {
    function actionMenuIndicator() {
        return screen
            .getByRole('button', { name: 'common.actions.more_actions' })
            .querySelector('span.bg-primary');
    }

    it('opens account standing from the own action menu', async () => {
        const headerCommands = createHeaderCommands();
        headerCommands.onShowVrchatAccount = vi.fn();

        render(
            <UserDialogHeaderSection
                headerModel={createHeaderModel()}
                headerCommands={headerCommands}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.more_actions' })
        );
        fireEvent.click(
            await screen.findByText('dialog.user.actions.vrchat_account')
        );

        expect(headerCommands.onShowVrchatAccount).toHaveBeenCalledOnce();
    });

    it('marks the action menu only when the own standing is not good', () => {
        const headerModel = createHeaderModel();
        headerModel.currentUserAccountStanding = 'good';
        const { rerender } = render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );
        expect(actionMenuIndicator()).toBeNull();

        rerender(
            <UserDialogHeaderSection
                headerModel={{
                    ...headerModel,
                    currentUserAccountStanding: 'restricted'
                }}
                headerCommands={createHeaderCommands()}
            />
        );
        expect(actionMenuIndicator()).not.toBeNull();

        rerender(
            <UserDialogHeaderSection
                headerModel={{
                    ...headerModel,
                    currentUserAccountStanding: 'restricted',
                    isCurrentUser: false
                }}
                headerCommands={createHeaderCommands()}
            />
        );
        expect(actionMenuIndicator()).toBeNull();
    });
});

describe('UserDialogHeaderSection creator badge', () => {
    it('shows the economy creator fact when the profile provides it', () => {
        const headerModel = createHeaderModel();
        headerModel.profile.isEconomyCreator = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(
            screen.getByText('dialog.user.label.economy_creator')
        ).toBeTruthy();
    });

    it('hides the economy creator fact when the profile omits it', () => {
        render(
            <UserDialogHeaderSection
                headerModel={createHeaderModel()}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(
            screen.queryByText('dialog.user.label.economy_creator')
        ).toBeNull();
    });
});

describe('UserDialogHeaderSection header attributes', () => {
    it('renders every attribute as plain icon + text with only a font colour', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;
        headerModel.friendNumber = 42;
        headerModel.profile.$trustLevel = 'Trusted User';
        headerModel.profile.ageVerified = true;
        headerModel.profile.ageVerificationStatus = '18+';
        headerModel.profile.isEconomyCreator = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        const items = [
            screen.getByText(
                'view.settings.appearance.user_colors.trust_levels.trusted_user'
            ),
            screen.getByText('18+'),
            screen.getByText('dialog.user.label.economy_creator'),
            screen.getByText('PC'),
            screen.getByText('#42')
        ];

        for (const item of items) {
            expect(item.tagName).toBe('SPAN');
            expect(item.className).toContain('inline-flex');
            expect(item.className).toContain('gap-1');
            // 纯样式：不套描边徽标框，也不在徽标框里。
            expect(item.querySelector('[data-slot="badge"]')).toBeNull();
            expect(item.closest('[data-slot="badge"]')).toBeNull();
        }

        // 图标统一 size-3.5（平台项在测试模型里没有图标）。
        for (const item of [items[0], items[1], items[2], items[4]]) {
            expect(item.querySelector('svg')?.getAttribute('class')).toContain(
                'size-3.5'
            );
        }

        // 只用字体颜色区分。
        expect(items[0].style.color).not.toBe('');
        expect(items[0].style.borderColor).toBe('');
        expect(items[1].className).toContain('text-[#3b82f6]');
        expect(items[2].className).toContain('text-[#3b82f6]');
        expect(items[3].className).toContain('text-platform-pc');
        expect(items[4].className).toContain('text-amber-400');
    });
});

describe('UserDialogHeaderSection secondary account friend', () => {
    it('renders the signature and badges of a non-active account friend', () => {
        const headerModel = createHeaderModel();
        // 副账号好友的资料卡：合并名册合成的行提供初始值（签名 / 徽章），
        // 按需拉取还没回来或失败时也要能显示出来。
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;
        headerModel.profile = {
            id: 'usr_friend',
            displayName: 'Friend',
            $secondaryRosterRow: true,
            statusDescription: '在摸鱼',
            badges: [{ id: 'bdg_1', badgeName: 'Early Adopter' }]
        };
        headerModel.profileTitle = 'Friend';

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(screen.getByText('在摸鱼')).toBeTruthy();
        expect(screen.getByText('Early Adopter')).toBeTruthy();
    });

    it('renders no signature block when the row carries none', () => {
        const headerModel = createHeaderModel();
        headerModel.isCurrentUser = false;
        headerModel.isFriend = true;
        headerModel.profile = {
            id: 'usr_friend',
            displayName: 'Friend',
            $secondaryRosterRow: true
        };
        headerModel.profileTitle = 'Friend';

        const { container } = render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        // 缺签名不显示占位块：签名行（whitespace-pre-wrap 容器）整个不渲染。
        expect(container.querySelector('.whitespace-pre-wrap')).toBeNull();
    });
});

describe('UserDialogHeaderSection online duration', () => {
    it('says "at least" when the online start is only a lower bound', () => {
        const headerModel = createHeaderModel();
        headerModel.estimatedOnlineDurationMs = 3_600_000;
        headerModel.onlineSinceLowerBound = true;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(
            screen.getByText('dialog.user.info.estimated_online_for_at_least')
        ).toBeTruthy();
        expect(
            screen.queryByText('dialog.user.info.estimated_online_for')
        ).toBeNull();
    });

    it('keeps the plain wording for an exact online start', () => {
        const headerModel = createHeaderModel();
        headerModel.estimatedOnlineDurationMs = 3_600_000;

        render(
            <UserDialogHeaderSection
                headerModel={headerModel}
                headerCommands={createHeaderCommands()}
            />
        );

        expect(
            screen.getByText('dialog.user.info.estimated_online_for')
        ).toBeTruthy();
        expect(
            screen.queryByText('dialog.user.info.estimated_online_for_at_least')
        ).toBeNull();
    });
});
