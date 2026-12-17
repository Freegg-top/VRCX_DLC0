// 网易云页面的状态机：本地会话 → 扫码登录 → 搜索 / 每日推荐 / 歌单 → 网站绑定同步。
// 所有请求都走 neteaseRepository 与 freeggApiRepository；界面只读这里的状态。

import { useCallback, useEffect, useRef, useState } from 'react';

import {
    freeggGet,
    freeggPost
} from '@/features/freegg-parse/freeggApiRepository';
import {
    getPlatformState,
    readApiError,
    type MusicState
} from '@/features/freegg-parse/music-parse/MusicParseModel';

import {
    isSessionExpiredError,
    NETEASE_QR_POLL_INTERVAL_MS,
    NETEASE_SEARCH_PAGE_SIZE,
    neteaseErrorMessage,
    type NeteasePlaylist,
    type NeteasePlaylistDetail,
    type NeteaseQrUiStatus,
    type NeteaseSession,
    type NeteaseSong
} from './neteaseMusicModel';
import {
    neteaseDailyRecommend,
    neteaseExportCookie,
    neteaseLogout,
    neteaseLyric,
    neteaseMyPlaylists,
    neteasePlaylistDetail,
    neteaseQrNew,
    neteaseQrPoll,
    neteaseSearch,
    neteaseSessionGet,
    neteaseSongUrls
} from './neteaseRepository';

export type NeteaseTab = 'search' | 'daily' | 'created' | 'collected';
export type NeteasePhase = 'booting' | 'logged_out' | 'logged_in';

/** `message` 为空表示拿不到可展示的文案，界面退回通用提示。 */
export type NeteaseErrorState = {
    message: string;
};

export type NeteaseQrState = {
    status: NeteaseQrUiStatus;
    image: string | null;
    /** 程序侧给的失败原因（中文才透出）。 */
    message: string;
};

export type NeteaseWebsiteState = {
    status: 'unknown' | 'checking' | 'ready' | 'error';
    loggedIn: boolean;
    bound: boolean;
    /** 网站上绑定的网易云账号 uid（接口没给时为 null）。 */
    boundUid: string | null;
    name: string;
    error: NeteaseErrorState | null;
    syncing: boolean;
    syncError: NeteaseErrorState | null;
};

/** 网站绑定状态的一次读取结果：自动同步与生成前的校验都靠它。 */
export type NeteaseWebsiteSnapshot = {
    loggedIn: boolean;
    bound: boolean;
    boundUid: string | null;
};

export type NeteaseSyncResult = {
    ok: boolean;
    /** 网易云登录态在导出 cookie 时就失效了：页面会退回登录卡片。 */
    sessionExpired: boolean;
    /** 网站给的提示，可能为空。 */
    message: string;
};

export type NeteaseEnsureReason =
    | 'ready'
    | 'not_logged_in'
    | 'check_failed'
    | 'sync_failed'
    | 'session_expired'
    | 'netease_login_required';

export type NeteaseEnsureResult = {
    ok: boolean;
    reason: NeteaseEnsureReason;
    message: string;
};

const INITIAL_QR: NeteaseQrState = {
    status: 'loading',
    image: null,
    message: ''
};

const INITIAL_WEBSITE: NeteaseWebsiteState = {
    status: 'unknown',
    loggedIn: false,
    bound: false,
    boundUid: null,
    name: '',
    error: null,
    syncing: false,
    syncError: null
};

type WebsiteMe = {
    username?: string | null;
    display_name?: string | null;
};

const WEBSITE_ME_PATH = '/api/local/me';
const WEBSITE_STATE_PATH = '/api/music/state';
const WEBSITE_BIND_PATH = '/api/music/bind/netease';

/** 账号 uid 可能是数字也可能是字符串，比较前统一成字符串。 */
function sameAccount(
    boundUid: string | null,
    session: NeteaseSession | null
): boolean {
    if (!boundUid || !session?.uid) {
        return true;
    }
    return boundUid === String(session.uid);
}

export function useNeteaseMusic() {
    const [phase, setPhase] = useState<NeteasePhase>('booting');
    const [session, setSession] = useState<NeteaseSession | null>(null);
    const [loginOpen, setLoginOpen] = useState(false);
    const [qrNonce, setQrNonce] = useState(0);
    const [qr, setQr] = useState<NeteaseQrState>(INITIAL_QR);
    const [website, setWebsite] =
        useState<NeteaseWebsiteState>(INITIAL_WEBSITE);
    const [tab, setTab] = useState<NeteaseTab>('search');

    const [keyword, setKeyword] = useState('');
    const [searchSongs, setSearchSongs] = useState<NeteaseSong[]>([]);
    const [searchSongCount, setSearchSongCount] = useState(0);
    const [searched, setSearched] = useState(false);
    const [searchLoading, setSearchLoading] = useState(false);
    const [searchLoadingMore, setSearchLoadingMore] = useState(false);
    const [searchError, setSearchError] = useState<NeteaseErrorState | null>(
        null
    );

    const [dailySongs, setDailySongs] = useState<NeteaseSong[]>([]);
    const [dailyDate, setDailyDate] = useState('');
    const [dailyLoading, setDailyLoading] = useState(false);
    const [dailyLoaded, setDailyLoaded] = useState(false);
    const [dailyError, setDailyError] = useState<NeteaseErrorState | null>(
        null
    );

    const [createdPlaylists, setCreatedPlaylists] = useState<NeteasePlaylist[]>(
        []
    );
    const [collectedPlaylists, setCollectedPlaylists] = useState<
        NeteasePlaylist[]
    >([]);
    const [playlistsLoading, setPlaylistsLoading] = useState(false);
    const [playlistsLoaded, setPlaylistsLoaded] = useState(false);
    const [playlistsError, setPlaylistsError] =
        useState<NeteaseErrorState | null>(null);

    const [playlistDetail, setPlaylistDetail] =
        useState<NeteasePlaylistDetail | null>(null);
    const [playlistLoading, setPlaylistLoading] = useState(false);
    const [playlistError, setPlaylistError] =
        useState<NeteaseErrorState | null>(null);

    // 报错处理要读「当前有没有会话」，用 ref 免得每个回调都跟着 session 重建
    const sessionRef = useRef<NeteaseSession | null>(null);
    useEffect(() => {
        sessionRef.current = session;
    }, [session]);

    const resetData = useCallback(() => {
        setSearchSongs([]);
        setSearchSongCount(0);
        setSearched(false);
        setSearchLoading(false);
        setSearchLoadingMore(false);
        setSearchError(null);
        setDailySongs([]);
        setDailyDate('');
        setDailyLoading(false);
        setDailyLoaded(false);
        setDailyError(null);
        setCreatedPlaylists([]);
        setCollectedPlaylists([]);
        setPlaylistsLoading(false);
        setPlaylistsLoaded(false);
        setPlaylistsError(null);
        setPlaylistDetail(null);
        setPlaylistLoading(false);
        setPlaylistError(null);
    }, []);

    /** 登录态失效：清掉程序侧残留的 cookie，回登录卡片换一张二维码。 */
    const expireSession = useCallback(() => {
        void neteaseLogout().catch(() => undefined);
        resetData();
        sessionRef.current = null;
        setSession(null);
        setPhase('logged_out');
        setQrNonce((current) => current + 1);
    }, [resetData]);

    /** 命令报错：登录态失效回登录卡片，其余交给调用方展示。 */
    const handleCommandError = useCallback(
        (error: unknown, setError: (state: NeteaseErrorState) => void) => {
            if (isSessionExpiredError(error) && sessionRef.current) {
                expireSession();
                return;
            }
            setError({ message: neteaseErrorMessage(error) });
        },
        [expireSession]
    );

    const loadDaily = useCallback(async () => {
        setDailyLoading(true);
        setDailyError(null);
        try {
            const result = await neteaseDailyRecommend();
            setDailySongs(result.songs);
            setDailyDate(result.date);
            setDailyLoaded(true);
        } catch (error) {
            handleCommandError(error, setDailyError);
        } finally {
            setDailyLoading(false);
        }
    }, [handleCommandError]);

    const loadPlaylists = useCallback(async () => {
        setPlaylistsLoading(true);
        setPlaylistsError(null);
        try {
            const result = await neteaseMyPlaylists();
            setCreatedPlaylists(result.created);
            setCollectedPlaylists(result.collected);
            setPlaylistsLoaded(true);
        } catch (error) {
            handleCommandError(error, setPlaylistsError);
        } finally {
            setPlaylistsLoading(false);
        }
    }, [handleCommandError]);

    const loadAll = useCallback(() => {
        void loadDaily();
        void loadPlaylists();
    }, [loadDaily, loadPlaylists]);

    const refreshWebsite =
        useCallback(async (): Promise<NeteaseWebsiteSnapshot | null> => {
            setWebsite((current) => ({
                ...current,
                status: 'checking',
                error: null
            }));
            try {
                const me = await freeggGet<WebsiteMe>(WEBSITE_ME_PATH);
                const state = await freeggGet<MusicState>(WEBSITE_STATE_PATH);
                if (state.logged_in === false) {
                    setWebsite({
                        ...INITIAL_WEBSITE,
                        status: 'ready'
                    });
                    return { loggedIn: false, bound: false, boundUid: null };
                }
                const platform = getPlatformState(state, 'netease');
                const bound = platform?.bound === true;
                const boundUid =
                    bound && platform?.account?.uid
                        ? String(platform.account.uid)
                        : null;
                const snapshot: NeteaseWebsiteSnapshot = {
                    loggedIn: true,
                    bound,
                    boundUid
                };
                setWebsite((current) => ({
                    ...current,
                    status: 'ready',
                    loggedIn: true,
                    bound,
                    boundUid,
                    name: me.display_name || me.username || '',
                    error: null
                }));
                return snapshot;
            } catch (error) {
                const info = readApiError(error);
                // 未登录时网站回 200 + success:false（或 401）：都按「网站没登录」处理
                if (info && (info.status === 200 || info.status === 401)) {
                    setWebsite({ ...INITIAL_WEBSITE, status: 'ready' });
                    return { loggedIn: false, bound: false, boundUid: null };
                }
                setWebsite((current) => ({
                    ...current,
                    status: 'error',
                    error: { message: info?.message ?? '' }
                }));
                return null;
            }
        }, []);

    /** 把本机登录的 cookie 导入网站绑定；成功后网站侧就是同一个网易云账号。 */
    const syncWebsite = useCallback(async (): Promise<NeteaseSyncResult> => {
        setWebsite((current) => ({
            ...current,
            syncing: true,
            syncError: null
        }));
        try {
            const cookie = await neteaseExportCookie();
            await freeggPost(WEBSITE_BIND_PATH, { mode: 'cookie', cookie });
            setWebsite((current) => ({
                ...current,
                status: 'ready',
                loggedIn: true,
                bound: true,
                boundUid: sessionRef.current?.uid
                    ? String(sessionRef.current.uid)
                    : current.boundUid,
                syncing: false,
                syncError: null
            }));
            return { ok: true, sessionExpired: false, message: '' };
        } catch (error) {
            if (isSessionExpiredError(error)) {
                // 没登录时导出 cookie 也会报这个：这时没有会话可清，别把搜索结果一起重置掉
                if (sessionRef.current) {
                    expireSession();
                }
                return { ok: false, sessionExpired: true, message: '' };
            }
            const info = readApiError(error);
            const message = info?.message ?? '';
            setWebsite((current) => ({
                ...current,
                syncing: false,
                syncError: { message }
            }));
            return { ok: false, sessionExpired: false, message };
        }
    }, [expireSession]);

    /** 生成播放链接前：网站要已登录，且绑定的就是本机这个网易云账号。 */
    const ensureWebsiteBound =
        useCallback(async (): Promise<NeteaseEnsureResult> => {
            const snapshot = await refreshWebsite();
            if (!snapshot) {
                return { ok: false, reason: 'check_failed', message: '' };
            }
            if (!snapshot.loggedIn) {
                return { ok: false, reason: 'not_logged_in', message: '' };
            }
            if (
                snapshot.bound &&
                sameAccount(snapshot.boundUid, sessionRef.current)
            ) {
                return { ok: true, reason: 'ready', message: '' };
            }
            // 网站没绑（或绑的是别的账号）：只有本机有网易云登录态才有 cookie 可同步
            if (!sessionRef.current) {
                return {
                    ok: false,
                    reason: 'netease_login_required',
                    message: ''
                };
            }
            const synced = await syncWebsite();
            if (synced.ok) {
                return { ok: true, reason: 'ready', message: '' };
            }
            return {
                ok: false,
                reason: synced.sessionExpired
                    ? 'session_expired'
                    : 'sync_failed',
                message: synced.message
            };
        }, [refreshWebsite, syncWebsite]);

    const applySession = useCallback(
        async (next: NeteaseSession) => {
            sessionRef.current = next;
            setSession(next);
            setPhase('logged_in');
            // 登录成功：登录对话框自己收起
            setLoginOpen(false);
            loadAll();
            // 刚登录：网站已登录且还没绑网易云，就顺手把本机 cookie 导过去
            const snapshot = await refreshWebsite();
            if (snapshot?.loggedIn && !snapshot.bound) {
                await syncWebsite();
            }
        },
        [loadAll, refreshWebsite, syncWebsite]
    );

    // 启动：只读本地会话，登录态是否真的有效交给后续接口报错来处理
    useEffect(() => {
        let active = true;
        const boot = async () => {
            try {
                const current = await neteaseSessionGet();
                if (!active) {
                    return;
                }
                if (current.loggedIn) {
                    sessionRef.current = current;
                    setSession(current);
                    setPhase('logged_in');
                    loadAll();
                } else {
                    setPhase('logged_out');
                }
            } catch {
                if (active) {
                    setPhase('logged_out');
                }
            }
            if (active) {
                void refreshWebsite();
            }
        };
        void boot();
        return () => {
            active = false;
        };
    }, [loadAll, refreshWebsite]);

    // 二维码：拉新码 → 每 2.5 秒轮询一次，登录成功 / 过期 / 卸载时停掉。
    // 只有登录对话框打开时才取码并轮询：关掉对话框就别在后台空转。
    useEffect(() => {
        if (phase !== 'logged_out' || !loginOpen) {
            return;
        }
        let cancelled = false;
        let unikey = '';
        let polling = false;
        let timer: ReturnType<typeof setInterval> | null = null;

        const stop = () => {
            if (timer !== null) {
                clearInterval(timer);
                timer = null;
            }
        };

        setQr(INITIAL_QR);

        const poll = async () => {
            // 上一次还没回来就别叠请求
            if (polling || !unikey) {
                return;
            }
            polling = true;
            try {
                const result = await neteaseQrPoll(unikey);
                if (cancelled) {
                    return;
                }
                if (result.status === 'confirmed') {
                    stop();
                    setQr((current) => ({ ...current, status: 'confirmed' }));
                    const confirmed =
                        result.session ?? (await neteaseSessionGet());
                    if (cancelled) {
                        return;
                    }
                    await applySession(confirmed);
                    return;
                }
                if (result.status === 'expired') {
                    stop();
                    setQr((current) => ({ ...current, status: 'expired' }));
                    return;
                }
                setQr((current) =>
                    current.status === 'loading' || current.status === 'failed'
                        ? current
                        : { ...current, status: result.status, message: '' }
                );
            } catch (error) {
                if (cancelled) {
                    return;
                }
                stop();
                setQr({
                    status: 'failed',
                    image: null,
                    message: neteaseErrorMessage(error)
                });
            } finally {
                polling = false;
            }
        };

        const start = async () => {
            try {
                const data = await neteaseQrNew();
                if (cancelled) {
                    return;
                }
                if (!data.unikey || !data.qrImageDataUrl) {
                    setQr({ status: 'failed', image: null, message: '' });
                    return;
                }
                unikey = data.unikey;
                setQr({
                    status: 'waiting',
                    image: data.qrImageDataUrl,
                    message: ''
                });
                timer = setInterval(() => {
                    void poll();
                }, NETEASE_QR_POLL_INTERVAL_MS);
            } catch (error) {
                if (cancelled) {
                    return;
                }
                setQr({
                    status: 'failed',
                    image: null,
                    message: neteaseErrorMessage(error)
                });
            }
        };
        void start();

        return () => {
            cancelled = true;
            stop();
        };
    }, [phase, qrNonce, applySession, loginOpen]);

    // 切到需要登录的页签时按需补数据（登录成功后已经预取过，这里只是兜底）
    useEffect(() => {
        if (phase !== 'logged_in') {
            return;
        }
        if (tab === 'daily' && !dailyLoaded && !dailyLoading) {
            void loadDaily();
        }
        if (
            (tab === 'created' || tab === 'collected') &&
            !playlistsLoaded &&
            !playlistsLoading
        ) {
            void loadPlaylists();
        }
    }, [
        dailyLoaded,
        dailyLoading,
        loadDaily,
        loadPlaylists,
        phase,
        playlistsLoaded,
        playlistsLoading,
        tab
    ]);

    const refreshQr = useCallback(() => {
        setQrNonce((current) => current + 1);
    }, []);

    const logout = useCallback(async () => {
        try {
            await neteaseLogout();
        } catch {
            // 本地登录态清不掉也不影响界面，照样回登录卡片
        }
        resetData();
        sessionRef.current = null;
        setSession(null);
        setPhase('logged_out');
        setQrNonce((current) => current + 1);
    }, [resetData]);

    const submitSearch = useCallback(async () => {
        const trimmed = keyword.trim();
        if (!trimmed || searchLoading) {
            return;
        }
        setSearchLoading(true);
        setSearchError(null);
        try {
            const result = await neteaseSearch({
                keyword: trimmed,
                limit: NETEASE_SEARCH_PAGE_SIZE,
                offset: 0
            });
            setSearchSongs(result.songs);
            setSearchSongCount(result.songCount);
            setSearched(true);
        } catch (error) {
            handleCommandError(error, setSearchError);
        } finally {
            setSearchLoading(false);
        }
    }, [handleCommandError, keyword, searchLoading]);

    const loadMoreSearch = useCallback(async () => {
        const trimmed = keyword.trim();
        if (!trimmed || searchLoading || searchLoadingMore) {
            return;
        }
        setSearchLoadingMore(true);
        setSearchError(null);
        try {
            const result = await neteaseSearch({
                keyword: trimmed,
                limit: NETEASE_SEARCH_PAGE_SIZE,
                offset: searchSongs.length
            });
            setSearchSongs((current) => [...current, ...result.songs]);
            setSearchSongCount(result.songCount);
        } catch (error) {
            handleCommandError(error, setSearchError);
        } finally {
            setSearchLoadingMore(false);
        }
    }, [
        handleCommandError,
        keyword,
        searchLoading,
        searchLoadingMore,
        searchSongs.length
    ]);

    const openPlaylist = useCallback(
        async (id: number) => {
            setPlaylistLoading(true);
            setPlaylistError(null);
            try {
                const detail = await neteasePlaylistDetail(id);
                setPlaylistDetail(detail);
            } catch (error) {
                setPlaylistDetail(null);
                handleCommandError(error, setPlaylistError);
            } finally {
                setPlaylistLoading(false);
            }
        },
        [handleCommandError]
    );

    const closePlaylist = useCallback(() => {
        setPlaylistDetail(null);
        setPlaylistError(null);
    }, []);

    return {
        phase,
        session,
        logout,
        /** 登录对话框是否打开；二维码只在它打开时取码并轮询。 */
        loginOpen,
        setLoginOpen,
        qr,
        refreshQr,
        website: {
            state: website,
            refresh: refreshWebsite,
            sync: syncWebsite,
            ensureBound: ensureWebsiteBound,
            /** 网站绑定的账号和本机不是同一个时要提示用户重新同步。 */
            sameAccount: sameAccount(website.boundUid, session)
        },
        tab,
        setTab,
        search: {
            keyword,
            setKeyword,
            songs: searchSongs,
            songCount: searchSongCount,
            searched,
            loading: searchLoading,
            loadingMore: searchLoadingMore,
            error: searchError,
            submit: submitSearch,
            loadMore: loadMoreSearch
        },
        daily: {
            date: dailyDate,
            songs: dailySongs,
            loading: dailyLoading,
            loaded: dailyLoaded,
            error: dailyError,
            reload: loadDaily
        },
        playlists: {
            created: createdPlaylists,
            collected: collectedPlaylists,
            loading: playlistsLoading,
            loaded: playlistsLoaded,
            error: playlistsError,
            reload: loadPlaylists
        },
        playlist: {
            detail: playlistDetail,
            loading: playlistLoading,
            error: playlistError,
            open: openPlaylist,
            close: closePlaylist
        },
        /** 试听 / 歌词是单曲级操作，界面直接调接口层。 */
        preview: {
            loadUrls: neteaseSongUrls,
            loadLyric: neteaseLyric
        }
    };
}

export type NeteaseMusicController = ReturnType<typeof useNeteaseMusic>;
