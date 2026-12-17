// 直播分区：关键词搜索 + 分区筛选 + 房间网格。
//
// 房间卡片上可以「观看直播」（进直播观看页，在软件里直接看），也可以把直播转出去：
// 复制稳定播放链接、起一个录制任务、在浏览器里打开。

import {
    ExternalLinkIcon,
    Link2Icon,
    PlayIcon,
    RadioIcon,
    SearchIcon,
    TriangleAlertIcon,
    UsersIcon
} from 'lucide-react';
import { useMemo, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';

import { BiliChip } from './BiliSegmented';
import {
    BILI_CARD_CLASS,
    BILI_MEDIA_CLASS,
    BILI_SEGMENT_LIST_CLASS
} from './biliTheme';
import { ListFooter } from './ListFooter';
import { useLiveRoomActions } from './liveRoomActions';
import {
    childLiveAreas,
    formatCount,
    MINI_BILI_LIVE_SORTS,
    MINI_BILI_LIVE_SORT_LABEL_KEYS,
    normalizeImageUrl,
    parentLiveAreas
} from './miniBiliModel';
import type { BiliLiveArea, BiliLiveRoom } from './miniBiliRepository';
import type {
    MiniBiliErrorText,
    MiniBiliListState,
    MiniBiliLiveSearchState
} from './useMiniBili';

function AreaChip({
    active,
    label,
    testId,
    onClick
}: {
    active: boolean;
    label: string;
    testId: string;
    onClick: () => void;
}) {
    return (
        <BiliChip
            active={active}
            className="shrink-0"
            data-testid={testId}
            onClick={onClick}
        >
            {label}
        </BiliChip>
    );
}

function RoomCard({
    room,
    recording,
    onWatch,
    onCopyLink,
    onRecord,
    onOpen
}: {
    room: BiliLiveRoom;
    recording: boolean;
    onWatch: () => void;
    onCopyLink: () => void;
    onRecord: () => void;
    onOpen: () => void;
}) {
    const { t, i18n } = useTranslation();
    const cover = normalizeImageUrl(room.cover);
    const online = formatCount(room.online, i18n.language);
    const notLive = room.liveStatus !== 1;

    return (
        <div
            className={cn(
                'group flex min-w-0 flex-col gap-1.5 p-2.5 transition-colors hover:bg-(--bili-surface-hover)',
                BILI_CARD_CLASS
            )}
            data-testid="mini-bili-room"
            data-room-id={room.roomId}
        >
            <div
                className={cn('relative aspect-video w-full', BILI_MEDIA_CLASS)}
            >
                {cover ? (
                    <img
                        className="size-full object-cover"
                        src={cover}
                        alt={room.title}
                        loading="lazy"
                        // B 站图床会按 Referer 防盗链，不带 Referer 才加载得出来
                        referrerPolicy="no-referrer"
                    />
                ) : null}
                {room.liveStatus !== 1 ? (
                    <Badge
                        variant="secondary"
                        className="absolute top-1.5 left-1.5"
                    >
                        {room.liveStatus === 2
                            ? t('view.freegg_video.carousel')
                            : t('view.freegg_video.not_live')}
                    </Badge>
                ) : null}
            </div>

            <p className="line-clamp-2 text-sm leading-5 break-words">
                {room.title || '—'}
            </p>

            <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="max-w-full truncate" title={room.uname}>
                    {room.uname}
                </span>
                <span className="flex items-center gap-1 tabular-nums">
                    <UsersIcon className="size-3" />
                    {online || '0'}
                </span>
                {room.areaName ? (
                    <span className="text-foreground/80">{room.areaName}</span>
                ) : null}
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <Button
                    type="button"
                    variant="default"
                    size="xs"
                    disabled={notLive}
                    // 按钮禁用时默认不接收指针事件，悬停提示就出不来了：这里放行。
                    className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                    title={
                        notLive ? t('view.freegg_video.not_live') : undefined
                    }
                    data-testid="mini-bili-room-watch"
                    onClick={onWatch}
                >
                    <PlayIcon data-icon="inline-start" />
                    {t('view.mini_bili.live_watch')}
                </Button>
                <Button
                    type="button"
                    variant="default"
                    size="xs"
                    data-testid="mini-bili-room-copy"
                    onClick={onCopyLink}
                >
                    <Link2Icon data-icon="inline-start" />
                    {t('view.mini_bili.copy_play_link')}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={recording}
                    data-testid="mini-bili-room-record"
                    onClick={onRecord}
                >
                    {recording ? (
                        <Spinner data-icon="inline-start" />
                    ) : (
                        <RadioIcon data-icon="inline-start" />
                    )}
                    {t('view.media_tools.record_live')}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    data-testid="mini-bili-room-open"
                    onClick={onOpen}
                >
                    <ExternalLinkIcon data-icon="inline-start" />
                    {t('view.mini_bili.open_in_browser')}
                </Button>
            </div>
        </div>
    );
}

/** 房间列表的三态 + 网格 + 自动翻页区；分区列表与搜索结果共用。 */
function RoomList({
    state,
    emptyKey,
    testIdPrefix,
    recordingRoomId,
    onWatch,
    onCopyLink,
    onRecord,
    onOpen,
    onLoadMore,
    onReload
}: {
    state: MiniBiliListState<BiliLiveRoom>;
    emptyKey: string;
    /** 测试 id 的前缀：分区列表用 `mini-bili-live`，搜索结果用 `mini-bili-live-search`。 */
    testIdPrefix: string;
    recordingRoomId: number | null;
    onWatch: (room: BiliLiveRoom) => void;
    onCopyLink: (room: BiliLiveRoom) => void;
    onRecord: (room: BiliLiveRoom) => void;
    onOpen: (room: BiliLiveRoom) => void;
    onLoadMore: () => void;
    onReload: () => void;
}) {
    const { t } = useTranslation();

    return (
        <>
            {state.loading && !state.items.length ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-xs"
                    data-testid={`${testIdPrefix}-loading`}
                >
                    <Spinner className="size-3.5" />
                    {t('view.mini_bili.loading')}
                </p>
            ) : null}

            {!state.loading && !state.items.length && state.error === null ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid={`${testIdPrefix}-empty`}
                >
                    {t(emptyKey)}
                </p>
            ) : null}

            {state.error !== null && !state.items.length ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <p
                        className="text-destructive flex min-w-0 items-start gap-1.5 text-xs break-words"
                        role="alert"
                        data-testid={`${testIdPrefix}-error`}
                    >
                        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="min-w-0">
                            {state.error ||
                                t('view.freegg_music.error_generic')}
                        </span>
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid={`${testIdPrefix}-retry`}
                        onClick={onReload}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                </div>
            ) : null}

            {state.items.length ? (
                <div
                    className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3"
                    data-testid={`${testIdPrefix}-grid`}
                >
                    {state.items.map((room) => (
                        <RoomCard
                            key={room.roomId}
                            room={room}
                            recording={recordingRoomId === room.roomId}
                            onWatch={() => {
                                onWatch(room);
                            }}
                            onCopyLink={() => {
                                onCopyLink(room);
                            }}
                            onRecord={() => {
                                onRecord(room);
                            }}
                            onOpen={() => {
                                onOpen(room);
                            }}
                        />
                    ))}
                </div>
            ) : null}

            {state.items.length ? (
                <ListFooter
                    loading={state.loading}
                    loadingMore={state.loadingMore}
                    error={state.error}
                    hasMore={state.hasMore}
                    itemCount={state.items.length}
                    onLoadMore={onLoadMore}
                    testId={`${testIdPrefix}-sentinel`}
                />
            ) : null}
        </>
    );
}

export function LivePanel({
    areas,
    areasLoading,
    areasError,
    areaId,
    onSelectArea,
    sort,
    onSelectSort,
    rooms,
    onLoadMore,
    onReload,
    search,
    searchDraft,
    onSearchDraftChange,
    onSearchSubmit,
    onLoadMoreSearch,
    onReloadSearch,
    onWatch
}: {
    areas: readonly BiliLiveArea[];
    areasLoading: boolean;
    areasError: MiniBiliErrorText;
    /** 当前选中的父分区 id，0 = 全部。 */
    areaId: number;
    onSelectArea: (areaId: number) => void;
    sort: string;
    onSelectSort: (sort: string) => void;
    rooms: MiniBiliListState<BiliLiveRoom>;
    onLoadMore: () => void;
    onReload: () => void;
    /** 直播搜索；`keyword` 为空时显示分区列表。 */
    search: MiniBiliLiveSearchState;
    searchDraft: string;
    onSearchDraftChange: (value: string) => void;
    onSearchSubmit: () => void;
    onLoadMoreSearch: () => void;
    onReloadSearch: () => void;
    /** 「观看直播」：进直播观看页，在软件里直接看。 */
    onWatch: (room: BiliLiveRoom) => void;
}) {
    const { t } = useTranslation();
    const { recordingRoomId, copyLink, record, open, dialog } =
        useLiveRoomActions();

    const parents = useMemo(() => parentLiveAreas(areas), [areas]);
    const children = useMemo(
        () => (areaId > 0 ? childLiveAreas(areas, areaId) : []),
        [areaId, areas]
    );
    const searching = Boolean(search.keyword);

    const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSearchSubmit();
    };

    return (
        <div
            className="flex min-w-0 flex-col gap-3"
            data-testid="mini-bili-live"
        >
            <p
                className="text-muted-foreground text-xs"
                data-testid="mini-bili-live-hint"
            >
                {t('view.mini_bili.live_vrchat_hint')}
            </p>

            <form
                className="flex min-w-0 flex-wrap items-center gap-2"
                onSubmit={handleSearchSubmit}
            >
                <Input
                    className="min-w-40 flex-1"
                    value={searchDraft}
                    placeholder={t('view.mini_bili.live_search_placeholder')}
                    aria-label={t('view.mini_bili.live_search_placeholder')}
                    data-testid="mini-bili-live-search-input"
                    onChange={(event) => {
                        onSearchDraftChange(event.target.value);
                    }}
                />
                <Button
                    type="submit"
                    size="sm"
                    disabled={!searchDraft.trim()}
                    data-testid="mini-bili-live-search-submit"
                >
                    <SearchIcon data-icon="inline-start" />
                    {t('view.mini_bili.search_action')}
                </Button>
            </form>

            {areasLoading && !areas.length ? (
                <p className="text-muted-foreground flex items-center gap-2 text-xs">
                    <Spinner className="size-3.5" />
                    {t('view.mini_bili.loading')}
                </p>
            ) : null}

            {areasError !== null ? (
                <p
                    className="text-destructive flex min-w-0 items-start gap-1.5 text-xs break-words"
                    role="alert"
                    data-testid="mini-bili-live-areas-error"
                >
                    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0">
                        {areasError || t('view.freegg_music.error_generic')}
                    </span>
                </p>
            ) : null}

            <div
                className="flex w-fit max-w-full flex-wrap items-center gap-1 rounded-(--bili-radius-control) bg-(--bili-surface-raised) p-1"
                data-testid="mini-bili-live-areas"
            >
                <AreaChip
                    active={areaId === 0}
                    label={t('view.mini_bili.live_area_all')}
                    testId="mini-bili-live-area-0"
                    onClick={() => {
                        onSelectArea(0);
                    }}
                />
                {parents.map((area) => (
                    <AreaChip
                        key={area.id}
                        active={areaId === area.id}
                        label={area.name}
                        testId={`mini-bili-live-area-${area.id}`}
                        onClick={() => {
                            onSelectArea(area.id);
                        }}
                    />
                ))}
            </div>

            {children.length ? (
                // 子分区只展示：房间列表接口按父分区筛（`parent_area_id`），
                // 传子分区 id 拿不到房间。
                <div
                    className="flex min-w-0 flex-wrap items-center gap-1.5"
                    data-testid="mini-bili-live-sub-areas"
                >
                    {children.map((area) => (
                        <Badge
                            key={area.id}
                            variant="outline"
                            className="text-muted-foreground"
                            data-testid={`mini-bili-live-sub-area-${area.id}`}
                        >
                            {area.name}
                        </Badge>
                    ))}
                </div>
            ) : null}

            {searching ? null : (
                <div
                    className={BILI_SEGMENT_LIST_CLASS}
                    role="group"
                    aria-label={t('view.mini_bili.live_sort_label')}
                >
                    {MINI_BILI_LIVE_SORTS.map((item) => (
                        <BiliChip
                            key={item}
                            active={sort === item}
                            data-testid={`mini-bili-live-sort-${item}`}
                            onClick={() => {
                                onSelectSort(item);
                            }}
                        >
                            {t(MINI_BILI_LIVE_SORT_LABEL_KEYS[item])}
                        </BiliChip>
                    ))}
                </div>
            )}

            {searching ? (
                <RoomList
                    state={search}
                    emptyKey="view.mini_bili.live_search_empty"
                    testIdPrefix="mini-bili-live-search"
                    recordingRoomId={recordingRoomId}
                    onWatch={onWatch}
                    onCopyLink={copyLink}
                    onRecord={(room) => {
                        void record(room);
                    }}
                    onOpen={open}
                    onLoadMore={onLoadMoreSearch}
                    onReload={onReloadSearch}
                />
            ) : (
                <RoomList
                    state={rooms}
                    emptyKey="view.mini_bili.empty_live"
                    testIdPrefix="mini-bili-live"
                    recordingRoomId={recordingRoomId}
                    onWatch={onWatch}
                    onCopyLink={copyLink}
                    onRecord={(room) => {
                        void record(room);
                    }}
                    onOpen={open}
                    onLoadMore={onLoadMore}
                    onReload={onReload}
                />
            )}

            {/* 安装对话框放在面板外：它自己也是一个弹窗。 */}
            {dialog}
        </div>
    );
}
