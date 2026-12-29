import type { PropsWithChildren, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InstancePopulation } from './instancePopulationStore';

vi.mock('@/components/friends/FriendInstanceTimer', () => ({
    FriendInstanceTimer: () => <span data-instance-timer />,
    FriendLocationTimer: ({
        location,
        userId
    }: {
        location: string;
        userId: string;
    }) => <span data-location={location} data-user-id={userId} />
}));

vi.mock('@/components/user-hover-card/UserHoverCard', () => ({
    UserHoverCard: ({ children }: PropsWithChildren) => children
}));

const { populationMock } = vi.hoisted(() => ({
    populationMock: vi.fn<
        (
            worldId: string,
            instanceId: string,
            enabled: boolean
        ) => InstancePopulation | null
    >(() => null)
}));

vi.mock('./instancePopulationStore', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('./instancePopulationStore')>();
    return { ...actual, useInstancePopulation: populationMock };
});

vi.mock('./SidebarUserRowContent', () => ({
    SidebarUserRowContent: ({
        avatarFrame,
        subline,
        statusDotClassName,
        trailing
    }: {
        avatarFrame?: ReactNode;
        subline?: ReactNode;
        statusDotClassName?: string;
        trailing?: ReactNode;
    }) => (
        <>
            <div data-status-dot={statusDotClassName}>
                {avatarFrame}
                {subline}
            </div>
            <span data-trailing>{trailing}</span>
        </>
    )
}));

vi.mock('@/components/ProfileDecorations', () => ({
    ProfileAvatarFrame: ({
        templateId,
        active
    }: {
        templateId: string;
        active: boolean;
    }) => <span data-avatar-frame={templateId} data-active={active} />,
    ProfileNameplate: ({
        templateId,
        active
    }: {
        templateId: string;
        active: boolean;
    }) => <span data-nameplate={templateId} data-active={active} />,
    useDecorationHover: () => ({ active: false, hoverProps: {} }),
    useUnobscuredDecorationActive: (active: boolean) => active
}));

vi.mock('@/ui/shadcn/context-menu', () => ({
    ContextMenu: ({ children }: PropsWithChildren) => children,
    ContextMenuCheckboxItem: () => null,
    ContextMenuContent: () => null,
    ContextMenuGroup: () => null,
    ContextMenuItem: () => null,
    ContextMenuSeparator: () => null,
    ContextMenuSub: () => null,
    ContextMenuSubContent: () => null,
    ContextMenuSubTrigger: () => null,
    ContextMenuTrigger: ({ render }: { render: ReactNode }) => render
}));

vi.mock('./FriendsSidebarActionItems', () => ({
    CurrentUserActionItems: () => null,
    FriendActionItems: () => null
}));

import {
    activePresence,
    offlinePresence,
    onlinePresence,
    pendingPresence,
    travelingPresence
} from '@/test/presenceFixtures';

import { FriendRow } from './FriendsSidebarFriendRow';

/** 被 mock 的行内容容器：只有头像框与 subline 两个子节点。 */
function rowContentInnerHtml(html: string) {
    return html.match(/<div data-status-dot="[^"]*">([\s\S]*?)<\/div>/)?.[1];
}

describe('FriendsSidebarFriendRow subline', () => {
    it('shows the friend signature when the row has no location to show', () => {
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_b',
                    displayName: 'B',
                    statusDescription: '在摸鱼',
                    $presence: offlinePresence
                }}
            />
        );

        expect(html).toContain('在摸鱼');
    });

    it('renders no subline at all when the row has no signature', () => {
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_b',
                    displayName: 'B',
                    $presence: offlinePresence
                }}
            />
        );

        // 缺签名不显示占位：行内容容器里什么都不渲染。
        expect(rowContentInnerHtml(html)).toBe('');
    });

    it('keeps the location subline ahead of the signature for an online friend', () => {
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_b',
                    displayName: 'B',
                    statusDescription: '在摸鱼',
                    $presence: onlinePresence('wrld_friend:123')
                }}
            />
        );

        // 与活跃账号好友同一套优先级：在实例里显示位置，签名让位。
        expect(html).not.toContain('在摸鱼');
    });
});

describe('FriendsSidebarFriendRow instance timer', () => {
    it('times a remote friend in a grouped instance by that instance location', () => {
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_a',
                    displayName: 'usr_a',
                    state: 'online',
                    location: 'wrld_friends:1'
                }}
                rowModel={{
                    isGroupByInstance: true,
                    instanceLocation: 'wrld_friends:1'
                }}
            />
        );

        expect(html).toContain('data-user-id="usr_a"');
        expect(html).toContain('data-location="wrld_friends:1"');
    });

    it('shows the status dot for the current user even though VRChat marks the self record as not a friend', () => {
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_self',
                    displayName: 'Self',
                    status: 'active',
                    isFriend: false,
                    $presence: activePresence()
                }}
                rowModel={{ isCurrentUser: true }}
            />
        );

        expect(html).toContain('data-status-dot="user-status-indicator');
    });
});

describe('FriendsSidebarFriendRow profile decorations', () => {
    const friend = {
        id: 'usr_a',
        displayName: 'Friend',
        iconFrame: 'invt_frame',
        nameplateEffect: 'invt_plate'
    };

    it('renders the avatar frame and nameplate independently when enabled', () => {
        const frameOnly = renderToStaticMarkup(
            <FriendRow friend={friend} appearance={{ showAvatarFrame: true }} />
        );
        const nameplateOnly = renderToStaticMarkup(
            <FriendRow friend={friend} appearance={{ showNameplate: true }} />
        );

        expect(frameOnly).toContain('data-avatar-frame="invt_frame"');
        expect(frameOnly).not.toContain('data-nameplate');
        expect(nameplateOnly).toContain('data-nameplate="invt_plate"');
        expect(nameplateOnly).not.toContain('data-avatar-frame');
    });

    it('renders no decorations by default', () => {
        const html = renderToStaticMarkup(<FriendRow friend={friend} />);

        expect(html).not.toContain('data-avatar-frame');
        expect(html).not.toContain('data-nameplate');
    });
});

describe('FriendsSidebarFriendRow pending offline', () => {
    it('mutes the whole row only while the friend may be offline', () => {
        const pending = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_a',
                    displayName: 'Friend',
                    $presence: pendingPresence()
                }}
            />
        );
        const online = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_a',
                    displayName: 'Friend',
                    $presence: onlinePresence()
                }}
            />
        );

        expect(pending).toContain('data-pending-offline="true"');
        expect(pending).toContain('side_panel.pending_offline');
        expect(online).not.toContain('data-pending-offline=');
    });
});

describe('FriendsSidebarFriendRow traveling', () => {
    const friend = {
        id: 'usr_a',
        displayName: 'Friend',
        iconFrame: 'invt_frame',
        nameplateEffect: 'invt_plate'
    };

    it('keeps the avatar frame and nameplate animated while the friend is traveling', () => {
        const traveling = renderToStaticMarkup(
            <FriendRow
                friend={{
                    ...friend,
                    $presence: travelingPresence('wrld_next:1')
                }}
                appearance={{ showAvatarFrame: true, showNameplate: true }}
            />
        );
        const settled = renderToStaticMarkup(
            <FriendRow
                friend={{ ...friend, $presence: onlinePresence() }}
                appearance={{ showAvatarFrame: true, showNameplate: true }}
            />
        );

        expect(traveling).toContain(
            'data-avatar-frame="invt_frame" data-active="true"'
        );
        expect(settled).toContain(
            'data-avatar-frame="invt_frame" data-active="false"'
        );
        expect(traveling).toContain(
            'data-nameplate="invt_plate" data-active="true"'
        );
        expect(settled).toContain(
            'data-nameplate="invt_plate" data-active="false"'
        );
    });
});

describe('FriendsSidebarFriendRow instance population', () => {
    beforeEach(() => {
        populationMock.mockReset();
        populationMock.mockReturnValue(null);
    });

    it('shows the room head-count next to the name of a friend in an instance', () => {
        populationMock.mockReturnValue({
            nUsers: 3,
            capacity: 12,
            full: false
        });
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_a',
                    displayName: 'A',
                    $presence: onlinePresence('wrld_friend:123')
                }}
            />
        );

        // 只有真实实例才请求，且按 worldId / instanceId 归一。
        expect(populationMock).toHaveBeenCalledWith('wrld_friend', '123', true);
        expect(html).toContain('3/12');
        // 人数用 tabular-nums 固定字宽，图标固定 size-3。
        expect(html).toContain('tabular-nums');
        expect(html).toContain('lucide-users size-3');
        // 悬停提示挂在人数徽标上（弹出层打开时才渲染文案）。
        expect(html).toContain('data-slot="tooltip-trigger"');
    });

    it('shows the head-count alone when the capacity is unknown', () => {
        populationMock.mockReturnValue({ nUsers: 4, capacity: 0, full: false });
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_a',
                    displayName: 'A',
                    $presence: onlinePresence('wrld_friend:123')
                }}
            />
        );

        expect(html).toContain('>4<');
        expect(html).not.toContain('4/0');
    });

    it('marks a full room', () => {
        populationMock.mockReturnValue({ nUsers: 8, capacity: 8, full: true });
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_a',
                    displayName: 'A',
                    $presence: onlinePresence('wrld_friend:123')
                }}
            />
        );

        expect(html).toContain('8/8');
        expect(html).toContain('text-amber-400');
        // 满员时不再套用常规的次要文字色。
        expect(html).not.toContain('text-content-secondary');
    });

    it('renders no badge for private, offline or traveling friends', () => {
        const privateRoom = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_a',
                    displayName: 'A',
                    $presence: onlinePresence('private')
                }}
            />
        );
        const offline = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_b',
                    displayName: 'B',
                    $presence: offlinePresence
                }}
            />
        );
        const traveling = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_c',
                    displayName: 'C',
                    $presence: travelingPresence('wrld_next:1')
                }}
            />
        );

        expect(populationMock).toHaveBeenCalledWith('', '', false);
        for (const html of [privateRoom, offline, traveling]) {
            expect(html).toContain('<span data-trailing="true"></span>');
            expect(html).not.toContain('tabular-nums');
        }
    });

    it('keeps the badge out of the row while the head-count is still loading', () => {
        const html = renderToStaticMarkup(
            <FriendRow
                friend={{
                    id: 'usr_a',
                    displayName: 'A',
                    $presence: onlinePresence('wrld_friend:123')
                }}
            />
        );

        expect(populationMock).toHaveBeenCalledWith('wrld_friend', '123', true);
        expect(html).toContain('<span data-trailing="true"></span>');
    });
});
