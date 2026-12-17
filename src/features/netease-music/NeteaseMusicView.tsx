// 网易云页面：账号条（扫码登录对话框 / 账号条 + 网站绑定状态）+ 四个页签 + 歌单详情。

import { SearchIcon, TriangleAlertIcon } from 'lucide-react';
import type { FormEvent } from 'react';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import {
    LoadingState,
    PageBackButton,
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { useFreeggLogin } from '@/features/freegg-parse/music-parse/useFreeggLogin';
import { WebsiteLoginDialog } from '@/features/freegg-parse/music-parse/WebsiteLogin';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/ui/shadcn/tabs';

import {
    NeteaseLoginDialog,
    NeteaseLoginRow,
    NeteaseSessionRow,
    WebsiteStatusLine
} from './AccountLogin';
import { GenerateLinkDialog } from './GenerateLinkDialog';
import {
    hasMoreSearchResults,
    type NeteaseGenerateTarget,
    type NeteaseSong
} from './neteaseMusicModel';
import { PlaylistList, PlaylistView } from './PlaylistView';
import { SongRow } from './SongRow';
import {
    useNeteaseMusic,
    type NeteaseErrorState,
    type NeteaseMusicController,
    type NeteaseTab
} from './useNeteaseMusic';

type PreviewController = NeteaseMusicController['preview'];

const TAB_VALUES: readonly NeteaseTab[] = [
    'search',
    'daily',
    'created',
    'collected'
];

function ErrorLine({
    error,
    testId
}: {
    error: NeteaseErrorState | null;
    testId: string;
}) {
    const { t } = useTranslation();
    if (!error) {
        return null;
    }
    return (
        <p
            className="text-destructive flex items-start gap-1.5 text-xs break-words"
            role="alert"
            data-testid={testId}
        >
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0">
                {error.message || t('view.freegg_music.error_generic')}
            </span>
        </p>
    );
}

function RetryButton({
    onClick,
    testId
}: {
    onClick: () => void;
    testId: string;
}) {
    const { t } = useTranslation();
    return (
        <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-start"
            data-testid={testId}
            onClick={onClick}
        >
            {t('view.freegg_music.retry')}
        </Button>
    );
}

function SongList({
    songs,
    preview,
    onGenerate
}: {
    songs: NeteaseSong[];
    preview: PreviewController;
    onGenerate: (song: NeteaseSong) => void;
}) {
    return (
        <ul
            className="divide-y rounded-md border"
            data-testid="netease-song-list"
        >
            {songs.map((song, index) => (
                <SongRow
                    key={song.id}
                    song={song}
                    index={index}
                    preview={preview}
                    onGenerate={onGenerate}
                />
            ))}
        </ul>
    );
}

function LoginRequired() {
    const { t } = useTranslation();
    return (
        <p
            className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-xs"
            data-testid="netease-login-required"
        >
            {t('view.netease_music.login_required')}
        </p>
    );
}

function SearchPanel({
    search,
    preview,
    onGenerate
}: {
    search: NeteaseMusicController['search'];
    preview: PreviewController;
    onGenerate: (song: NeteaseSong) => void;
}) {
    const { t } = useTranslation();

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void search.submit();
    };

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <form
                className="flex min-w-0 items-center gap-2"
                onSubmit={handleSubmit}
            >
                <Input
                    className="min-w-0 flex-1"
                    value={search.keyword}
                    placeholder={t('view.netease_music.search_placeholder')}
                    disabled={search.loading}
                    data-testid="netease-search-input"
                    onChange={(event) => search.setKeyword(event.target.value)}
                />
                <Button
                    type="submit"
                    disabled={search.loading || !search.keyword.trim()}
                    data-testid="netease-search-submit"
                >
                    {search.loading ? (
                        <Spinner data-icon="inline-start" />
                    ) : (
                        <SearchIcon data-icon="inline-start" />
                    )}
                    {t('view.netease_music.search_action')}
                </Button>
            </form>

            <ErrorLine error={search.error} testId="netease-search-error" />

            {search.loading ? (
                <LoadingState
                    variant="table"
                    label={t('view.netease_music.loading')}
                />
            ) : null}
            {!search.loading && !search.searched ? (
                <p
                    className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-xs"
                    data-testid="netease-search-hint"
                >
                    {t('view.netease_music.search_hint')}
                </p>
            ) : null}
            {!search.loading && search.searched && search.songs.length === 0 ? (
                <p
                    className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-xs"
                    data-testid="netease-search-empty"
                >
                    {t('view.netease_music.search_empty')}
                </p>
            ) : null}

            {search.songs.length > 0 ? (
                <>
                    <SongList
                        songs={search.songs}
                        preview={preview}
                        onGenerate={onGenerate}
                    />
                    {hasMoreSearchResults(
                        search.songs.length,
                        search.songCount
                    ) ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="self-center"
                            disabled={search.loadingMore}
                            data-testid="netease-search-more"
                            onClick={() => void search.loadMore()}
                        >
                            {search.loadingMore ? (
                                <Spinner data-icon="inline-start" />
                            ) : null}
                            {t('view.netease_music.load_more')}
                        </Button>
                    ) : null}
                </>
            ) : null}
        </div>
    );
}

function DailyPanel({
    daily,
    loggedIn,
    preview,
    onGenerate
}: {
    daily: NeteaseMusicController['daily'];
    loggedIn: boolean;
    preview: PreviewController;
    onGenerate: (song: NeteaseSong) => void;
}) {
    const { t } = useTranslation();

    if (!loggedIn) {
        return <LoginRequired />;
    }
    if (daily.loading && !daily.loaded) {
        return <LoadingState variant="table" />;
    }

    return (
        <div className="flex min-w-0 flex-col gap-2">
            {daily.date ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="netease-daily-date"
                >
                    {t('view.netease_music.daily_date', { date: daily.date })}
                </p>
            ) : null}
            <ErrorLine error={daily.error} testId="netease-daily-error" />
            {daily.error ? (
                <RetryButton
                    testId="netease-daily-retry"
                    onClick={() => void daily.reload()}
                />
            ) : null}
            {daily.songs.length === 0 ? (
                <p
                    className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-xs"
                    data-testid="netease-daily-empty"
                >
                    {t('view.freegg_music.tracks_empty')}
                </p>
            ) : (
                <SongList
                    songs={daily.songs}
                    preview={preview}
                    onGenerate={onGenerate}
                />
            )}
        </div>
    );
}

function PlaylistsPanel({
    playlists,
    kind,
    loggedIn,
    onOpen
}: {
    playlists: NeteaseMusicController['playlists'];
    kind: 'created' | 'collected';
    loggedIn: boolean;
    onOpen: NeteaseMusicController['playlist']['open'];
}) {
    if (!loggedIn) {
        return <LoginRequired />;
    }
    if (playlists.loading && !playlists.loaded) {
        return <LoadingState variant="table" />;
    }

    return (
        <div className="flex min-w-0 flex-col gap-2">
            <ErrorLine
                error={playlists.error}
                testId="netease-playlists-error"
            />
            {playlists.error ? (
                <RetryButton
                    testId="netease-playlists-retry"
                    onClick={() => void playlists.reload()}
                />
            ) : null}
            <PlaylistList
                playlists={
                    kind === 'created' ? playlists.created : playlists.collected
                }
                onOpen={(playlist) => void onOpen(playlist.id)}
            />
        </div>
    );
}

export function NeteaseMusicView() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const controller = useNeteaseMusic();
    const [generateTarget, setGenerateTarget] =
        useState<NeteaseGenerateTarget | null>(null);
    const [websiteLoginOpen, setWebsiteLoginOpen] = useState(false);
    const {
        daily,
        loginOpen,
        phase,
        playlist,
        playlists,
        preview,
        qr,
        search,
        session,
        tab,
        website
    } = controller;
    const loggedIn = phase === 'logged_in';
    const showPlaylist =
        playlist.detail !== null || playlist.loading || playlist.error !== null;

    const openParsePage = useCallback(() => {
        navigate('/music-parse');
    }, [navigate]);

    // 网站账号的登录表单：登录成功后收起对话框，再刷新网站侧状态
    const handleWebsiteLoggedIn = useCallback(async () => {
        setWebsiteLoginOpen(false);
        await website.refresh();
    }, [website]);
    const websiteLogin = useFreeggLogin(handleWebsiteLoggedIn);

    const openSongGenerate = useCallback((song: NeteaseSong) => {
        setGenerateTarget({ kind: 'song', id: song.id, name: song.name });
    }, []);

    const openPlaylistGenerate = useCallback(() => {
        const detail = playlist.detail;
        if (detail) {
            setGenerateTarget({
                kind: 'playlist',
                id: detail.id,
                name: detail.name
            });
        }
    }, [playlist.detail]);

    return (
        <PageScaffold className="gap-4 overflow-y-auto">
            <div className="min-w-0">
                <PageHeader>
                    <PageTitle>{t('view.netease_music.title')}</PageTitle>
                    <PageDescription>
                        {t('view.netease_music.description')}
                    </PageDescription>
                </PageHeader>
            </div>

            {phase === 'booting' ? <LoadingState variant="panel" /> : null}

            {phase === 'logged_out' ? (
                <div className="flex min-w-0 flex-col gap-2">
                    <NeteaseLoginRow
                        onOpenLogin={() => controller.setLoginOpen(true)}
                    />
                    <WebsiteStatusLine
                        website={website}
                        canSync={false}
                        onOpenWebsiteLogin={() => setWebsiteLoginOpen(true)}
                        onOpenParsePage={openParsePage}
                    />
                </div>
            ) : null}

            {loggedIn && session ? (
                <div className="flex min-w-0 flex-col gap-2">
                    <NeteaseSessionRow
                        session={session}
                        onLogout={() => void controller.logout()}
                    />
                    <WebsiteStatusLine
                        website={website}
                        canSync
                        onOpenWebsiteLogin={() => setWebsiteLoginOpen(true)}
                        onOpenParsePage={openParsePage}
                    />
                </div>
            ) : null}

            {phase !== 'booting' ? (
                showPlaylist ? (
                    playlist.detail ? (
                        <PlaylistView
                            detail={playlist.detail}
                            preview={preview}
                            onBack={playlist.close}
                            onGenerateSong={openSongGenerate}
                            onGeneratePlaylist={openPlaylistGenerate}
                        />
                    ) : (
                        <div className="flex min-w-0 flex-col items-start gap-2">
                            <PageBackButton
                                label={t('view.netease_music.back')}
                                onClick={playlist.close}
                            />
                            {playlist.loading ? (
                                <LoadingState variant="table" />
                            ) : null}
                            <ErrorLine
                                error={playlist.error}
                                testId="netease-playlist-error"
                            />
                        </div>
                    )
                ) : (
                    <Tabs
                        value={tab}
                        onValueChange={(value) => {
                            if (
                                typeof value === 'string' &&
                                TAB_VALUES.includes(value as NeteaseTab)
                            ) {
                                controller.setTab(value as NeteaseTab);
                            }
                        }}
                    >
                        <TabsList>
                            <TabsTab
                                value="search"
                                data-testid="netease-tab-search"
                            >
                                {t('view.netease_music.tab_search')}
                            </TabsTab>
                            <TabsTab
                                value="daily"
                                data-testid="netease-tab-daily"
                            >
                                {t('view.netease_music.tab_daily')}
                            </TabsTab>
                            <TabsTab
                                value="created"
                                data-testid="netease-tab-created"
                            >
                                {t('view.netease_music.tab_created')}
                            </TabsTab>
                            <TabsTab
                                value="collected"
                                data-testid="netease-tab-collected"
                            >
                                {t('view.netease_music.tab_collected')}
                            </TabsTab>
                        </TabsList>

                        <TabsPanel value="search">
                            <SearchPanel
                                search={search}
                                preview={preview}
                                onGenerate={openSongGenerate}
                            />
                        </TabsPanel>
                        <TabsPanel value="daily">
                            <DailyPanel
                                daily={daily}
                                loggedIn={loggedIn}
                                preview={preview}
                                onGenerate={openSongGenerate}
                            />
                        </TabsPanel>
                        <TabsPanel value="created">
                            <PlaylistsPanel
                                playlists={playlists}
                                kind="created"
                                loggedIn={loggedIn}
                                onOpen={playlist.open}
                            />
                        </TabsPanel>
                        <TabsPanel value="collected">
                            <PlaylistsPanel
                                playlists={playlists}
                                kind="collected"
                                loggedIn={loggedIn}
                                onOpen={playlist.open}
                            />
                        </TabsPanel>
                    </Tabs>
                )
            ) : null}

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
                onOpenParsePage={openParsePage}
            />

            <NeteaseLoginDialog
                open={loginOpen && phase === 'logged_out'}
                onOpenChange={controller.setLoginOpen}
                qr={qr}
                onRefresh={controller.refreshQr}
            />

            <WebsiteLoginDialog
                open={websiteLoginOpen}
                onOpenChange={setWebsiteLoginOpen}
                login={websiteLogin}
            />
        </PageScaffold>
    );
}
