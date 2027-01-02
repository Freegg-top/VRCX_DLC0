// 网易云客户端的左侧栏：后退 / 前进、导航项、我的歌单与登录区。
//
// 登录沿用 `useNeteaseMusic` 与 `AccountLogin` 里的扫码流程，不另写一套：
// 主会话通过 `account` 接管时，登录态与登录对话框都由主会话给；
// 不传 `account` 时 `SidebarWithOwnAccount` 自己用 `useNeteaseMusic` 维护一份。

import {
    CalendarDaysIcon,
    ChevronDownIcon,
    ChevronLeftIcon,
    ChartNoAxesColumnIncreasingIcon,
    ChevronRightIcon,
    CompassIcon,
    HeartIcon,
    HistoryIcon,
    LayoutGridIcon,
    ListMusicIcon,
    RadioIcon,
    RotateCwIcon,
    TriangleAlertIcon,
    UserIcon,
    type LucideIcon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { commands } from '@/platform/tauri/bindings';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Skeleton } from '@/ui/shadcn/skeleton';

import { NeteaseLoginDialog } from '../AccountLogin';
import { coverUrl } from '../client/neteaseClient';
import type { NeteaseSession } from '../neteaseMusicModel';
import { useNeteaseMusic, type NeteasePhase } from '../useNeteaseMusic';
import type { NeteaseNavKind, NeteaseRoute } from './neteaseNav';

/** 侧栏登录区需要的账号信息与操作；主会话可以从自己的 `useNeteaseMusic` 里拼出来传进来。 */
export type NeteaseShellAccount = {
    phase: NeteasePhase;
    session: NeteaseSession | null;
    /** 打开扫码登录对话框。 */
    openLogin: () => void;
    logout: () => void;
};

export type SidebarProps = {
    /** 窄屏：只留图标。 */
    collapsed: boolean;
    /** 侧栏选中项；详情页沿用进入它之前的固定项。 */
    selectedKind: NeteaseNavKind | null;
    canGoBack: boolean;
    canGoForward: boolean;
    onBack: () => void;
    onForward: () => void;
    onNavigate: (route: NeteaseRoute) => void;
    account: NeteaseShellAccount;
    /** 打开登录对话框（主会话的 `onRequireLogin`，没有时用账号自己的 `openLogin`）。 */
    onRequireLogin: () => void;
};

type NavItemConfig = {
    kind: NeteaseNavKind;
    /** 点它时进入的页面（歌单分类页要带上「全部分类」）。 */
    toRoute: () => NeteaseRoute;
    labelKey: string;
    icon: LucideIcon;
    /** 需要登录：未登录时点它只提示去登录，不导航。 */
    requiresLogin?: boolean;
};

const NAV_ITEMS: readonly NavItemConfig[] = [
    {
        kind: 'myPlaylists',
        toRoute: () => ({ kind: 'myPlaylists' }),
        labelKey: 'view.netease_client.nav_my_playlists',
        icon: ListMusicIcon,
        requiresLogin: true
    },
    {
        kind: 'discover',
        toRoute: () => ({ kind: 'discover' }),
        labelKey: 'view.netease_client.nav_discover',
        icon: CompassIcon
    },
    {
        kind: 'fm',
        toRoute: () => ({ kind: 'fm' }),
        labelKey: 'view.netease_client.nav_fm',
        icon: RadioIcon,
        requiresLogin: true
    },
    {
        kind: 'daily',
        toRoute: () => ({ kind: 'daily' }),
        labelKey: 'view.netease_client.nav_daily',
        icon: CalendarDaysIcon,
        requiresLogin: true
    },
    {
        kind: 'toplists',
        toRoute: () => ({ kind: 'toplists' }),
        labelKey: 'view.netease_client.page_toplists',
        icon: ChartNoAxesColumnIncreasingIcon
    },
    {
        kind: 'category',
        toRoute: () => ({ kind: 'category', category: '' }),
        labelKey: 'view.netease_client.page_category',
        icon: LayoutGridIcon
    },
    {
        kind: 'recent',
        toRoute: () => ({ kind: 'recent' }),
        labelKey: 'view.netease_client.nav_recent',
        icon: HistoryIcon
    }
];

type SidebarPlaylist = {
    id: number;
    name: string;
    coverImgUrl: string;
    trackCount: number;
};

type MyPlaylistsState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    created: SidebarPlaylist[];
    collected: SidebarPlaylist[];
};

const IDLE_PLAYLISTS: MyPlaylistsState = {
    status: 'idle',
    created: [],
    collected: []
};

const PLAYLIST_COVER_SIZE = 80;

function parsePlaylists(value: unknown): SidebarPlaylist[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const items: SidebarPlaylist[] = [];
    for (const item of value) {
        if (typeof item !== 'object' || item === null) {
            continue;
        }
        const record = item as Record<string, unknown>;
        const id = Number(record.id);
        if (!Number.isFinite(id) || id <= 0) {
            continue;
        }
        const trackCount = Number(record.trackCount);
        items.push({
            id,
            name: typeof record.name === 'string' ? record.name.trim() : '',
            coverImgUrl:
                typeof record.coverImgUrl === 'string'
                    ? record.coverImgUrl
                    : '',
            trackCount: Number.isFinite(trackCount) ? trackCount : 0
        });
    }
    return items;
}

/** 「xxx喜欢的音乐」：排在创建的歌单最前面，带一个爱心图标。 */
function isLikedPlaylist(name: string): boolean {
    return name.endsWith('喜欢的音乐');
}

function sortCreated(items: SidebarPlaylist[]): SidebarPlaylist[] {
    return [...items].sort(
        (a, b) =>
            Number(isLikedPlaylist(b.name)) - Number(isLikedPlaylist(a.name))
    );
}

/** 登录后拉一次「创建的歌单 / 收藏的歌单」；退出登录时清空。 */
function useMyPlaylists(loggedIn: boolean, uid: number | null) {
    const [state, setState] = useState<MyPlaylistsState>(IDLE_PLAYLISTS);
    const [reloadToken, setReloadToken] = useState(0);

    useEffect(() => {
        if (!loggedIn) {
            setState(IDLE_PLAYLISTS);
            return;
        }
        let cancelled = false;
        setState({ status: 'loading', created: [], collected: [] });
        commands
            .neteaseMyPlaylists()
            .then((value) => {
                if (cancelled) {
                    return;
                }
                const record =
                    typeof value === 'object' && value !== null
                        ? (value as Record<string, unknown>)
                        : {};
                setState({
                    status: 'ready',
                    created: sortCreated(parsePlaylists(record.created)),
                    collected: parsePlaylists(record.collected)
                });
            })
            .catch(() => {
                if (cancelled) {
                    return;
                }
                setState({ status: 'error', created: [], collected: [] });
            });
        return () => {
            cancelled = true;
        };
    }, [loggedIn, uid, reloadToken]);

    const reload = useCallback(() => {
        setReloadToken((current) => current + 1);
    }, []);

    return { ...state, reload };
}

function HistoryButton({
    label,
    testId,
    disabled,
    onClick,
    children
}: {
    label: string;
    testId: string;
    disabled: boolean;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            data-testid={testId}
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={onClick}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-(--ne-text-2) transition-colors hover:bg-(--ne-sidebar-hover) hover:text-(--ne-text) disabled:pointer-events-none disabled:opacity-40"
        >
            {children}
        </button>
    );
}

function NavItem({
    icon: Icon,
    label,
    testId,
    active,
    collapsed,
    onClick
}: {
    icon: LucideIcon;
    label: string;
    testId: string;
    active: boolean;
    collapsed: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            data-testid={testId}
            data-active={active ? 'true' : 'false'}
            aria-current={active ? 'page' : undefined}
            title={collapsed ? label : undefined}
            onClick={onClick}
            className={cn(
                'relative flex h-10 w-full shrink-0 items-center gap-2.5 px-4 text-sm transition-colors',
                active
                    ? 'font-semibold text-(--ne-accent-text)'
                    : 'text-(--ne-text-2) hover:bg-(--ne-sidebar-hover) hover:text-(--ne-text)',
                collapsed && 'justify-center px-0'
            )}
        >
            {active ? (
                <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-(--ne-accent)" />
            ) : null}
            <Icon className="size-[18px] shrink-0" />
            {collapsed ? null : (
                <span className="min-w-0 truncate">{label}</span>
            )}
        </button>
    );
}

function PlaylistRow({
    playlist,
    liked,
    collapsed,
    onOpen
}: {
    playlist: SidebarPlaylist;
    liked: boolean;
    collapsed: boolean;
    onOpen: () => void;
}) {
    const coverClassName = cn(
        'flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-[6px]',
        collapsed && 'size-7'
    );
    return (
        <button
            type="button"
            data-testid={`ne-shell-playlist-${playlist.id}`}
            data-liked={liked ? 'true' : 'false'}
            title={collapsed ? playlist.name : undefined}
            onClick={onOpen}
            className={cn(
                // 行高 44px、封面 36px：歌单之间留出上下各 4px 的空隙，不挤在一起。
                'flex h-11 w-full shrink-0 items-center gap-2.5 px-4 text-sm text-(--ne-text-2) transition-colors hover:bg-(--ne-sidebar-hover) hover:text-(--ne-text)',
                collapsed && 'justify-center px-0'
            )}
        >
            {liked ? (
                <span
                    className={cn(
                        coverClassName,
                        'bg-(--ne-accent-soft) text-(--ne-accent)'
                    )}
                >
                    <HeartIcon className="size-[18px]" />
                </span>
            ) : playlist.coverImgUrl ? (
                <img
                    src={coverUrl(playlist.coverImgUrl, PLAYLIST_COVER_SIZE)}
                    alt=""
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    className={cn(coverClassName, 'bg-black/80 object-cover')}
                />
            ) : (
                <span
                    className={cn(
                        coverClassName,
                        'bg-(--ne-card) text-(--ne-text-3)'
                    )}
                >
                    <ListMusicIcon className="size-[18px]" />
                </span>
            )}
            {collapsed ? null : (
                <span className="min-w-0 truncate">{playlist.name}</span>
            )}
        </button>
    );
}

function PlaylistGroup({
    title,
    testId,
    status,
    items,
    collapsed,
    onRetry,
    onOpen
}: {
    title: string;
    testId: string;
    status: MyPlaylistsState['status'];
    items: SidebarPlaylist[];
    collapsed: boolean;
    onRetry: () => void;
    onOpen: (id: number) => void;
}) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(true);

    let body: ReactNode = null;
    if (status === 'loading') {
        body = (
            <div
                className="flex flex-col gap-1 py-1"
                aria-busy="true"
                aria-label={t('view.netease_client.playlists_loading')}
                data-testid={`${testId}-loading`}
            >
                {[0, 1, 2].map((row) => (
                    <div
                        key={row}
                        className={cn(
                            'flex h-10 items-center gap-2.5 px-4',
                            collapsed && 'justify-center px-0'
                        )}
                    >
                        <Skeleton
                            className={cn(
                                'size-10 shrink-0 rounded-[6px]',
                                collapsed && 'size-8'
                            )}
                        />
                        {collapsed ? null : (
                            <Skeleton className="h-3 w-28 rounded-full" />
                        )}
                    </div>
                ))}
            </div>
        );
    } else if (status === 'error') {
        body = (
            <div
                className="flex items-center gap-1.5 px-4 py-2 text-xs text-(--ne-text-2)"
                data-testid={`${testId}-error`}
            >
                <TriangleAlertIcon className="text-destructive size-3.5 shrink-0" />
                {collapsed ? null : (
                    <span className="min-w-0 flex-1 truncate">
                        {t('view.netease_client.playlists_error')}
                    </span>
                )}
                <button
                    type="button"
                    data-testid={`${testId}-retry`}
                    title={t('view.netease_client.retry')}
                    aria-label={t('view.netease_client.retry')}
                    onClick={onRetry}
                    className="flex size-6 shrink-0 items-center justify-center rounded-(--ne-radius-control) text-(--ne-text-2) transition-colors hover:bg-(--ne-sidebar-hover) hover:text-(--ne-text)"
                >
                    <RotateCwIcon className="size-3.5" />
                </button>
            </div>
        );
    } else if (status === 'ready') {
        body =
            items.length === 0 ? (
                <p
                    className="px-4 py-2 text-xs text-(--ne-text-3)"
                    data-testid={`${testId}-empty`}
                >
                    {collapsed
                        ? null
                        : t('view.netease_client.playlists_empty')}
                </p>
            ) : (
                items.map((playlist) => (
                    <PlaylistRow
                        key={playlist.id}
                        playlist={playlist}
                        liked={isLikedPlaylist(playlist.name)}
                        collapsed={collapsed}
                        onOpen={() => onOpen(playlist.id)}
                    />
                ))
            );
    }

    return (
        <div className="flex flex-col" data-testid={testId}>
            {collapsed ? (
                <div className="mx-auto my-1.5 h-px w-8 bg-(--ne-border)" />
            ) : (
                <button
                    type="button"
                    aria-expanded={expanded}
                    data-testid={`${testId}-toggle`}
                    onClick={() => setExpanded((current) => !current)}
                    className="flex h-8 w-full shrink-0 items-center gap-1.5 px-4 text-xs text-(--ne-text-3) transition-colors hover:text-(--ne-text-2)"
                >
                    <ChevronDownIcon
                        className={cn(
                            'size-3.5 shrink-0 transition-transform',
                            !expanded && '-rotate-90'
                        )}
                    />
                    <span className="min-w-0 truncate">{title}</span>
                </button>
            )}
            {expanded || collapsed ? body : null}
        </div>
    );
}

function AccountArea({
    account,
    collapsed,
    onRequireLogin
}: {
    account: NeteaseShellAccount;
    collapsed: boolean;
    onRequireLogin: () => void;
}) {
    const { t } = useTranslation();
    const session = account.phase === 'logged_in' ? account.session : null;

    if (account.phase === 'booting') {
        return (
            <div
                className={cn(
                    'flex h-14 items-center gap-2.5 px-4',
                    collapsed && 'justify-center px-0'
                )}
                data-testid="ne-shell-account"
                aria-busy="true"
            >
                <Skeleton className="size-9 shrink-0 rounded-full" />
                {collapsed ? null : (
                    <Skeleton className="h-3 w-20 rounded-full" />
                )}
            </div>
        );
    }

    if (!session) {
        return (
            <div className="p-3" data-testid="ne-shell-account">
                <button
                    type="button"
                    data-testid="ne-shell-login"
                    title={
                        collapsed
                            ? t('view.netease_client.login_action')
                            : undefined
                    }
                    onClick={onRequireLogin}
                    className="flex h-9 w-full items-center justify-center gap-2 rounded-(--ne-radius-control) bg-(--ne-accent) text-sm font-medium text-white transition-colors hover:bg-(--ne-accent-strong)"
                >
                    <UserIcon className="size-4 shrink-0" />
                    {collapsed ? null : t('view.netease_client.login_action')}
                </button>
            </div>
        );
    }

    const fallback = session.nickname.trim().slice(0, 2).toUpperCase() || '?';
    return (
        <div
            className={cn(
                'group relative flex h-14 items-center gap-2.5 px-4',
                collapsed && 'justify-center px-0'
            )}
            data-testid="ne-shell-account"
        >
            <Avatar className="size-9">
                {session.avatarUrl ? (
                    <AvatarImage
                        src={session.avatarUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                    />
                ) : null}
                <AvatarFallback>{fallback}</AvatarFallback>
            </Avatar>
            {collapsed ? null : (
                <>
                    <span
                        className="min-w-0 flex-1 truncate text-sm"
                        data-testid="ne-shell-nickname"
                    >
                        {session.nickname}
                    </span>
                    <button
                        type="button"
                        data-testid="ne-shell-logout"
                        onClick={account.logout}
                        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rounded-(--ne-radius-control) bg-(--ne-sidebar) px-2 py-1 text-xs text-(--ne-text-2) opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 hover:bg-(--ne-sidebar-hover) hover:text-(--ne-text) focus-visible:pointer-events-auto focus-visible:opacity-100"
                    >
                        {t('view.netease_client.logout_action')}
                    </button>
                </>
            )}
        </div>
    );
}

export function Sidebar({
    collapsed,
    selectedKind,
    canGoBack,
    canGoForward,
    onBack,
    onForward,
    onNavigate,
    account,
    onRequireLogin
}: SidebarProps) {
    const { t } = useTranslation();
    const loggedIn = account.phase === 'logged_in' && account.session !== null;
    const playlists = useMyPlaylists(loggedIn, account.session?.uid ?? null);

    const openPlaylist = useCallback(
        (id: number) => {
            onNavigate({ kind: 'playlist', id });
        },
        [onNavigate]
    );

    return (
        <aside
            className={cn(
                'flex shrink-0 flex-col overflow-hidden border-r border-(--ne-border) bg-(--ne-sidebar) transition-[width] duration-200',
                collapsed ? 'w-16' : 'w-(--ne-sidebar-width)'
            )}
            data-testid="ne-shell-sidebar"
            data-collapsed={collapsed ? 'true' : 'false'}
        >
            <div
                className={cn(
                    'flex shrink-0 items-center gap-2 px-4 pt-4 pb-2',
                    collapsed && 'flex-col gap-1 px-0'
                )}
            >
                <HistoryButton
                    label={t('view.netease_client.nav_back')}
                    testId="ne-shell-back"
                    disabled={!canGoBack}
                    onClick={onBack}
                >
                    <ChevronLeftIcon className="size-[18px]" />
                </HistoryButton>
                <HistoryButton
                    label={t('view.netease_client.nav_forward')}
                    testId="ne-shell-forward"
                    disabled={!canGoForward}
                    onClick={onForward}
                >
                    <ChevronRightIcon className="size-[18px]" />
                </HistoryButton>
            </div>

            <nav className="flex shrink-0 flex-col">
                {NAV_ITEMS.map((item) => (
                    <NavItem
                        key={item.kind}
                        icon={item.icon}
                        label={t(item.labelKey)}
                        testId={`ne-shell-nav-${item.kind}`}
                        active={selectedKind === item.kind}
                        collapsed={collapsed}
                        onClick={() => {
                            if (item.requiresLogin && !loggedIn) {
                                onRequireLogin();
                                return;
                            }
                            onNavigate(item.toRoute());
                        }}
                    />
                ))}
            </nav>

            {loggedIn ? (
                <div
                    className="min-h-0 flex-1 overflow-y-auto"
                    data-testid="ne-shell-playlists"
                >
                    <PlaylistGroup
                        title={t('view.netease_client.group_created')}
                        testId="ne-shell-group-created"
                        status={playlists.status}
                        items={playlists.created}
                        collapsed={collapsed}
                        onRetry={playlists.reload}
                        onOpen={openPlaylist}
                    />
                    <PlaylistGroup
                        title={t('view.netease_client.group_collected')}
                        testId="ne-shell-group-collected"
                        status={playlists.status}
                        items={playlists.collected}
                        collapsed={collapsed}
                        onRetry={playlists.reload}
                        onOpen={openPlaylist}
                    />
                </div>
            ) : (
                <div className="min-h-0 flex-1" />
            )}

            <div className="shrink-0 border-t border-(--ne-border)">
                <AccountArea
                    account={account}
                    collapsed={collapsed}
                    onRequireLogin={onRequireLogin}
                />
            </div>
        </aside>
    );
}

export type SidebarWithOwnAccountProps = Omit<
    SidebarProps,
    'account' | 'onRequireLogin'
> & {
    onRequireLogin?: () => void;
};

/**
 * 主会话没传 `account` 时用这个：登录态与扫码对话框都由侧栏自己的一份
 * `useNeteaseMusic` 维护。传了 `onRequireLogin` 就用它打开登录对话框。
 */
export function SidebarWithOwnAccount({
    onRequireLogin,
    ...props
}: SidebarWithOwnAccountProps) {
    const { phase, session, loginOpen, setLoginOpen, qr, refreshQr, logout } =
        useNeteaseMusic();

    const account = useMemo<NeteaseShellAccount>(
        () => ({
            phase,
            session,
            openLogin: () => setLoginOpen(true),
            logout: () => {
                void logout();
            }
        }),
        [phase, session, setLoginOpen, logout]
    );

    return (
        <>
            <Sidebar
                {...props}
                account={account}
                onRequireLogin={onRequireLogin ?? account.openLogin}
            />
            <NeteaseLoginDialog
                open={loginOpen && phase === 'logged_out'}
                onOpenChange={setLoginOpen}
                qr={qr}
                onRefresh={refreshQr}
            />
        </>
    );
}
