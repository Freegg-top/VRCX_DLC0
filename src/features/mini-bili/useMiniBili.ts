// 小B站页面的状态机：本地会话 → 扫码登录 → 各分区 / 页签的数据加载。
// 所有命令都走 miniBiliRepository；界面只读这里暴露的状态与动作。

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { copyTextToClipboard } from '@/services/clipboardService';

import {
    isMiniBiliLiveSort,
    isMiniBiliSearchOrder,
    isNotLoggedInError,
    mergeCards,
    mergeSessionProfile,
    nextHistoryViewAt,
    nextSearchPage,
    readBiliError,
    toFavoriteCards,
    toHistoryCards,
    toRankingCards,
    toRecommendCards,
    toSearchCards,
    toUploaderCards,
    type BiliMessageCategory,
    type MiniBiliCard,
    type MiniBiliLiveSort,
    type MiniBiliSearchOrder,
    type MiniBiliSection,
    type MiniBiliTab
} from './miniBiliModel';
import {
    biliDynamics,
    biliFavoriteFolders,
    biliFavoriteResources,
    biliHistory,
    biliLiveAreas,
    biliLiveRooms,
    biliLiveSearch,
    biliLogout,
    biliMessages,
    biliMessageSummary,
    biliNav,
    biliPlayUrls,
    biliQrNew,
    biliQrPoll,
    biliRanking,
    biliRecommend,
    biliSearch,
    biliSessionGet,
    biliUploaderVideos,
    biliVideoDetail,
    type BiliDynamicItem,
    type BiliFavoriteFolder,
    type BiliLiveArea,
    type BiliLiveRoom,
    type BiliMessageItem,
    type BiliSessionSummary,
    type BiliUnread
} from './miniBiliRepository';
import {
    consumeMiniBiliOpenRequest,
    subscribeMiniBiliOpenRequest,
    type MiniBiliOpenRequest
} from './pendingOpenRequest';

/** 扫码状态每 2 秒查一次，和 B 站网页端一致。 */
export const QR_POLL_INTERVAL_MS = 2000;

const HISTORY_PAGE_SIZE = 20;
const FAVORITE_PAGE_SIZE = 20;
const UPLOADER_PAGE_SIZE = 30;

/** null = 没有错误；空串 = 出错了但 B 站没给文案，界面退回通用提示。 */
export type MiniBiliErrorText = string | null;

export type MiniBiliQrState = {
    status: 'loading' | 'waiting' | 'scanned' | 'expired' | 'failed';
    image: string | null;
    error: MiniBiliErrorText;
};

export type MiniBiliListState<T = MiniBiliCard> = {
    items: T[];
    loading: boolean;
    loadingMore: boolean;
    error: MiniBiliErrorText;
    /** 拉过一次之后就不再自动拉，页签来回切换时避免重复请求。 */
    loaded: boolean;
    hasMore: boolean;
    page: number;
};

export type MiniBiliSearchState = MiniBiliListState & {
    keyword: string;
    order: MiniBiliSearchOrder;
    numResults: number;
};

export type MiniBiliHistoryState = MiniBiliListState & {
    /** 下一次翻页要传的游标。 */
    viewAt: number | null;
};

/** 直播搜索：`keyword` 为空表示还在看分区列表。 */
export type MiniBiliLiveSearchState = MiniBiliListState<BiliLiveRoom> & {
    keyword: string;
};

export type MiniBiliFavoritesState = {
    folders: BiliFavoriteFolder[];
    foldersLoading: boolean;
    foldersError: MiniBiliErrorText;
    foldersLoaded: boolean;
    folder: BiliFavoriteFolder | null;
    list: MiniBiliListState;
};

export type MiniBiliMessagesState = {
    unread: BiliUnread | null;
    total: number;
    /** 当前页签（四个分类之一）。 */
    category: BiliMessageCategory;
    /** 每个分类各存一份列表：来回切页签不用重拉。 */
    lists: Record<BiliMessageCategory, MiniBiliListState<BiliMessageItem>>;
    /** 未读汇总在拉取中。 */
    loading: boolean;
    error: MiniBiliErrorText;
    loaded: boolean;
};

export type MiniBiliDetailTarget = {
    bvid: string;
    cid: number | null;
};

export type MiniBiliUploaderTarget = {
    mid: number;
    name: string;
};

/** 自动暂停恢复时的轻量位置；播放中的目标不直接挂播放器，先显示「已恢复」提示。 */
export type MiniBiliRestorableView = {
    section: MiniBiliSection;
    tab: MiniBiliTab;
    searchDraft: string;
    detailTarget: MiniBiliDetailTarget | null;
    liveRoomTarget: BiliLiveRoom | null;
    uploaderTarget: MiniBiliUploaderTarget | null;
};

export type UseMiniBiliOptions = {
    initialView?: MiniBiliRestorableView | null;
};

function emptyFeed<T>(): MiniBiliListState<T> {
    return {
        items: [],
        loading: false,
        loadingMore: false,
        error: null,
        loaded: false,
        hasMore: false,
        page: 1
    };
}

const emptyList = emptyFeed<MiniBiliCard>;

function emptySearch(): MiniBiliSearchState {
    return { ...emptyList(), keyword: '', order: 'totalrank', numResults: 0 };
}

function emptyHistory(): MiniBiliHistoryState {
    return { ...emptyList(), viewAt: null };
}

function emptyLiveSearch(): MiniBiliLiveSearchState {
    return { ...emptyFeed<BiliLiveRoom>(), keyword: '' };
}

function emptyFavorites(): MiniBiliFavoritesState {
    return {
        folders: [],
        foldersLoading: false,
        foldersError: null,
        foldersLoaded: false,
        folder: null,
        list: emptyList()
    };
}

function emptyMessageLists(): Record<
    BiliMessageCategory,
    MiniBiliListState<BiliMessageItem>
> {
    return {
        reply: emptyFeed<BiliMessageItem>(),
        at: emptyFeed<BiliMessageItem>(),
        like: emptyFeed<BiliMessageItem>(),
        system: emptyFeed<BiliMessageItem>()
    };
}

function emptyMessages(): MiniBiliMessagesState {
    return {
        unread: null,
        total: 0,
        category: 'reply',
        lists: emptyMessageLists(),
        loading: false,
        error: null,
        loaded: false
    };
}

/** 「加载更多」时把新条目接到后面，同一个键只保留第一次出现的那条。 */
function appendUnique<T>(
    current: readonly T[],
    incoming: readonly T[],
    keyOf: (item: T) => string
): T[] {
    const seen = new Set(current.map(keyOf));
    const merged = [...current];
    for (const item of incoming) {
        const key = keyOf(item);
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        merged.push(item);
    }
    return merged;
}

export function useMiniBili(options: UseMiniBiliOptions = {}) {
    const { t } = useTranslation();
    const initialView = options.initialView ?? null;

    const [session, setSession] = useState<BiliSessionSummary | null>(null);
    const [sessionLoading, setSessionLoading] = useState(true);
    const [loginDialogOpen, setLoginDialogOpen] = useState(false);
    const [qr, setQr] = useState<MiniBiliQrState | null>(null);
    const [qrNonce, setQrNonce] = useState(0);

    const [section, setSection] = useState<MiniBiliSection>(
        () => initialView?.section ?? 'video'
    );
    // 定位为「自己的收藏」：默认落在「收藏」，不再默认拉推荐流。
    const [tab, setTab] = useState<MiniBiliTab>(
        () => initialView?.tab ?? 'favorites'
    );
    const [recommend, setRecommend] = useState<MiniBiliListState>(emptyList);
    const [ranking, setRanking] = useState<MiniBiliListState>(emptyList);
    const [search, setSearch] = useState<MiniBiliSearchState>(emptySearch);
    const [searchDraft, setSearchDraft] = useState(
        () => initialView?.searchDraft ?? ''
    );
    const [history, setHistory] = useState<MiniBiliHistoryState>(emptyHistory);
    const [favorites, setFavorites] =
        useState<MiniBiliFavoritesState>(emptyFavorites);

    const [liveAreas, setLiveAreas] = useState<BiliLiveArea[]>([]);
    const [liveAreasLoading, setLiveAreasLoading] = useState(false);
    const [liveAreasError, setLiveAreasError] =
        useState<MiniBiliErrorText>(null);
    const [liveAreasLoaded, setLiveAreasLoaded] = useState(false);
    const [liveAreaId, setLiveAreaId] = useState(0);
    const [liveSort, setLiveSort] = useState<MiniBiliLiveSort>('online');
    const [rooms, setRooms] =
        useState<MiniBiliListState<BiliLiveRoom>>(emptyFeed);
    const [liveSearchDraft, setLiveSearchDraft] = useState('');
    const [liveSearch, setLiveSearch] =
        useState<MiniBiliLiveSearchState>(emptyLiveSearch);

    const [dynamics, setDynamics] =
        useState<MiniBiliListState<BiliDynamicItem>>(emptyFeed);
    const [messages, setMessages] =
        useState<MiniBiliMessagesState>(emptyMessages);

    const [uploaderTarget, setUploaderTarget] =
        useState<MiniBiliUploaderTarget | null>(
            () => initialView?.uploaderTarget ?? null
        );
    const [uploader, setUploader] = useState<MiniBiliListState>(emptyList);

    const [detailTarget, setDetailTarget] =
        useState<MiniBiliDetailTarget | null>(null);
    /** 正在观看的直播房间；null = 还在列表里。 */
    const [liveRoomTarget, setLiveRoomTarget] = useState<BiliLiveRoom | null>(
        null
    );
    const [pendingLink, setPendingLink] = useState<string | null>(null);
    const [actionError, setActionError] = useState<MiniBiliErrorText>(null);

    const inFlightRef = useRef<Record<string, boolean>>({});
    const pendingLinkRef = useRef<string | null>(null);

    const loggedIn = session?.loggedIn === true;
    /** 登录弹窗打开且还没登录时才拉二维码。 */
    const qrActive = loginDialogOpen && !loggedIn;

    /** 同一个列表同一时间只允许一个请求在途，免得连点「加载更多」时叠在一起。 */
    const begin = useCallback((key: string) => {
        if (inFlightRef.current[key]) {
            return false;
        }
        inFlightRef.current[key] = true;
        return true;
    }, []);

    const end = useCallback((key: string) => {
        inFlightRef.current[key] = false;
    }, []);

    /** 登录态失效：清掉本地会话与需要登录的数据，界面回到未登录的一行提示。 */
    const expireSession = useCallback(() => {
        setSession(null);
        setLoginDialogOpen(false);
        setQr(null);
        setHistory(emptyHistory());
        setFavorites(emptyFavorites());
        setDynamics(emptyFeed<BiliDynamicItem>());
        setMessages(emptyMessages());
        setDetailTarget(null);
        // 本机 cookie 已经失效，顺手删掉，免得下次启动又带着它
        void biliLogout().catch(() => undefined);
    }, []);

    /**
     * 统一的错误出口：登录态失效时清会话并返回 null（界面不再显示），
     * 否则返回 B 站自己的说明（可能为空串，界面退回通用提示）。
     */
    const describeError = useCallback(
        (error: unknown): MiniBiliErrorText => {
            if (isNotLoggedInError(error)) {
                expireSession();
                return null;
            }
            return readBiliError(error).message ?? '';
        },
        [expireSession]
    );

    const refreshProfile = useCallback(async () => {
        try {
            const profile = await biliNav();
            setSession((current) =>
                current ? mergeSessionProfile(current, profile) : current
            );
        } catch (error) {
            // 只有登录态失效才清会话；网络类失败保留本地会话，界面照常可用
            if (isNotLoggedInError(error)) {
                expireSession();
            }
        }
    }, [expireSession]);

    // 启动：先读本地会话（不发网络请求），登录过再用 nav 补头像与等级
    useEffect(() => {
        let active = true;
        const boot = async () => {
            setSessionLoading(true);
            try {
                const local = await biliSessionGet();
                if (!active) {
                    return;
                }
                if (!local.loggedIn) {
                    setSession(null);
                    return;
                }
                setSession(local);
                await refreshProfile();
            } catch {
                if (!active) {
                    return;
                }
                setSession(null);
            } finally {
                if (active) {
                    setSessionLoading(false);
                }
            }
        };
        void boot();
        return () => {
            active = false;
        };
    }, [refreshProfile]);

    // 登录弹窗打开期间：拉二维码 → 每 2 秒查一次扫码状态
    useEffect(() => {
        if (!qrActive) {
            setQr(null);
            return;
        }
        let cancelled = false;
        let qrcodeKey = '';
        let polling = false;
        let timer: ReturnType<typeof setInterval> | null = null;

        const stop = () => {
            if (timer !== null) {
                clearInterval(timer);
                timer = null;
            }
        };

        const poll = async () => {
            if (cancelled || polling || !qrcodeKey) {
                return;
            }
            polling = true;
            try {
                const result = await biliQrPoll({ qrcodeKey });
                if (cancelled) {
                    return;
                }
                if (result.status === 'confirmed') {
                    stop();
                    if (result.session?.loggedIn) {
                        setQr(null);
                        setSession(result.session);
                        setLoginDialogOpen(false);
                        // 登录后让需要登录的分区重新拉数据
                        setHistory(emptyHistory());
                        setFavorites(emptyFavorites());
                        setDynamics(emptyFeed<BiliDynamicItem>());
                        setMessages(emptyMessages());
                        void refreshProfile();
                        return;
                    }
                    // 确认了却没带回会话：让用户换一张二维码重来，别停在转圈上
                    setQr({ status: 'failed', image: null, error: '' });
                    return;
                }
                if (
                    result.status === 'waiting' ||
                    result.status === 'scanned'
                ) {
                    // 先存成局部常量：回调里读 result.status 会丢掉上面的收窄
                    const scanned = result.status;
                    setQr((current) =>
                        current
                            ? { ...current, status: scanned, error: null }
                            : current
                    );
                    return;
                }
                // 过期或未知状态：停轮询，等用户手动换一张
                stop();
                setQr((current) =>
                    current
                        ? { ...current, status: 'expired', error: null }
                        : current
                );
            } catch (error) {
                if (cancelled) {
                    return;
                }
                stop();
                setQr((current) =>
                    current
                        ? {
                              ...current,
                              status: 'failed',
                              error: describeError(error)
                          }
                        : current
                );
            } finally {
                polling = false;
            }
        };

        const start = async () => {
            setQr({ status: 'loading', image: null, error: null });
            try {
                const code = await biliQrNew();
                if (cancelled) {
                    return;
                }
                qrcodeKey = code.qrcodeKey;
                setQr({
                    status: 'waiting',
                    image: code.qrImageDataUrl,
                    error: null
                });
                timer = setInterval(() => {
                    void poll();
                }, QR_POLL_INTERVAL_MS);
            } catch (error) {
                if (cancelled) {
                    return;
                }
                setQr({
                    status: 'failed',
                    image: null,
                    error: describeError(error)
                });
            }
        };
        void start();

        return () => {
            cancelled = true;
            stop();
        };
    }, [describeError, qrActive, qrNonce, refreshProfile]);

    // ───────────── 视频页签的数据加载 ─────────────

    const loadRecommend = useCallback(
        async (page: number, append: boolean) => {
            if (!begin('recommend')) {
                return;
            }
            setRecommend((current) => ({
                ...current,
                loading: !append,
                loadingMore: append,
                error: null
            }));
            try {
                const items = await biliRecommend({ page });
                const cards = toRecommendCards(items);
                setRecommend((current) => ({
                    ...current,
                    items: append ? mergeCards(current.items, cards) : cards,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    hasMore: cards.length > 0,
                    page
                }));
            } catch (error) {
                const message = describeError(error);
                setRecommend((current) => ({
                    ...current,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    error: message
                }));
            } finally {
                end('recommend');
            }
        },
        [begin, describeError, end]
    );

    const loadRanking = useCallback(async () => {
        if (!begin('ranking')) {
            return;
        }
        setRanking((current) => ({ ...current, loading: true, error: null }));
        try {
            const items = await biliRanking();
            setRanking({
                items: toRankingCards(items),
                loading: false,
                loadingMore: false,
                error: null,
                loaded: true,
                hasMore: false,
                page: 1
            });
        } catch (error) {
            const message = describeError(error);
            setRanking((current) => ({
                ...current,
                loading: false,
                loadingMore: false,
                loaded: true,
                error: message
            }));
        } finally {
            end('ranking');
        }
    }, [begin, describeError, end]);

    const runSearch = useCallback(
        async (
            keyword: string,
            order: MiniBiliSearchOrder,
            page: number,
            append: boolean
        ) => {
            const trimmed = keyword.trim();
            if (!trimmed || !begin('search')) {
                return;
            }
            setSearch((current) => ({
                ...current,
                keyword: trimmed,
                order,
                loading: !append,
                loadingMore: append,
                error: null
            }));
            try {
                const result = await biliSearch({
                    keyword: trimmed,
                    page,
                    order
                });
                const cards = toSearchCards(result.result);
                setSearch((current) => ({
                    ...current,
                    keyword: trimmed,
                    order,
                    items: append ? mergeCards(current.items, cards) : cards,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    hasMore:
                        nextSearchPage(result) !== null && cards.length > 0,
                    page: result.page > 0 ? result.page : page,
                    numResults: result.numResults
                }));
            } catch (error) {
                const message = describeError(error);
                setSearch((current) => ({
                    ...current,
                    keyword: trimmed,
                    order,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    error: message
                }));
            } finally {
                end('search');
            }
        },
        [begin, describeError, end]
    );

    const loadHistory = useCallback(
        async (viewAt: number | null, append: boolean) => {
            if (!begin('history')) {
                return;
            }
            setHistory((current) => ({
                ...current,
                loading: !append,
                loadingMore: append,
                error: null
            }));
            try {
                const result = await biliHistory({
                    viewAt: viewAt ?? undefined,
                    pageSize: HISTORY_PAGE_SIZE
                });
                const cards = toHistoryCards(result.list);
                const next = nextHistoryViewAt(result);
                setHistory((current) => ({
                    ...current,
                    items: append ? mergeCards(current.items, cards) : cards,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    hasMore: next !== null && cards.length > 0,
                    viewAt: next
                }));
            } catch (error) {
                const message = describeError(error);
                setHistory((current) => ({
                    ...current,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    error: message
                }));
            } finally {
                end('history');
            }
        },
        [begin, describeError, end]
    );

    const loadFolders = useCallback(async () => {
        if (!begin('folders')) {
            return;
        }
        setFavorites((current) => ({
            ...current,
            foldersLoading: true,
            foldersError: null
        }));
        try {
            const result = await biliFavoriteFolders();
            setFavorites((current) => ({
                ...current,
                folders: result.list,
                foldersLoading: false,
                foldersLoaded: true
            }));
        } catch (error) {
            const message = describeError(error);
            setFavorites((current) => ({
                ...current,
                foldersLoading: false,
                foldersLoaded: true,
                foldersError: message
            }));
        } finally {
            end('folders');
        }
    }, [begin, describeError, end]);

    const loadFolderResources = useCallback(
        async (folderId: number, page: number, append: boolean) => {
            if (!begin('folderResources')) {
                return;
            }
            setFavorites((current) => ({
                ...current,
                list: {
                    ...current.list,
                    loading: !append,
                    loadingMore: append,
                    error: null
                }
            }));
            try {
                const result = await biliFavoriteResources({
                    folderId,
                    page,
                    pageSize: FAVORITE_PAGE_SIZE
                });
                const cards = toFavoriteCards(result.medias);
                setFavorites((current) => ({
                    ...current,
                    list: {
                        ...current.list,
                        items: append
                            ? mergeCards(current.list.items, cards)
                            : cards,
                        loading: false,
                        loadingMore: false,
                        loaded: true,
                        hasMore: result.hasMore && cards.length > 0,
                        page
                    }
                }));
            } catch (error) {
                const message = describeError(error);
                setFavorites((current) => ({
                    ...current,
                    list: {
                        ...current.list,
                        loading: false,
                        loadingMore: false,
                        loaded: true,
                        error: message
                    }
                }));
            } finally {
                end('folderResources');
            }
        },
        [begin, describeError, end]
    );

    // ───────────── 直播 / 动态 / 消息 / UP 主 ─────────────

    const loadLiveAreas = useCallback(async () => {
        if (!begin('liveAreas')) {
            return;
        }
        setLiveAreasLoading(true);
        setLiveAreasError(null);
        try {
            const areas = await biliLiveAreas();
            setLiveAreas(areas);
            setLiveAreasLoaded(true);
        } catch (error) {
            setLiveAreasError(describeError(error));
            setLiveAreasLoaded(true);
        } finally {
            setLiveAreasLoading(false);
            end('liveAreas');
        }
    }, [begin, describeError, end]);

    const loadRooms = useCallback(
        async (
            areaId: number,
            sort: MiniBiliLiveSort,
            page: number,
            append: boolean
        ) => {
            if (!begin('rooms')) {
                return;
            }
            setRooms((current) => ({
                ...current,
                loading: !append,
                loadingMore: append,
                error: null
            }));
            try {
                const result = await biliLiveRooms({ areaId, page, sort });
                setRooms((current) => ({
                    ...current,
                    items: append
                        ? appendUnique(current.items, result.rooms, (room) =>
                              String(room.roomId)
                          )
                        : result.rooms,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    hasMore: result.hasMore && result.rooms.length > 0,
                    page
                }));
            } catch (error) {
                const message = describeError(error);
                setRooms((current) => ({
                    ...current,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    error: message
                }));
            } finally {
                end('rooms');
            }
        },
        [begin, describeError, end]
    );

    const loadLiveSearch = useCallback(
        async (keyword: string, page: number, append: boolean) => {
            if (!begin('liveSearch')) {
                return;
            }
            setLiveSearch((current) => ({
                ...current,
                keyword,
                loading: !append,
                loadingMore: append,
                error: null
            }));
            try {
                const result = await biliLiveSearch({ keyword, page });
                setLiveSearch((current) => ({
                    ...current,
                    keyword,
                    items: append
                        ? appendUnique(current.items, result.rooms, (room) =>
                              String(room.roomId)
                          )
                        : result.rooms,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    hasMore: result.hasMore && result.rooms.length > 0,
                    page
                }));
            } catch (error) {
                const message = describeError(error);
                setLiveSearch((current) => ({
                    ...current,
                    keyword,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    error: message
                }));
            } finally {
                end('liveSearch');
            }
        },
        [begin, describeError, end]
    );

    const loadDynamics = useCallback(
        async (page: number, append: boolean) => {
            if (!begin('dynamics')) {
                return;
            }
            setDynamics((current) => ({
                ...current,
                loading: !append,
                loadingMore: append,
                error: null
            }));
            try {
                const result = await biliDynamics({ page });
                setDynamics((current) => ({
                    ...current,
                    items: append
                        ? appendUnique(current.items, result.items, (item) =>
                              item.id ? item.id : `${item.timestamp ?? ''}`
                          )
                        : result.items,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    hasMore: result.hasMore && result.items.length > 0,
                    page
                }));
            } catch (error) {
                const message = describeError(error);
                setDynamics((current) => ({
                    ...current,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    error: message
                }));
            } finally {
                end('dynamics');
            }
        },
        [begin, describeError, end]
    );

    const loadMessageSummary = useCallback(async () => {
        if (!begin('messageSummary')) {
            return;
        }
        setMessages((current) => ({
            ...current,
            loading: true,
            error: null
        }));
        try {
            const summary = await biliMessageSummary();
            setMessages((current) => ({
                ...current,
                unread: summary.unread,
                total: summary.total,
                loading: false,
                error: null,
                loaded: true
            }));
        } catch (error) {
            const message = describeError(error);
            setMessages((current) => ({
                ...current,
                loading: false,
                loaded: true,
                error: message
            }));
        } finally {
            end('messageSummary');
        }
    }, [begin, describeError, end]);

    /** 某个分类的消息列表；每个分类各有一把在途锁。 */
    const loadMessageList = useCallback(
        async (
            category: BiliMessageCategory,
            page: number,
            append: boolean
        ) => {
            if (!begin(`messages:${category}`)) {
                return;
            }
            setMessages((current) => ({
                ...current,
                lists: {
                    ...current.lists,
                    [category]: {
                        ...current.lists[category],
                        loading: !append,
                        loadingMore: append,
                        error: null
                    }
                }
            }));
            try {
                const result = await biliMessages({ category, page });
                setMessages((current) => {
                    const list = current.lists[category];
                    return {
                        ...current,
                        lists: {
                            ...current.lists,
                            [category]: {
                                ...list,
                                items: append
                                    ? appendUnique(
                                          list.items,
                                          result.items,
                                          (item) =>
                                              item.id ||
                                              `${item.timestamp ?? ''}-${item.text}`
                                      )
                                    : result.items,
                                loading: false,
                                loadingMore: false,
                                loaded: true,
                                hasMore:
                                    result.hasMore && result.items.length > 0,
                                page
                            }
                        }
                    };
                });
            } catch (error) {
                const message = describeError(error);
                setMessages((current) => ({
                    ...current,
                    lists: {
                        ...current.lists,
                        [category]: {
                            ...current.lists[category],
                            loading: false,
                            loadingMore: false,
                            loaded: true,
                            error: message
                        }
                    }
                }));
            } finally {
                end(`messages:${category}`);
            }
        },
        [begin, describeError, end]
    );

    const loadUploader = useCallback(
        async (mid: number, page: number, append: boolean) => {
            if (!begin('uploader')) {
                return;
            }
            setUploader((current) => ({
                ...current,
                loading: !append,
                loadingMore: append,
                error: null
            }));
            try {
                const result = await biliUploaderVideos({
                    mid,
                    page,
                    pageSize: UPLOADER_PAGE_SIZE
                });
                const cards = toUploaderCards(result.videos);
                setUploader((current) => ({
                    ...current,
                    items: append ? mergeCards(current.items, cards) : cards,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    hasMore: result.hasMore && cards.length > 0,
                    page
                }));
            } catch (error) {
                const message = describeError(error);
                setUploader((current) => ({
                    ...current,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    error: message
                }));
            } finally {
                end('uploader');
            }
        },
        [begin, describeError, end]
    );

    // 分区 / 页签首次进入才拉数据；历史记录、收藏夹、动态与消息要等登录
    useEffect(() => {
        if (sessionLoading) {
            return;
        }
        if (uploaderTarget) {
            if (!uploader.loaded && !uploader.loading) {
                void loadUploader(uploaderTarget.mid, 1, false);
            }
            return;
        }
        if (section === 'live') {
            if (!liveAreasLoaded && !liveAreasLoading) {
                void loadLiveAreas();
            }
            if (!rooms.loaded && !rooms.loading) {
                void loadRooms(liveAreaId, liveSort, 1, false);
            }
            return;
        }
        if (section === 'dynamic') {
            if (loggedIn && !dynamics.loaded && !dynamics.loading) {
                void loadDynamics(1, false);
            }
            return;
        }
        if (section === 'message') {
            if (!loggedIn) {
                return;
            }
            if (!messages.loaded && !messages.loading) {
                void loadMessageSummary();
            }
            const list = messages.lists[messages.category];
            if (!list.loaded && !list.loading) {
                void loadMessageList(messages.category, 1, false);
            }
            return;
        }
        if (tab === 'recommend') {
            if (!recommend.loaded && !recommend.loading) {
                void loadRecommend(1, false);
            }
            return;
        }
        if (tab === 'ranking') {
            if (!ranking.loaded && !ranking.loading) {
                void loadRanking();
            }
            return;
        }
        if (!loggedIn) {
            return;
        }
        if (tab === 'history') {
            if (!history.loaded && !history.loading) {
                void loadHistory(null, false);
            }
            return;
        }
        if (tab === 'favorites') {
            if (!favorites.foldersLoaded && !favorites.foldersLoading) {
                void loadFolders();
            }
        }
    }, [
        dynamics.loaded,
        dynamics.loading,
        favorites.foldersLoaded,
        favorites.foldersLoading,
        history.loaded,
        history.loading,
        liveAreaId,
        liveAreasLoaded,
        liveAreasLoading,
        liveSort,
        loadDynamics,
        loadFolders,
        loadHistory,
        loadLiveAreas,
        loadMessageList,
        loadMessageSummary,
        loadRanking,
        loadRecommend,
        loadRooms,
        loadUploader,
        loggedIn,
        messages.category,
        messages.lists,
        messages.loaded,
        messages.loading,
        ranking.loaded,
        ranking.loading,
        recommend.loaded,
        recommend.loading,
        rooms.loaded,
        rooms.loading,
        section,
        sessionLoading,
        tab,
        uploader.loaded,
        uploader.loading,
        uploaderTarget
    ]);

    // ───────────── 动作 ─────────────

    const selectSection = useCallback((next: MiniBiliSection) => {
        setSection(next);
    }, []);

    const selectTab = useCallback((next: MiniBiliTab) => {
        setTab(next);
    }, []);

    const loadMoreRecommend = useCallback(() => {
        if (recommend.loading || recommend.loadingMore || !recommend.hasMore) {
            return;
        }
        void loadRecommend(recommend.page + 1, true);
    }, [loadRecommend, recommend]);

    const reloadRecommend = useCallback(() => {
        void loadRecommend(1, false);
    }, [loadRecommend]);

    /**
     * 「刷新」：首页推荐没有真正的页码，`page` 是 `fresh_idx` 刷新批次游标，
     * 用同一个值会拿回同一批内容，所以这里换下一个批次重新拉一遍。
     */
    const refreshRecommend = useCallback(() => {
        void loadRecommend(recommend.page + 1, false);
    }, [loadRecommend, recommend.page]);

    const reloadRanking = useCallback(() => {
        void loadRanking();
    }, [loadRanking]);

    const submitSearch = useCallback(() => {
        void runSearch(searchDraft, search.order, 1, false);
    }, [runSearch, search.order, searchDraft]);

    const loadMoreSearch = useCallback(() => {
        if (search.loading || search.loadingMore || !search.hasMore) {
            return;
        }
        void runSearch(search.keyword, search.order, search.page + 1, true);
    }, [runSearch, search]);

    const selectSearchOrder = useCallback(
        (value: string) => {
            if (!isMiniBiliSearchOrder(value) || value === search.order) {
                return;
            }
            setSearch((current) => ({ ...current, order: value }));
            if (search.keyword) {
                void runSearch(search.keyword, value, 1, false);
            }
        },
        [runSearch, search.keyword, search.order]
    );

    const loadMoreHistory = useCallback(() => {
        if (history.loading || history.loadingMore || !history.hasMore) {
            return;
        }
        void loadHistory(history.viewAt, true);
    }, [history, loadHistory]);

    const reloadHistory = useCallback(() => {
        void loadHistory(null, false);
    }, [loadHistory]);

    const openFolder = useCallback(
        (folder: BiliFavoriteFolder) => {
            setFavorites((current) => ({
                ...current,
                folder,
                list: emptyList()
            }));
            void loadFolderResources(folder.id, 1, false);
        },
        [loadFolderResources]
    );

    const closeFolder = useCallback(() => {
        setFavorites((current) => ({
            ...current,
            folder: null,
            list: emptyList()
        }));
    }, []);

    const loadMoreFolder = useCallback(() => {
        const folder = favorites.folder;
        const list = favorites.list;
        if (!folder || list.loading || list.loadingMore || !list.hasMore) {
            return;
        }
        void loadFolderResources(folder.id, list.page + 1, true);
    }, [favorites.folder, favorites.list, loadFolderResources]);

    const reloadFolder = useCallback(() => {
        const folder = favorites.folder;
        if (!folder) {
            return;
        }
        void loadFolderResources(folder.id, 1, false);
    }, [favorites.folder, loadFolderResources]);

    const reloadFolders = useCallback(() => {
        void loadFolders();
    }, [loadFolders]);

    /** 退出直播搜索，回到分区列表。 */
    const clearLiveSearch = useCallback(() => {
        setLiveSearchDraft('');
        setLiveSearch(emptyLiveSearch());
    }, []);

    const selectLiveArea = useCallback((areaId: number) => {
        setLiveAreaId(areaId);
        setRooms(emptyFeed<BiliLiveRoom>());
        // 换分区就是退出搜索：搜索结果跟分区无关。
        setLiveSearchDraft('');
        setLiveSearch(emptyLiveSearch());
    }, []);

    const selectLiveSort = useCallback((value: string) => {
        if (!isMiniBiliLiveSort(value)) {
            return;
        }
        setLiveSort(value);
        setRooms(emptyFeed<BiliLiveRoom>());
        setLiveSearchDraft('');
        setLiveSearch(emptyLiveSearch());
    }, []);

    /** 「搜索」：空关键词等于退出搜索。 */
    const submitLiveSearch = useCallback(() => {
        const keyword = liveSearchDraft.trim();
        if (!keyword) {
            setLiveSearch(emptyLiveSearch());
            return;
        }
        void loadLiveSearch(keyword, 1, false);
    }, [liveSearchDraft, loadLiveSearch]);

    const loadMoreLiveSearch = useCallback(() => {
        if (
            !liveSearch.keyword ||
            liveSearch.loading ||
            liveSearch.loadingMore ||
            !liveSearch.hasMore
        ) {
            return;
        }
        void loadLiveSearch(liveSearch.keyword, liveSearch.page + 1, true);
    }, [liveSearch, loadLiveSearch]);

    const reloadLiveSearch = useCallback(() => {
        if (!liveSearch.keyword) {
            return;
        }
        void loadLiveSearch(liveSearch.keyword, 1, false);
    }, [liveSearch.keyword, loadLiveSearch]);

    const loadMoreRooms = useCallback(() => {
        if (rooms.loading || rooms.loadingMore || !rooms.hasMore) {
            return;
        }
        void loadRooms(liveAreaId, liveSort, rooms.page + 1, true);
    }, [liveAreaId, liveSort, loadRooms, rooms]);

    const reloadRooms = useCallback(() => {
        void loadRooms(liveAreaId, liveSort, 1, false);
    }, [liveAreaId, liveSort, loadRooms]);

    const reloadLiveAreas = useCallback(() => {
        void loadLiveAreas();
    }, [loadLiveAreas]);

    const loadMoreDynamics = useCallback(() => {
        if (dynamics.loading || dynamics.loadingMore || !dynamics.hasMore) {
            return;
        }
        void loadDynamics(dynamics.page + 1, true);
    }, [dynamics, loadDynamics]);

    const reloadDynamics = useCallback(() => {
        void loadDynamics(1, false);
    }, [loadDynamics]);

    const selectMessageCategory = useCallback((next: BiliMessageCategory) => {
        setMessages((current) =>
            current.category === next ? current : { ...current, category: next }
        );
    }, []);

    const loadMoreMessages = useCallback(() => {
        const list = messages.lists[messages.category];
        if (list.loading || list.loadingMore || !list.hasMore) {
            return;
        }
        void loadMessageList(messages.category, list.page + 1, true);
    }, [loadMessageList, messages.category, messages.lists]);

    /** 「刷新」：未读汇总与当前分类都从头再拉一遍。 */
    const reloadMessages = useCallback(() => {
        void loadMessageSummary();
        void loadMessageList(messages.category, 1, false);
    }, [loadMessageList, loadMessageSummary, messages.category]);

    const openUploader = useCallback((target: MiniBiliUploaderTarget) => {
        setUploaderTarget(target);
        setUploader(emptyList());
        setDetailTarget(null);
    }, []);

    const closeUploader = useCallback(() => {
        setUploaderTarget(null);
        setUploader(emptyList());
    }, []);

    const loadMoreUploader = useCallback(() => {
        if (!uploaderTarget) {
            return;
        }
        if (uploader.loading || uploader.loadingMore || !uploader.hasMore) {
            return;
        }
        void loadUploader(uploaderTarget.mid, uploader.page + 1, true);
    }, [loadUploader, uploader, uploaderTarget]);

    const reloadUploader = useCallback(() => {
        if (!uploaderTarget) {
            return;
        }
        void loadUploader(uploaderTarget.mid, 1, false);
    }, [loadUploader, uploaderTarget]);

    const showLogin = useCallback(() => {
        setLoginDialogOpen(true);
    }, []);

    const hideLogin = useCallback(() => {
        setLoginDialogOpen(false);
    }, []);

    const refreshQr = useCallback(() => {
        setQrNonce((current) => current + 1);
    }, []);

    const logout = useCallback(async () => {
        setSession(null);
        setLoginDialogOpen(false);
        setQr(null);
        setHistory(emptyHistory());
        setFavorites(emptyFavorites());
        setDynamics(emptyFeed<BiliDynamicItem>());
        setMessages(emptyMessages());
        setDetailTarget(null);
        setActionError(null);
        try {
            await biliLogout();
        } catch {
            // 清不掉本地登录态也不影响界面，照样回登录提示
        }
    }, []);

    /**
     * 一键解析：没有 cid 的条目先去详情里取，再拿 720P 的 mp4 直链并复制。
     * 卡片与详情弹窗共用这一个动作。
     */
    const copyPlayLink = useCallback(
        async (target: MiniBiliDetailTarget) => {
            const bvid = String(target.bvid ?? '').trim();
            if (!bvid || pendingLinkRef.current === bvid) {
                return;
            }
            pendingLinkRef.current = bvid;
            setPendingLink(bvid);
            setActionError(null);
            try {
                let cid = target.cid;
                if (!cid || cid <= 0) {
                    const detail = await biliVideoDetail({ bvid });
                    cid = detail.cid;
                }
                const play = await biliPlayUrls({ bvid, cid, dash: false });
                const url = play.durl[0]?.url;
                if (!url) {
                    throw new Error('bili:bad_response: 没有可用的播放地址');
                }
                await copyTextToClipboard(url, {
                    successMessage: t('view.mini_bili.link_copied'),
                    errorMessage: t('view.mini_bili.link_copy_failed')
                });
            } catch (error) {
                const message = describeError(error);
                if (message !== null) {
                    setActionError(message);
                }
            } finally {
                pendingLinkRef.current = null;
                setPendingLink(null);
            }
        },
        [describeError, t]
    );

    const openDetail = useCallback((card: MiniBiliCard) => {
        setDetailTarget({ bvid: card.bvid, cid: card.cid });
    }, []);

    /** 直接打开一个已保存的目标（自动暂停恢复时用，保留原分 P）。 */
    const openDetailTarget = useCallback((target: MiniBiliDetailTarget) => {
        setDetailTarget(target);
    }, []);

    /** 动态里的视频没有 cid：详情弹窗会自己去取。 */
    const openDetailByBvid = useCallback((bvid: string) => {
        const trimmed = String(bvid ?? '').trim();
        if (!trimmed) {
            return;
        }
        setDetailTarget({ bvid: trimmed, cid: null });
    }, []);

    const closeDetail = useCallback(() => {
        setDetailTarget(null);
    }, []);

    /** 「观看直播」：进直播观看页（列表状态原样留着，返回时还在原来的位置）。 */
    const openLiveRoom = useCallback((room: BiliLiveRoom) => {
        setLiveRoomTarget(room);
        setUploaderTarget(null);
        setDetailTarget(null);
    }, []);

    const closeLiveRoom = useCallback(() => {
        setLiveRoomTarget(null);
    }, []);

    /** 外部入口（「解析链接」弹窗）写进来的待打开请求：视频进播放页，直播间进观看页。 */
    const openRequested = useCallback((request: MiniBiliOpenRequest) => {
        setUploaderTarget(null);
        if (request.kind === 'video') {
            setLiveRoomTarget(null);
            setDetailTarget({ bvid: request.bvid, cid: request.cid });
            return;
        }
        setDetailTarget(null);
        // 直播间资料以观看页自己按房间号拉的为准；这里只给标题与主播名兜底。
        setLiveRoomTarget({
            roomId: request.roomId,
            title: request.title,
            uname: request.uname,
            cover: null,
            online: 0,
            areaName: '',
            liveStatus: request.liveStatus
        });
    }, []);

    // 挂载时取一次；页面已经挂着时（弹窗就是从页头打开的）由订阅者立刻取走。
    useEffect(() => {
        const consume = () => {
            const request = consumeMiniBiliOpenRequest();
            if (request) {
                openRequested(request);
            }
        };
        consume();
        return subscribeMiniBiliOpenRequest(consume);
    }, [openRequested]);

    return {
        session,
        sessionLoading,
        loggedIn,
        qr,
        loginDialogOpen: qrActive,
        showLogin,
        hideLogin,
        refreshQr,
        logout,
        section,
        selectSection,
        tab,
        selectTab,
        recommend,
        loadMoreRecommend,
        reloadRecommend,
        refreshRecommend,
        ranking,
        reloadRanking,
        search,
        searchDraft,
        setSearchDraft,
        submitSearch,
        loadMoreSearch,
        selectSearchOrder,
        history,
        loadMoreHistory,
        reloadHistory,
        favorites,
        openFolder,
        closeFolder,
        loadMoreFolder,
        reloadFolder,
        reloadFolders,
        liveAreas,
        liveAreasLoading,
        liveAreasError,
        liveAreasLoaded,
        reloadLiveAreas,
        liveAreaId,
        selectLiveArea,
        liveSort,
        selectLiveSort,
        rooms,
        loadMoreRooms,
        reloadRooms,
        liveSearchDraft,
        setLiveSearchDraft,
        liveSearch,
        submitLiveSearch,
        loadMoreLiveSearch,
        reloadLiveSearch,
        clearLiveSearch,
        dynamics,
        loadMoreDynamics,
        reloadDynamics,
        messages,
        selectMessageCategory,
        loadMoreMessages,
        reloadMessages,
        uploaderTarget,
        uploader,
        openUploader,
        closeUploader,
        loadMoreUploader,
        reloadUploader,
        detailTarget,
        openDetail,
        openDetailTarget,
        openDetailByBvid,
        closeDetail,
        liveRoomTarget,
        openLiveRoom,
        closeLiveRoom,
        pendingLink,
        copyPlayLink,
        actionError,
        describeError
    };
}

export type MiniBiliController = ReturnType<typeof useMiniBili>;
