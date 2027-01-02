// 网易云页面（路由 `/netease-music`）：新客户端的接线处。
//
// 外壳（侧栏 / 顶栏 / 内容区 / 播放条槽）在 `shell/`，各页面在 `pages/`，播放状态在
// `player/`（播放核心本身挂在应用层 `GlobalHosts`，离开本页音乐继续播）。
// 这里只负责把它们接在一起：导航回调、播放动作、登录对话框、VRChat 链接对话框和几个浮层。

import { PlayIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useFreeggLogin } from '@/features/freegg-parse/music-parse/useFreeggLogin';
import { WebsiteLoginDialog } from '@/features/freegg-parse/music-parse/WebsiteLogin';
import {
    BackgroundPlaybackToggle,
    MediaAutoPausedPlaceholder
} from '@/features/media-auto-pause/MediaAutoPausedPlaceholder';
import {
    useIsMediaAutoPaused,
    useMediaAutoPauseStore
} from '@/features/media-auto-pause/mediaAutoPauseStore';
import { useListeningTogether } from '@/features/party/group/ui/useGroupListenState';
import { Button } from '@/ui/shadcn/button';

import { NeteaseLoginDialog } from './AccountLogin';
import { ChatboxLinkToggle } from './chatbox';
import type { NeteaseTrack } from './client/types';
import { CommentsDrawer } from './CommentsDrawer';
import { GenerateLinkDialog } from './GenerateLinkDialog';
import { LyricsPage } from './LyricsPage';
import type { NeteaseGenerateTarget } from './neteaseMusicModel';
import { NETEASE_THEME_VARS } from './neteaseTheme';
import {
    AlbumPage,
    ArtistPage,
    CategoryPage,
    DailyPage,
    DiscoverPage,
    MyPlaylistsPage,
    type PageActions,
    PersonalFmPage,
    PlaylistPage,
    RecentPage,
    SearchPage,
    ToplistsPage
} from './pages';
import { onPlayerKeyDown, useNeteasePlayer } from './player';
import { PlayerBar } from './PlayerBar';
import { QueuePanel, type QueueGenerateSnapshot } from './QueuePanel';
import {
    NeteaseShell,
    useNeteaseNav,
    type NeteaseRoute,
    type NeteaseShellAccount
} from './shell';
import { useNeteaseMusic } from './useNeteaseMusic';

export function NeteaseMusicPage() {
    const isGamePaused = useIsMediaAutoPaused('netease');
    const listeningTogether = useListeningTogether();

    // 「一起听」也跑在网易云播放核心里：正在一起听时不卸载、不停音乐，避免破坏频道同步。
    if (isGamePaused && !listeningTogether) {
        return <MediaAutoPausedPlaceholder target="netease" />;
    }

    return <NeteaseMusicContent />;
}

function NeteaseMusicContent() {
    const { t } = useTranslation();
    const nav = useNeteaseNav();
    // 登录态、扫码对话框、网站绑定状态都用现有的 useNeteaseMusic；侧栏和各页面共用这一份。
    const controller = useNeteaseMusic();
    // 只订阅页面需要的几个字段（不订阅每秒变化好几次的播放位置）。
    const current = useNeteasePlayer((state) => state.current);
    const playing = useNeteasePlayer((state) => state.playing);
    const level = useNeteasePlayer((state) => state.level);
    const setLevel = useNeteasePlayer((state) => state.setLevel);
    const { phase, session, setLoginOpen, logout, website } = controller;
    const loggedIn = phase === 'logged_in';
    const neteaseResumeNotice = useMediaAutoPauseStore(
        (state) => state.neteaseResumeNotice
    );
    const setNeteaseResumeNotice = useMediaAutoPauseStore(
        (state) => state.setNeteaseResumeNotice
    );

    // 用户点了别的歌开始播放后，收起「已恢复」提示。
    useEffect(() => {
        if (playing && neteaseResumeNotice) {
            setNeteaseResumeNotice(false);
        }
    }, [neteaseResumeNotice, playing, setNeteaseResumeNotice]);

    const [generateTarget, setGenerateTarget] =
        useState<NeteaseGenerateTarget | null>(null);
    const [websiteLoginOpen, setWebsiteLoginOpen] = useState(false);
    const [lyricsOpen, setLyricsOpen] = useState(false);
    // 队列面板和评论抽屉都贴着右边缘，同时打开会叠在一起：打开一个就关掉另一个。
    const [queueOpen, setQueueOpen] = useState(false);
    const [commentsOpen, setCommentsOpen] = useState(false);
    // 评论抽屉看哪首歌：歌曲行上的「查看评论」指定这一首；null 表示跟随当前播放的歌。
    const [commentsTarget, setCommentsTarget] = useState<NeteaseTrack | null>(
        null
    );

    const openLogin = useCallback(() => {
        setLoginOpen(true);
    }, [setLoginOpen]);

    const account = useMemo<NeteaseShellAccount>(
        () => ({
            phase,
            session,
            openLogin: openLogin,
            logout: () => {
                void logout();
            }
        }),
        [phase, session, openLogin, logout]
    );

    const openArtist = useCallback(
        (id: number) => {
            if (id > 0) {
                nav.navigate({ kind: 'artist', id });
            }
        },
        [nav]
    );

    const actions = useMemo<PageActions>(
        () => ({
            onOpenPlaylist: (id) => nav.navigate({ kind: 'playlist', id }),
            onOpenArtist: openArtist,
            onOpenAlbum: (id) => nav.navigate({ kind: 'album', id }),
            onOpenSearch: (keyword) =>
                nav.navigate({ kind: 'search', keyword }),
            onPlay: (tracks) => {
                useNeteasePlayer.getState().playNow(tracks);
            },
            onPlayAll: (tracks) => {
                useNeteasePlayer.getState().playTracks(tracks, 0);
            },
            onPlayNext: (tracks) => {
                useNeteasePlayer.getState().queueAddNext(tracks);
            },
            // 单曲：打开现有的生成链接对话框；整张歌单：按歌单生成（见下面这一项）。
            onVrchatLink: (tracks) => {
                const first = tracks[0];
                if (first) {
                    setGenerateTarget({
                        kind: 'song',
                        id: first.id,
                        name: first.name
                    });
                }
            },
            onVrchatPlaylistLink: (playlistId, name) => {
                setGenerateTarget({ kind: 'playlist', id: playlistId, name });
            },
            // 歌曲行上的「查看评论」：只打开这首歌的评论，不切歌、播放什么都不变。
            onOpenComments: (track: NeteaseTrack) => {
                setCommentsTarget(track);
                setQueueOpen(false);
                setCommentsOpen(true);
            },
            currentTrackId: current?.id ?? null,
            playing,
            loggedIn,
            onLogin: openLogin,
            onOpenDaily: () => nav.navigate({ kind: 'daily' })
        }),
        [current, loggedIn, nav, openArtist, openLogin, playing]
    );

    // 网站账号的登录表单：登录成功后收起对话框，再刷新网站侧状态。
    const handleWebsiteLoggedIn = useCallback(async () => {
        setWebsiteLoginOpen(false);
        await website.refresh();
    }, [website]);
    const websiteLogin = useFreeggLogin(handleWebsiteLoggedIn);

    // 给当前正在播放的歌生成播放链接：播放条用这一个入口。
    const openGenerateLink = useCallback(() => {
        if (current) {
            setGenerateTarget({
                kind: 'song',
                id: current.id,
                name: current.name
            });
        }
    }, [current]);

    // 队列面板：整张队列（或其中正在播放的那一首）生成播放链接。
    // 快照由面板在点击那一刻给出，之后队列怎么变都不影响这一次生成。
    const openQueueGenerateLink = useCallback(
        (snapshot: QueueGenerateSnapshot) => {
            setGenerateTarget({
                kind: 'queue',
                tracks: snapshot.tracks,
                current: snapshot.current
            });
        },
        []
    );

    const playerBar = useMemo(
        () => (
            <PlayerBar
                onOpenLyrics={() => {
                    setLyricsOpen(true);
                }}
                onOpenArtist={openArtist}
                queueOpen={queueOpen}
                onQueueOpenChange={(open) => {
                    setQueueOpen(open);
                    if (open) {
                        setCommentsOpen(false);
                    }
                }}
                // 抽屉开着但看的是歌曲行指定的那首歌时，底栏按钮不算「已打开」：
                // 再点一次是切回当前播放的歌的评论。
                commentsOpen={commentsOpen && commentsTarget === null}
                onCommentsOpenChange={(open) => {
                    setCommentsTarget(null);
                    setCommentsOpen(open);
                }}
                onOpenGenerateLink={openGenerateLink}
            />
        ),
        [commentsOpen, commentsTarget, openArtist, openGenerateLink, queueOpen]
    );

    const overlays = (
        <>
            <QueuePanel
                open={queueOpen}
                onOpenChange={(open) => {
                    setQueueOpen(open);
                    if (open) {
                        setCommentsOpen(false);
                    }
                }}
                onOpenGenerateLink={openQueueGenerateLink}
            />
            <CommentsDrawer
                open={commentsOpen}
                onOpenChange={setCommentsOpen}
                track={commentsTarget}
            />
            {lyricsOpen ? (
                <LyricsPage
                    onClose={() => {
                        setLyricsOpen(false);
                    }}
                    onOpenArtist={openArtist}
                />
            ) : null}
        </>
    );

    return (
        <div className="flex h-full min-h-0 flex-col">
            {neteaseResumeNotice ? (
                <div
                    className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-(--ne-border) bg-(--ne-card) px-4 py-2 text-sm text-(--ne-text)"
                    style={NETEASE_THEME_VARS}
                    data-testid="netease-restored-prompt"
                >
                    <span>{t('view.media_auto_pause.netease_restored')}</span>
                    <div className="flex items-center gap-2">
                        <Button
                            type="button"
                            size="sm"
                            data-testid="netease-restored-play"
                            onClick={() => {
                                setNeteaseResumeNotice(false);
                                useNeteasePlayer.getState().play();
                            }}
                        >
                            <PlayIcon data-icon="inline-start" />
                            {t('view.media_auto_pause.play')}
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            data-testid="netease-restored-dismiss"
                            onClick={() => setNeteaseResumeNotice(false)}
                        >
                            {t('view.media_auto_pause.dismiss')}
                        </Button>
                    </div>
                </div>
            ) : null}
            <div className="min-h-0 flex-1">
                <NeteaseShell
                    renderPage={(route) => renderPage(route, actions)}
                    playerBar={playerBar}
                    overlays={overlays}
                    onPlayerKeyDown={onPlayerKeyDown}
                    onRequireLogin={openLogin}
                    level={level}
                    onLevelChange={setLevel}
                    account={account}
                    topBarExtra={
                        <div className="flex items-center gap-3">
                            <BackgroundPlaybackToggle
                                testId="netease-background-playback"
                                compact
                            />
                            <ChatboxLinkToggle />
                        </div>
                    }
                />
            </div>
            <NeteaseLoginDialog
                open={controller.loginOpen && phase === 'logged_out'}
                onOpenChange={setLoginOpen}
                qr={controller.qr}
                onRefresh={controller.refreshQr}
            />
            <GenerateLinkDialog
                open={generateTarget !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setGenerateTarget(null);
                    }
                }}
                target={generateTarget}
                website={website}
                onOpenWebsiteLogin={() => setWebsiteLoginOpen(true)}
            />
            <WebsiteLoginDialog
                open={websiteLoginOpen}
                onOpenChange={setWebsiteLoginOpen}
                login={websiteLogin}
            />
        </div>
    );
}

function renderPage(route: NeteaseRoute, actions: PageActions) {
    switch (route.kind) {
        case 'myPlaylists':
            return <MyPlaylistsPage actions={actions} />;
        case 'discover':
            return <DiscoverPage actions={actions} />;
        case 'toplists':
            return <ToplistsPage actions={actions} />;
        case 'category':
            return <CategoryPage actions={actions} category={route.category} />;
        case 'search':
            return <SearchPage actions={actions} keyword={route.keyword} />;
        case 'playlist':
            return <PlaylistPage actions={actions} playlistId={route.id} />;
        case 'artist':
            return <ArtistPage actions={actions} artistId={route.id} />;
        case 'album':
            return <AlbumPage actions={actions} albumId={route.id} />;
        case 'daily':
            return <DailyPage actions={actions} />;
        case 'fm':
            return <PersonalFmPage actions={actions} />;
        case 'recent':
            return <RecentPage actions={actions} />;
        default:
            return null;
    }
}

export default NeteaseMusicPage;
