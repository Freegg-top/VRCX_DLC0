// 小B站页面的界面：登录行 + 分区（视频 / 直播 / 动态 / 消息）+ 播放页 / 直播观看页。
//
// 列表的自动翻页、悬浮的「回到顶部 / 刷新」、UP 主主页、播放页与直播观看页都挂在这里；
// 数据与分页逻辑一律在 `useMiniBili` 里。
// 视觉走 BewlyCat 风格：变量在页面根元素上（见 `biliTheme`），控件用胶囊分段。

import {
    ArrowLeftIcon,
    InboxIcon,
    Link2Icon,
    PlayIcon,
    SearchIcon,
    TriangleAlertIcon
} from 'lucide-react';
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type FormEvent
} from 'react';
import { useTranslation } from 'react-i18next';

import {
    EmptyState,
    LoadingState,
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { useLinkParseStore } from '@/features/link-parse/linkParseStore';
import { BackgroundPlaybackToggle } from '@/features/media-auto-pause/MediaAutoPausedPlaceholder';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';

import {
    BiliTabs,
    BiliTabsList,
    BiliTabsPanel,
    BiliTabsTab
} from './BiliSegmented';
import {
    BILI_CARD_CLASS,
    BILI_MEDIA_CLASS,
    BILI_THEME_VARS
} from './biliTheme';
import { DynamicsPanel } from './DynamicsPanel';
import { ListFooter } from './ListFooter';
import { LivePanel } from './LivePanel';
import { LiveRoomPage } from './LiveRoomPage';
import { LoginDialog } from './LoginDialog';
import { LoginRow } from './LoginRow';
import { MessagePanel } from './MessagePanel';
import {
    isMiniBiliSection,
    isMiniBiliTab,
    MINI_BILI_SEARCH_ORDER_LABEL_KEYS,
    MINI_BILI_SEARCH_ORDERS,
    MINI_BILI_SECTION_LABEL_KEYS,
    MINI_BILI_SECTIONS,
    MINI_BILI_TAB_LABEL_KEYS,
    MINI_BILI_TABS,
    normalizeImageUrl,
    sectionNeedsLogin,
    tabNeedsLogin,
    type MiniBiliCard
} from './miniBiliModel';
import type { BiliFavoriteFolder } from './miniBiliRepository';
import { ScrollControls } from './ScrollControls';
import { UploaderPanel } from './UploaderPanel';
import {
    useMiniBili,
    type MiniBiliErrorText,
    type MiniBiliRestorableView,
    type MiniBiliListState,
    type MiniBiliUploaderTarget
} from './useMiniBili';
import { VideoGrid } from './VideoGrid';
import { VideoPage } from './VideoPage';

/** 列表往下滚过这么远才显示悬浮控件。 */
const SCROLL_CONTROLS_THRESHOLD = 240;

function ErrorLine({
    error,
    testId
}: {
    error: MiniBiliErrorText;
    testId: string;
}) {
    const { t } = useTranslation();
    if (error === null) {
        return null;
    }
    return (
        <p
            className="text-destructive flex shrink-0 items-start gap-1.5 text-xs break-words"
            role="alert"
            data-testid={testId}
        >
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0">
                {error || t('view.freegg_music.error_generic')}
            </span>
        </p>
    );
}

/** 需要登录的页签在未登录时的占位。 */
function LoginRequired({ onLogin }: { onLogin: () => void }) {
    const { t } = useTranslation();
    return (
        <EmptyState
            variant="panel"
            className="rounded-(--bili-radius-card) border border-dashed"
            icon={TriangleAlertIcon}
            title={t('view.mini_bili.login_required_title')}
            description={t('view.mini_bili.login_required_description')}
        >
            <Button
                type="button"
                size="sm"
                data-testid="mini-bili-login-action"
                onClick={onLogin}
            >
                {t('view.mini_bili.login_button')}
            </Button>
        </EmptyState>
    );
}

/** 列表区的加载 / 空 / 错误三态 + 卡片网格 + 自动翻页区。 */
function ListSection({
    state,
    emptyKey,
    onLoadMore,
    onRetry,
    loadMoreTestId,
    pendingLink,
    onOpen,
    onCopyLink,
    onOpenUploader
}: {
    state: MiniBiliListState;
    emptyKey: string;
    onLoadMore?: () => void;
    onRetry: () => void;
    loadMoreTestId: string;
    pendingLink: string | null;
    onOpen: (card: MiniBiliCard) => void;
    onCopyLink: (card: MiniBiliCard) => void;
    onOpenUploader?: (card: MiniBiliCard) => void;
}) {
    const { t } = useTranslation();

    if (state.loading && !state.items.length) {
        return (
            <LoadingState
                label={t('view.mini_bili.loading')}
                variant="panel"
                className="rounded-(--bili-radius-card) border border-dashed"
            />
        );
    }

    if (!state.items.length) {
        if (state.error !== null) {
            return (
                <EmptyState
                    variant="panel"
                    className="rounded-(--bili-radius-card) border border-dashed"
                    icon={TriangleAlertIcon}
                    title={t('view.freegg_music.error_generic')}
                    description={state.error || undefined}
                >
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="mini-bili-retry"
                        onClick={onRetry}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                </EmptyState>
            );
        }
        return (
            <EmptyState
                variant="panel"
                className="rounded-(--bili-radius-card) border border-dashed"
                icon={InboxIcon}
                title={t(emptyKey)}
            />
        );
    }

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <VideoGrid
                cards={state.items}
                pendingLink={pendingLink}
                onOpen={onOpen}
                onCopyLink={onCopyLink}
                onOpenUploader={onOpenUploader}
            />
            {onLoadMore ? (
                <ListFooter
                    loading={state.loading}
                    loadingMore={state.loadingMore}
                    error={state.error}
                    hasMore={state.hasMore}
                    itemCount={state.items.length}
                    onLoadMore={onLoadMore}
                    testId={loadMoreTestId}
                />
            ) : null}
        </div>
    );
}

function FolderGrid({
    folders,
    onOpen
}: {
    folders: readonly BiliFavoriteFolder[];
    onOpen: (folder: BiliFavoriteFolder) => void;
}) {
    const { t } = useTranslation();
    return (
        <div
            className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4"
            data-testid="mini-bili-folders"
        >
            {folders.map((folder) => {
                const cover = normalizeImageUrl(folder.cover);
                return (
                    <button
                        key={folder.id}
                        type="button"
                        className={cn(
                            'group focus-visible:ring-ring flex min-w-0 items-center gap-3 p-2 text-left transition-colors outline-none hover:bg-(--bili-surface-hover) focus-visible:ring-2',
                            BILI_CARD_CLASS
                        )}
                        data-testid="mini-bili-folder"
                        onClick={() => onOpen(folder)}
                    >
                        <div
                            className={cn(
                                'relative aspect-video w-28 shrink-0',
                                BILI_MEDIA_CLASS
                            )}
                        >
                            {cover ? (
                                <img
                                    className="size-full object-cover"
                                    src={cover}
                                    alt={folder.title}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                />
                            ) : null}
                        </div>
                        <div className="flex min-w-0 flex-col gap-1">
                            <span className="line-clamp-2 text-sm font-medium break-words">
                                {folder.title}
                            </span>
                            <span className="text-muted-foreground text-xs tabular-nums">
                                {t('view.mini_bili.folder_count', {
                                    count: folder.mediaCount
                                })}
                            </span>
                        </div>
                    </button>
                );
            })}
        </div>
    );
}

function FavoritesPanel({
    favorites,
    pendingLink,
    onOpenFolder,
    onCloseFolder,
    onLoadMore,
    onRetryFolder,
    onRetryFolders,
    onOpen,
    onCopyLink,
    onOpenUploader
}: {
    favorites: ReturnType<typeof useMiniBili>['favorites'];
    pendingLink: string | null;
    onOpenFolder: (folder: BiliFavoriteFolder) => void;
    onCloseFolder: () => void;
    onLoadMore: () => void;
    onRetryFolder: () => void;
    onRetryFolders: () => void;
    onOpen: (card: MiniBiliCard) => void;
    onCopyLink: (card: MiniBiliCard) => void;
    onOpenUploader: (card: MiniBiliCard) => void;
}) {
    const { t } = useTranslation();
    const folder = favorites.folder;

    if (!folder) {
        if (favorites.foldersLoading && !favorites.folders.length) {
            return (
                <LoadingState
                    label={t('view.mini_bili.loading')}
                    variant="panel"
                    className="rounded-(--bili-radius-card) border border-dashed"
                />
            );
        }
        if (!favorites.folders.length) {
            if (favorites.foldersError !== null) {
                return (
                    <EmptyState
                        variant="panel"
                        className="rounded-(--bili-radius-card) border border-dashed"
                        icon={TriangleAlertIcon}
                        title={t('view.freegg_music.error_generic')}
                        description={favorites.foldersError || undefined}
                    >
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="mini-bili-retry"
                            onClick={onRetryFolders}
                        >
                            {t('view.freegg_music.retry')}
                        </Button>
                    </EmptyState>
                );
            }
            return (
                <EmptyState
                    variant="panel"
                    className="rounded-(--bili-radius-card) border border-dashed"
                    icon={InboxIcon}
                    title={t('view.mini_bili.empty_folders')}
                />
            );
        }
        return (
            <div className="flex min-w-0 flex-col gap-3">
                <FolderGrid folders={favorites.folders} onOpen={onOpenFolder} />
                <ErrorLine
                    error={favorites.foldersError}
                    testId="mini-bili-folders-error"
                />
            </div>
        );
    }

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-ml-1"
                    data-testid="mini-bili-folder-back"
                    onClick={onCloseFolder}
                >
                    <ArrowLeftIcon data-icon="inline-start" />
                    {t('view.mini_bili.folder_back')}
                </Button>
                <span className="truncate text-sm font-medium">
                    {folder.title}
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">
                    {t('view.mini_bili.folder_count', {
                        count: folder.mediaCount
                    })}
                </span>
            </div>
            <ListSection
                state={favorites.list}
                emptyKey="view.mini_bili.empty_folder"
                onLoadMore={onLoadMore}
                onRetry={onRetryFolder}
                loadMoreTestId="mini-bili-folder-sentinel"
                pendingLink={pendingLink}
                onOpen={onOpen}
                onCopyLink={onCopyLink}
                onOpenUploader={onOpenUploader}
            />
        </div>
    );
}

export function MiniBiliView({
    initialView = null,
    onViewChange
}: {
    initialView?: MiniBiliRestorableView | null;
    onViewChange?: (view: MiniBiliRestorableView) => void;
} = {}) {
    const { t } = useTranslation();
    const controller = useMiniBili({ initialView });
    const {
        session,
        sessionLoading,
        loggedIn,
        qr,
        loginDialogOpen,
        showLogin,
        hideLogin,
        refreshQr,
        logout,
        section,
        selectSection,
        tab,
        selectTab,
        searchDraft,
        recommend,
        ranking,
        search,
        setSearchDraft,
        submitSearch,
        history,
        favorites,
        liveAreas,
        liveAreasLoading,
        liveAreasError,
        liveAreaId,
        selectLiveArea,
        liveSort,
        selectLiveSort,
        rooms,
        liveSearchDraft,
        setLiveSearchDraft,
        liveSearch,
        submitLiveSearch,
        loadMoreLiveSearch,
        reloadLiveSearch,
        dynamics,
        messages,
        selectMessageCategory,
        loadMoreMessages,
        reloadMessages,
        uploaderTarget,
        uploader,
        detailTarget,
        liveRoomTarget,
        closeDetail,
        pendingLink,
        copyPlayLink,
        actionError,
        describeError
    } = controller;

    // 从自动暂停恢复的播放目标：先不挂 VideoPage / LiveRoomPage（后者会自动播放、拉流），
    // 等用户点「播放」再打开，符合退出游戏后不自动续播的要求。
    const [resumePrompt, setResumePrompt] = useState<{
        kind: 'video' | 'live';
        detail: MiniBiliRestorableView['detailTarget'];
        room: MiniBiliRestorableView['liveRoomTarget'];
    } | null>(() => {
        if (initialView?.liveRoomTarget) {
            return {
                kind: 'live',
                detail: null,
                room: initialView.liveRoomTarget
            };
        }
        if (initialView?.detailTarget) {
            return {
                kind: 'video',
                detail: initialView.detailTarget,
                room: null
            };
        }
        return null;
    });
    const [playRequest, setPlayRequest] = useState<{
        bvid: string;
        nonce: number;
    } | null>(null);

    const onViewChangeRef = useRef(onViewChange);
    useEffect(() => {
        onViewChangeRef.current = onViewChange;
    }, [onViewChange]);

    const scrollRef = useRef<HTMLDivElement | null>(null);
    const [scrolled, setScrolled] = useState(false);
    // 播放页的「刷新」：加一让播放页重新拉详情与播放地址
    const [videoReloadNonce, setVideoReloadNonce] = useState(0);
    /** 最近一次滚动事件里的位置：换视图时它才是「旧视图滚到哪」。 */
    const scrollTopRef = useRef(0);

    // 往下滚过一段才把悬浮控件放出来
    useEffect(() => {
        const node = scrollRef.current;
        if (!node) {
            return;
        }
        const onScroll = () => {
            scrollTopRef.current = node.scrollTop;
            setScrolled(node.scrollTop > SCROLL_CONTROLS_THRESHOLD);
        };
        node.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
        return () => {
            node.removeEventListener('scroll', onScroll);
        };
    }, []);

    // 换视图时记住旧视图的滚动位置、还原新视图的位置：
    // 「返回」回到上一个列表时正好落在之前滚到的地方。
    // 旧位置取自滚动事件里记下的值：等布局生效再读 `scrollTop`，浏览器可能
    // 已经因为新视图更矮把它夹到 0 了。
    const viewKey = detailTarget
        ? `video:${detailTarget.bvid}`
        : uploaderTarget
          ? `uploader:${uploaderTarget.mid}`
          : liveRoomTarget
            ? `live:${liveRoomTarget.roomId}`
            : `list:${section}:${tab}`;
    const scrollMemoryRef = useRef(new Map<string, number>());
    const viewKeyRef = useRef<string | null>(null);
    useLayoutEffect(() => {
        const node = scrollRef.current;
        if (!node) {
            return;
        }
        const previous = viewKeyRef.current;
        if (previous === viewKey) {
            return;
        }
        if (previous !== null) {
            scrollMemoryRef.current.set(previous, scrollTopRef.current);
        }
        node.scrollTop = scrollMemoryRef.current.get(viewKey) ?? 0;
        scrollTopRef.current = node.scrollTop;
        viewKeyRef.current = viewKey;
    }, [viewKey]);

    const handleOpen = (card: MiniBiliCard) => {
        setPlayRequest(null);
        controller.openDetail(card);
    };
    const handleCopyLink = (card: MiniBiliCard) => {
        void copyPlayLink({ bvid: card.bvid, cid: card.cid });
    };
    const handleOpenUploader = (card: MiniBiliCard) => {
        if (card.mid === null) {
            return;
        }
        controller.openUploader({ mid: card.mid, name: card.author });
    };
    const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        submitSearch();
    };

    const scrollToTop = () => {
        const node = scrollRef.current;
        if (!node) {
            return;
        }
        if (typeof node.scrollTo === 'function') {
            node.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        node.scrollTop = 0;
    };

    /** 「刷新」：当前分区 / 页签从头再拉一遍，并回到顶部。 */
    const refreshCurrentFeed = () => {
        if (detailTarget) {
            setVideoReloadNonce((value) => value + 1);
        } else if (uploaderTarget) {
            controller.reloadUploader();
        } else if (section === 'live') {
            if (liveSearch.keyword) {
                reloadLiveSearch();
            } else {
                controller.reloadRooms();
            }
        } else if (section === 'dynamic') {
            controller.reloadDynamics();
        } else if (section === 'message') {
            reloadMessages();
        } else if (tab === 'recommend') {
            controller.refreshRecommend();
        } else if (tab === 'ranking') {
            controller.reloadRanking();
        } else if (tab === 'search') {
            if (search.keyword) {
                submitSearch();
            }
        } else if (tab === 'history') {
            controller.reloadHistory();
        } else if (favorites.folder) {
            controller.reloadFolder();
        } else {
            controller.reloadFolders();
        }
        scrollToTop();
    };

    useEffect(() => {
        onViewChangeRef.current?.({
            section,
            tab,
            searchDraft,
            detailTarget:
                detailTarget ??
                (resumePrompt?.kind === 'video' ? resumePrompt.detail : null),
            liveRoomTarget:
                liveRoomTarget ??
                (resumePrompt?.kind === 'live' ? resumePrompt.room : null),
            uploaderTarget
        });
    }, [
        detailTarget,
        liveRoomTarget,
        resumePrompt,
        searchDraft,
        section,
        tab,
        uploaderTarget
    ]);

    // 外部请求（例如解析链接弹窗「在小B站打开」）或其它跳转已经打开目标时，撤掉旧恢复提示。
    useEffect(() => {
        if (resumePrompt && (detailTarget || liveRoomTarget)) {
            setResumePrompt(null);
        }
    }, [detailTarget, liveRoomTarget, resumePrompt]);

    const handleResumePlayback = () => {
        const prompt = resumePrompt;
        if (!prompt) {
            return;
        }
        setResumePrompt(null);
        if (prompt.kind === 'video' && prompt.detail) {
            const detail = prompt.detail;
            controller.openDetailTarget(detail);
            setPlayRequest((current) => ({
                bvid: detail.bvid,
                nonce: (current?.nonce ?? 0) + 1
            }));
        } else if (prompt.kind === 'live' && prompt.room) {
            controller.openLiveRoom(prompt.room);
        }
    };

    const refreshing =
        recommend.loading ||
        ranking.loading ||
        search.loading ||
        history.loading ||
        favorites.foldersLoading ||
        favorites.list.loading ||
        rooms.loading ||
        liveSearch.loading ||
        dynamics.loading ||
        messages.loading ||
        messages.lists[messages.category].loading ||
        uploader.loading;

    const showLoginRequired = !loggedIn && tabNeedsLogin(tab);
    // 动态 / 消息未登录时登录行只出现在分区里，不在页头重复一遍
    const headerRowVisible =
        sessionLoading || loggedIn || !sectionNeedsLogin(section);

    return (
        <div
            className="relative flex min-h-0 min-w-0 flex-1 flex-col"
            style={BILI_THEME_VARS}
        >
            {resumePrompt ? (
                <div
                    className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-(--bili-surface) px-4 py-2.5 text-sm"
                    data-testid="mini-bili-restored-prompt"
                >
                    <span className="text-muted-foreground text-xs sm:text-sm">
                        {t('view.media_auto_pause.bili_restored')}
                    </span>
                    <div className="flex items-center gap-2">
                        <Button
                            type="button"
                            size="sm"
                            data-testid="mini-bili-restored-play"
                            onClick={handleResumePlayback}
                        >
                            <PlayIcon data-icon="inline-start" />
                            {t('view.media_auto_pause.play')}
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setResumePrompt(null)}
                        >
                            {t('view.media_auto_pause.dismiss')}
                        </Button>
                    </div>
                </div>
            ) : null}
            <PageScaffold ref={scrollRef} className="gap-4 overflow-y-auto">
                {detailTarget || liveRoomTarget ? null : (
                    <>
                        <div className="flex min-w-0 shrink-0 items-start justify-between gap-3">
                            <div className="min-w-0">
                                <PageHeader>
                                    <PageTitle>
                                        {t('view.mini_bili.title')}
                                    </PageTitle>
                                    <PageDescription>
                                        {t('view.mini_bili.description')}
                                    </PageDescription>
                                </PageHeader>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center justify-end gap-3">
                                <BackgroundPlaybackToggle
                                    testId="bili-background-playback"
                                    compact
                                />
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="shrink-0"
                                    data-testid="mini-bili-parse-link"
                                    onClick={() => {
                                        useLinkParseStore
                                            .getState()
                                            .openDialog();
                                    }}
                                >
                                    <Link2Icon data-icon="inline-start" />
                                    {t('view.link_parse.open_button')}
                                </Button>
                            </div>
                        </div>

                        {sessionLoading ? (
                            <LoadingState
                                label={t('view.mini_bili.session_loading')}
                                variant="panel"
                                className="shrink-0 rounded-(--bili-radius-card) border border-dashed"
                            />
                        ) : headerRowVisible ? (
                            <LoginRow
                                session={session}
                                onLogin={showLogin}
                                onLogout={() => {
                                    void logout();
                                }}
                            />
                        ) : null}
                    </>
                )}

                <ErrorLine
                    error={actionError}
                    testId="mini-bili-action-error"
                />

                {detailTarget ? (
                    <VideoPage
                        target={detailTarget}
                        loggedIn={loggedIn}
                        onBack={() => {
                            setPlayRequest(null);
                            closeDetail();
                        }}
                        onCopyLink={(target) => {
                            void copyPlayLink(target);
                        }}
                        onOpenUploader={(target: MiniBiliUploaderTarget) => {
                            controller.openUploader(target);
                        }}
                        pendingLink={pendingLink}
                        describeError={describeError}
                        scrollRef={scrollRef}
                        reloadNonce={videoReloadNonce}
                        playRequestNonce={
                            playRequest?.bvid === detailTarget.bvid
                                ? playRequest.nonce
                                : 0
                        }
                    />
                ) : uploaderTarget ? (
                    <UploaderPanel
                        target={uploaderTarget}
                        state={uploader}
                        pendingLink={pendingLink}
                        onBack={controller.closeUploader}
                        onLoadMore={controller.loadMoreUploader}
                        onReload={controller.reloadUploader}
                        onOpen={handleOpen}
                        onCopyLink={handleCopyLink}
                    />
                ) : liveRoomTarget ? (
                    <LiveRoomPage
                        key={liveRoomTarget.roomId}
                        room={liveRoomTarget}
                        onBack={controller.closeLiveRoom}
                    />
                ) : (
                    <BiliTabs
                        className="min-w-0 shrink-0"
                        value={section}
                        onValueChange={(value) => {
                            if (isMiniBiliSection(value)) {
                                selectSection(value);
                            }
                        }}
                    >
                        <BiliTabsList
                            aria-label={t('view.mini_bili.section_tabs_label')}
                        >
                            {MINI_BILI_SECTIONS.map((item) => (
                                <BiliTabsTab
                                    key={item}
                                    value={item}
                                    data-testid={`mini-bili-section-${item}`}
                                >
                                    {t(MINI_BILI_SECTION_LABEL_KEYS[item])}
                                </BiliTabsTab>
                            ))}
                        </BiliTabsList>

                        <BiliTabsPanel value="video">
                            <BiliTabs
                                className="min-w-0 shrink-0"
                                value={tab}
                                onValueChange={(value) => {
                                    if (isMiniBiliTab(value)) {
                                        selectTab(value);
                                    }
                                }}
                            >
                                <BiliTabsList
                                    aria-label={t(
                                        'view.mini_bili.video_tabs_label'
                                    )}
                                >
                                    {MINI_BILI_TABS.map((item) => (
                                        <BiliTabsTab
                                            key={item}
                                            value={item}
                                            data-testid={`mini-bili-tab-${item}`}
                                        >
                                            {t(MINI_BILI_TAB_LABEL_KEYS[item])}
                                        </BiliTabsTab>
                                    ))}
                                </BiliTabsList>

                                <BiliTabsPanel value="recommend">
                                    <ListSection
                                        state={recommend}
                                        emptyKey="view.mini_bili.empty_recommend"
                                        onLoadMore={
                                            controller.loadMoreRecommend
                                        }
                                        onRetry={controller.reloadRecommend}
                                        loadMoreTestId="mini-bili-recommend-sentinel"
                                        pendingLink={pendingLink}
                                        onOpen={handleOpen}
                                        onCopyLink={handleCopyLink}
                                        onOpenUploader={handleOpenUploader}
                                    />
                                </BiliTabsPanel>

                                <BiliTabsPanel value="ranking">
                                    <ListSection
                                        state={ranking}
                                        emptyKey="view.mini_bili.empty_ranking"
                                        onRetry={controller.reloadRanking}
                                        loadMoreTestId="mini-bili-ranking-sentinel"
                                        pendingLink={pendingLink}
                                        onOpen={handleOpen}
                                        onCopyLink={handleCopyLink}
                                        onOpenUploader={handleOpenUploader}
                                    />
                                </BiliTabsPanel>

                                <BiliTabsPanel value="search">
                                    <div className="flex min-w-0 flex-col gap-3">
                                        <form
                                            className="flex min-w-0 flex-wrap items-center gap-2"
                                            onSubmit={handleSearchSubmit}
                                        >
                                            <Input
                                                className="min-w-40 flex-1"
                                                value={searchDraft}
                                                placeholder={t(
                                                    'view.mini_bili.search_placeholder'
                                                )}
                                                aria-label={t(
                                                    'view.mini_bili.search_placeholder'
                                                )}
                                                data-testid="mini-bili-search-input"
                                                onChange={(event) => {
                                                    setSearchDraft(
                                                        event.target.value
                                                    );
                                                }}
                                            />
                                            <Select
                                                value={search.order}
                                                onValueChange={(next) => {
                                                    if (next) {
                                                        controller.selectSearchOrder(
                                                            next
                                                        );
                                                    }
                                                }}
                                            >
                                                <SelectTrigger
                                                    size="sm"
                                                    className="min-w-32"
                                                    aria-label={t(
                                                        'view.mini_bili.order_label'
                                                    )}
                                                    data-testid="mini-bili-search-order"
                                                >
                                                    <SelectValue>
                                                        {t(
                                                            MINI_BILI_SEARCH_ORDER_LABEL_KEYS[
                                                                search.order
                                                            ]
                                                        )}
                                                    </SelectValue>
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectGroup>
                                                        {MINI_BILI_SEARCH_ORDERS.map(
                                                            (order) => (
                                                                <SelectItem
                                                                    key={order}
                                                                    value={
                                                                        order
                                                                    }
                                                                >
                                                                    {t(
                                                                        MINI_BILI_SEARCH_ORDER_LABEL_KEYS[
                                                                            order
                                                                        ]
                                                                    )}
                                                                </SelectItem>
                                                            )
                                                        )}
                                                    </SelectGroup>
                                                </SelectContent>
                                            </Select>
                                            <Button
                                                type="submit"
                                                disabled={!searchDraft.trim()}
                                                data-testid="mini-bili-search-submit"
                                            >
                                                <SearchIcon data-icon="inline-start" />
                                                {t(
                                                    'view.mini_bili.search_action'
                                                )}
                                            </Button>
                                        </form>

                                        {search.keyword &&
                                        search.numResults > 0 ? (
                                            <p className="text-muted-foreground text-xs tabular-nums">
                                                {t(
                                                    'view.mini_bili.search_results',
                                                    {
                                                        count: search.numResults
                                                    }
                                                )}
                                            </p>
                                        ) : null}

                                        {!search.loaded &&
                                        !search.loading &&
                                        !search.keyword ? (
                                            <EmptyState
                                                variant="panel"
                                                className="rounded-(--bili-radius-card) border border-dashed"
                                                icon={SearchIcon}
                                                title={t(
                                                    'view.mini_bili.search_hint'
                                                )}
                                            />
                                        ) : (
                                            <ListSection
                                                state={search}
                                                emptyKey="view.mini_bili.empty_search"
                                                onLoadMore={
                                                    controller.loadMoreSearch
                                                }
                                                onRetry={submitSearch}
                                                loadMoreTestId="mini-bili-search-sentinel"
                                                pendingLink={pendingLink}
                                                onOpen={handleOpen}
                                                onCopyLink={handleCopyLink}
                                                onOpenUploader={
                                                    handleOpenUploader
                                                }
                                            />
                                        )}
                                    </div>
                                </BiliTabsPanel>

                                <BiliTabsPanel value="history">
                                    {showLoginRequired ? (
                                        <LoginRequired onLogin={showLogin} />
                                    ) : (
                                        <ListSection
                                            state={history}
                                            emptyKey="view.mini_bili.empty_history"
                                            onLoadMore={
                                                controller.loadMoreHistory
                                            }
                                            onRetry={controller.reloadHistory}
                                            loadMoreTestId="mini-bili-history-sentinel"
                                            pendingLink={pendingLink}
                                            onOpen={handleOpen}
                                            onCopyLink={handleCopyLink}
                                            onOpenUploader={handleOpenUploader}
                                        />
                                    )}
                                </BiliTabsPanel>

                                <BiliTabsPanel value="favorites">
                                    {showLoginRequired ? (
                                        <LoginRequired onLogin={showLogin} />
                                    ) : (
                                        <FavoritesPanel
                                            favorites={favorites}
                                            pendingLink={pendingLink}
                                            onOpenFolder={controller.openFolder}
                                            onCloseFolder={
                                                controller.closeFolder
                                            }
                                            onLoadMore={
                                                controller.loadMoreFolder
                                            }
                                            onRetryFolder={
                                                controller.reloadFolder
                                            }
                                            onRetryFolders={
                                                controller.reloadFolders
                                            }
                                            onOpen={handleOpen}
                                            onCopyLink={handleCopyLink}
                                            onOpenUploader={handleOpenUploader}
                                        />
                                    )}
                                </BiliTabsPanel>
                            </BiliTabs>
                        </BiliTabsPanel>

                        <BiliTabsPanel value="live">
                            <LivePanel
                                areas={liveAreas}
                                areasLoading={liveAreasLoading}
                                areasError={liveAreasError}
                                areaId={liveAreaId}
                                onSelectArea={selectLiveArea}
                                sort={liveSort}
                                onSelectSort={selectLiveSort}
                                rooms={rooms}
                                onLoadMore={controller.loadMoreRooms}
                                onReload={controller.reloadRooms}
                                search={liveSearch}
                                searchDraft={liveSearchDraft}
                                onSearchDraftChange={setLiveSearchDraft}
                                onSearchSubmit={submitLiveSearch}
                                onLoadMoreSearch={loadMoreLiveSearch}
                                onReloadSearch={reloadLiveSearch}
                                onWatch={controller.openLiveRoom}
                            />
                        </BiliTabsPanel>

                        <BiliTabsPanel value="dynamic">
                            {loggedIn ? (
                                <DynamicsPanel
                                    state={dynamics}
                                    onLoadMore={controller.loadMoreDynamics}
                                    onReload={controller.reloadDynamics}
                                    onOpenVideo={controller.openDetailByBvid}
                                    onOpenUploader={controller.openUploader}
                                />
                            ) : (
                                <LoginRow
                                    session={session}
                                    testId="mini-bili-login-row-panel"
                                    onLogin={showLogin}
                                    onLogout={() => {
                                        void logout();
                                    }}
                                />
                            )}
                        </BiliTabsPanel>

                        <BiliTabsPanel value="message">
                            {loggedIn ? (
                                <MessagePanel
                                    state={messages}
                                    onSelectCategory={selectMessageCategory}
                                    onLoadMore={loadMoreMessages}
                                    onReload={reloadMessages}
                                    onOpenVideo={controller.openDetailByBvid}
                                />
                            ) : (
                                <LoginRow
                                    session={session}
                                    testId="mini-bili-login-row-panel"
                                    onLogin={showLogin}
                                    onLogout={() => {
                                        void logout();
                                    }}
                                />
                            )}
                        </BiliTabsPanel>
                    </BiliTabs>
                )}

                <LoginDialog
                    open={loginDialogOpen}
                    onOpenChange={(open) => {
                        if (open) {
                            showLogin();
                        } else {
                            hideLogin();
                        }
                    }}
                    qr={qr}
                    onRefresh={refreshQr}
                />
            </PageScaffold>

            <ScrollControls
                visible={scrolled}
                refreshing={refreshing}
                onRefresh={refreshCurrentFeed}
                onBackToTop={scrollToTop}
            />
        </div>
    );
}
