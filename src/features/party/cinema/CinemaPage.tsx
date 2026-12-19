// 放映厅：一起看视频的专门页面。
//
// 页面自己常驻一个播放器（`BiliPlayer`），并把它适配成同步引擎要的
// `CinemaPlayerHandle` 注册进播放器的登记表——只要用户在放映厅页面里，
// 就一定能收到同步（旧版「一起看」同步不上，就是因为接收端依赖小B站里恰好
// 打开着的那个播放器）。
//
// 布局（示意图 b1）：顶部细条 44px；左侧播放器（纯黑底、16:9 居中）+ 底部
// 64px 的待播清单；右侧 300px 的精简聊天，可以收起。离开页面 = 退出放映厅。
//
// 界面本身（`CinemaView`）不认「普通频道」还是「群组频道」：状态、操作、播放器登记
// 都由外面传进来的来源给（见 `cinemaSource.ts`）。`CinemaPage` 是普通频道的入口；
// 群组频道的入口是 `src/features/party/group/ui/GroupCinemaPage.tsx`。

import {
    ClapperboardIcon,
    CopyIcon,
    LogOutIcon,
    MessageSquareIcon,
    MoreHorizontalIcon,
    RotateCcwIcon,
    TriangleAlertIcon
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useState,
    type JSX,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { PageBackButton } from '@/components/layout/PageScaffold';
import { readBiliError } from '@/features/mini-bili/miniBiliModel';
import {
    biliPlayUrls,
    biliVideoDetail
} from '@/features/mini-bili/miniBiliRepository';
import { BiliPlayer } from '@/features/mini-bili/player/BiliPlayer';
import type { WatchItem } from '@/features/party/channel/channelProtocol';
import { stageItems } from '@/features/party/channel/channelSelectors';
import { ChannelChatPanel } from '@/features/party/chat';
import { cn } from '@/lib/utils';
import { copyTextToClipboard } from '@/services/clipboardService';
import { toast } from '@/services/toastService';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';
import { Spinner } from '@/ui/shadcn/spinner';

import { CinemaInvitePopover } from './CinemaInvitePopover';
import { readCinemaOrigin } from './cinemaOrigin';
import { CinemaPickDialog } from './CinemaPickDialog';
import { CinemaQueueBar } from './CinemaQueueBar';
import {
    channelCinemaActions,
    useChannelCinemaView,
    type CinemaActionResult,
    type CinemaActions,
    type CinemaChannelView
} from './cinemaSource';
import {
    CINEMA_DOT_CLASS,
    CINEMA_ICON_BUTTON_CLASS,
    CINEMA_THEME_VARS,
    cinemaAvatarTone
} from './cinemaTheme';
import { useCinemaPlayerBridge } from './useCinemaPlayerBridge';

const MAX_AVATARS = 5;

/** 页面拿到的播放地址（按当前项解析出来的）。 */
type CinemaMedia = {
    uid: string;
    cid: number;
    src: string;
};

export type CinemaViewProps = {
    /** 频道状态（由来源的 Hook 订阅出来）。 */
    view: CinemaChannelView;
    /** 页面发起的操作（进入 / 退出、点播、播放、移除、排序、登记播放器）。 */
    actions: CinemaActions;
    /** 右侧的精简聊天（普通频道是频道聊天，群组频道是群组聊天）。 */
    chat: ReactNode;
    /** 顶栏的「邀请好友」；群组频道没有频道邀请（传 null）。 */
    invite: ReactNode;
    /** 没进频道时的引导文案；不传就用普通频道的说法。 */
    guideText?: string;
    guideActionText?: string;
};

/** 普通频道的放映厅页面（路由 `/channel/cinema`）。 */
export function CinemaPage(): JSX.Element {
    const view = useChannelCinemaView();
    return (
        <CinemaView
            view={view}
            actions={channelCinemaActions}
            chat={<ChannelChatPanel variant="slim" />}
            invite={<CinemaInvitePopover />}
        />
    );
}

/** 放映厅界面本体：普通频道与群组频道共用。 */
export function CinemaView({
    view,
    actions,
    chat,
    invite,
    guideText,
    guideActionText
}: CinemaViewProps): JSX.Element {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    // 从 B 站播放页跳过来时带着「从哪儿来」；没有就退回频道页。
    const origin = readCinemaOrigin(location.state);

    const [chatOpen, setChatOpen] = useState(true);
    const [pickOpen, setPickOpen] = useState(false);
    const [media, setMedia] = useState<CinemaMedia | null>(null);
    const [mediaLoading, setMediaLoading] = useState(false);
    const [mediaError, setMediaError] = useState<string | null>(null);
    const [reloadNonce, setReloadNonce] = useState(0);

    const watch = view.watch;
    const { targetItem, setPlayer, onPlaybackStateChange } =
        useCinemaPlayerBridge({
            channelId: view.id,
            stage: watch,
            clockOffsetMs: view.clockOffsetMs,
            register: actions.registerPlayer
        });

    // 进入页面 = 参加放映厅；离开页面时如果我还在放映厅里就退出来。
    const { open } = view;
    useEffect(() => {
        if (!open) {
            return;
        }
        void actions.setStage('watch');
        return () => {
            if (actions.myStage() === 'watch') {
                void actions.setStage(null);
            }
        };
    }, [actions, open]);

    const targetUid = targetItem?.uid ?? null;
    const targetBvid = targetItem?.bvid ?? '';
    const targetCid = targetItem?.cid ?? null;

    // 当前项变了：取详情（没有 cid 时拿默认分 P）与 720P 的 mp4 直链。
    useEffect(() => {
        if (!targetUid || !targetBvid) {
            setMedia(null);
            setMediaLoading(false);
            setMediaError(null);
            return;
        }
        let active = true;
        setMedia(null);
        setMediaError(null);
        setMediaLoading(true);
        const load = async () => {
            try {
                let cid = targetCid && targetCid > 0 ? targetCid : null;
                if (cid === null) {
                    const detail = await biliVideoDetail({ bvid: targetBvid });
                    cid = detail.cid;
                }
                const play = await biliPlayUrls({
                    bvid: targetBvid,
                    cid,
                    dash: false
                });
                const url = play.durl[0]?.url ?? null;
                if (!url) {
                    throw new Error('bili:bad_response: 没有可用的播放地址');
                }
                if (!active) {
                    return;
                }
                setMedia({ uid: targetUid, cid, src: url });
            } catch (error) {
                if (!active) {
                    return;
                }
                setMediaError(
                    readBiliError(error).message ??
                        t('view.channel.cinema.load_failed')
                );
            } finally {
                if (active) {
                    setMediaLoading(false);
                }
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [reloadNonce, t, targetBvid, targetCid, targetUid]);

    const notifyResult = useCallback(
        async (result: CinemaActionResult) => {
            if (!result.ok) {
                toast.add({
                    type: 'error',
                    title: t(result.errorKey)
                });
            }
            return result.ok;
        },
        [t]
    );

    const handleAdd = useCallback(
        async (items: WatchItem[], playNow: boolean) => {
            const result = await actions.enqueue(items, playNow);
            const ok = await notifyResult(result);
            if (ok) {
                toast.add({
                    type: 'success',
                    title: t('view.channel.cinema.enqueued')
                });
            }
            return ok;
        },
        [actions, notifyResult, t]
    );

    const handlePlay = useCallback(
        (uid: string) => {
            void actions
                .play(uid)
                .then(notifyResult)
                .catch(() => undefined);
        },
        [actions, notifyResult]
    );

    const handleRemove = useCallback(
        (uid: string) => {
            void actions
                .remove(uid)
                .then(notifyResult)
                .catch(() => undefined);
        },
        [actions, notifyResult]
    );

    const handleMove = useCallback(
        (uid: string, overUid: string) => {
            void actions
                .move(uid, overUid)
                .then(notifyResult)
                .catch(() => undefined);
        },
        [actions, notifyResult]
    );

    // 控制器没有「清空」接口：逐条移除。
    const handleClear = useCallback(() => {
        const run = async () => {
            for (const item of stageItems<WatchItem>(watch)) {
                const result = await actions.remove(item.uid);
                if (!result.ok) {
                    await notifyResult(result);
                    return;
                }
            }
        };
        void run().catch(() => undefined);
    }, [actions, notifyResult, watch]);

    const handleLeave = useCallback(() => {
        void actions.setStage(null);
        navigate(actions.backTo);
    }, [actions, navigate]);

    // 顶栏的返回：和「离开放映厅」一样先退出活动，再回到来的地方。
    const handleBack = useCallback(() => {
        void actions.setStage(null);
        navigate(origin ?? actions.backTo);
    }, [actions, navigate, origin]);

    if (!view.open) {
        return (
            <div
                className="flex h-full min-h-0 flex-col items-center justify-center gap-3"
                data-testid="cinema-guide"
            >
                <ClapperboardIcon className="text-muted-foreground size-10" />
                <p className="text-sm">
                    {guideText ?? t('view.channel.cinema.join_guide')}
                </p>
                <Button
                    type="button"
                    data-testid="cinema-guide-go"
                    onClick={() => navigate(actions.backTo)}
                >
                    {guideActionText ?? t('view.channel.cinema.go_to_channel')}
                </Button>
            </div>
        );
    }

    const items = stageItems<WatchItem>(watch);
    const inviteCode = view.code;
    const locked = view.hostOnlyControls && !view.isHost;
    const participants = view.participants;
    const syncedCount = view.syncedCount;
    const allSynced =
        participants.length > 0 && syncedCount === participants.length;
    const playerReady = media !== null && media.uid === targetUid;
    const currentTitle = targetItem?.title ?? '';
    const syncLabel =
        view.syncStatus === 'synced'
            ? t('view.channel.cinema.sync_playing')
            : view.syncStatus === 'syncing'
              ? t('view.channel.common.syncing')
              : t('view.channel.common.reconnecting');

    return (
        <div
            className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden rounded-[8px] border border-(--cinema-line-soft) bg-(--cinema-bg) text-(--cinema-text)"
            style={CINEMA_THEME_VARS}
            data-testid="cinema-page"
        >
            {/* 顶部细条 */}
            <div className="relative flex h-11 shrink-0 items-center justify-between border-b border-(--cinema-line) bg-(--cinema-top) px-3">
                <div className="flex shrink-0 items-center gap-[7px] text-[13px] whitespace-nowrap">
                    <PageBackButton
                        label={t('view.channel.cinema.back')}
                        testId="cinema-back"
                        className="text-[#a6a6a6] hover:bg-white/6 hover:text-white"
                        onClick={handleBack}
                    />
                    <ClapperboardIcon className="size-4 text-(--cinema-pink)" />
                    <b className="font-semibold">
                        {t('view.channel.common.cinema')}
                    </b>
                    <span className="text-(--cinema-text-2)">{view.title}</span>
                </div>

                <div
                    className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-[13px] text-[#e4e4e4]"
                    style={{ width: 'min(370px, calc(100% - 680px))' }}
                >
                    <span className="block truncate" data-testid="cinema-title">
                        {currentTitle}
                    </span>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                    {participants.length ? (
                        <div
                            className="flex items-center"
                            data-testid="cinema-avatars"
                        >
                            {participants
                                .slice(0, MAX_AVATARS)
                                .map((member, index) => (
                                    <Avatar
                                        key={member.userId}
                                        className={cn(
                                            'size-6 border-0 after:hidden',
                                            index > 0 && '-ml-1'
                                        )}
                                        style={{
                                            boxShadow: `0 0 0 1px #0d0d0d, 0 0 0 2.5px ${
                                                member.synced
                                                    ? '#22c55e'
                                                    : '#f59e0b'
                                            }`
                                        }}
                                        title={member.displayName}
                                    >
                                        {member.avatarUrl ? (
                                            <AvatarImage
                                                src={member.avatarUrl}
                                                alt=""
                                                referrerPolicy="no-referrer"
                                            />
                                        ) : null}
                                        <AvatarFallback
                                            className={`text-[11px] text-white ${cinemaAvatarTone(member.userId)}`}
                                        >
                                            {member.displayName.slice(0, 1)}
                                        </AvatarFallback>
                                    </Avatar>
                                ))}
                        </div>
                    ) : null}

                    <span
                        className="flex items-center gap-1.5 text-xs whitespace-nowrap text-[#d2d2d2]"
                        data-testid="cinema-sync-count"
                    >
                        <i
                            className={cn(
                                CINEMA_DOT_CLASS,
                                allSynced
                                    ? 'bg-(--cinema-green) shadow-[0_0_0_2px_rgba(34,197,94,0.16)]'
                                    : 'bg-(--cinema-amber)'
                            )}
                        />
                        {t('view.channel.common.synced_count', {
                            count: syncedCount
                        })}
                    </span>

                    {invite}

                    <button
                        type="button"
                        className={CINEMA_ICON_BUTTON_CLASS}
                        aria-expanded={chatOpen}
                        aria-label={t('view.channel.cinema.chat_toggle')}
                        title={t('view.channel.cinema.chat_toggle')}
                        data-testid="cinema-chat-toggle"
                        onClick={() => setChatOpen((open) => !open)}
                    >
                        <MessageSquareIcon className="size-[15px]" />
                    </button>

                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={
                                <button
                                    type="button"
                                    className={CINEMA_ICON_BUTTON_CLASS}
                                    aria-label={t(
                                        'view.channel.cinema.more_title'
                                    )}
                                    title={t('view.channel.cinema.more_title')}
                                    data-testid="cinema-more"
                                />
                            }
                        >
                            <MoreHorizontalIcon className="size-[15px]" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                            {inviteCode ? (
                                <DropdownMenuItem
                                    data-testid="cinema-more-copy-code"
                                    onClick={() => {
                                        void copyTextToClipboard(inviteCode, {
                                            successMessage: t(
                                                'view.channel.cinema.code_copied'
                                            ),
                                            errorMessage: t(
                                                'view.channel.cinema.code_copy_failed'
                                            )
                                        });
                                    }}
                                >
                                    <CopyIcon className="size-4" />
                                    {t('view.channel.cinema.copy_invite_code')}
                                </DropdownMenuItem>
                            ) : null}
                            <DropdownMenuItem
                                data-testid="cinema-more-leave"
                                onClick={handleLeave}
                            >
                                <LogOutIcon className="size-4" />
                                {t('view.channel.cinema.leave_cinema')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>

            <div className="flex min-h-0 flex-1">
                <div className="flex min-w-0 flex-1 flex-col">
                    {/* 播放器：纯黑底，16:9 居中 */}
                    <div className="[container-type:size] relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black">
                        {targetItem ? (
                            <div
                                className="relative aspect-video w-full max-w-full bg-black"
                                style={{
                                    width: 'min(100%, calc(100cqh * 16 / 9))'
                                }}
                            >
                                {playerReady && media ? (
                                    <>
                                        <BiliPlayer
                                            key={media.uid}
                                            ref={setPlayer}
                                            src={media.src}
                                            poster={targetItem.cover || null}
                                            cid={media.cid}
                                            bvid={targetItem.bvid}
                                            itemUid={media.uid}
                                            title={targetItem.title}
                                            onPlaybackStateChange={
                                                onPlaybackStateChange
                                            }
                                        />
                                        <div
                                            className="pointer-events-none absolute top-3 left-3 z-10 flex h-[22px] items-center gap-1.5 rounded-[5px] bg-black/50 px-2 text-[11px] text-[#e8e8e8]"
                                            data-testid="cinema-sync-tag"
                                        >
                                            <i
                                                className={cn(
                                                    CINEMA_DOT_CLASS,
                                                    view.syncStatus === 'synced'
                                                        ? 'bg-(--cinema-green) shadow-[0_0_0_2px_rgba(34,197,94,0.16)]'
                                                        : 'bg-(--cinema-amber)'
                                                )}
                                            />
                                            {syncLabel}
                                        </div>
                                    </>
                                ) : null}

                                {mediaLoading ? (
                                    <div
                                        className="absolute inset-0 flex items-center justify-center"
                                        data-testid="cinema-loading"
                                    >
                                        <Spinner className="size-8 text-white/80" />
                                    </div>
                                ) : null}

                                {mediaError ? (
                                    <div
                                        className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center"
                                        role="alert"
                                        data-testid="cinema-error"
                                    >
                                        <TriangleAlertIcon className="size-8 text-white/70" />
                                        <p className="text-sm text-white/80">
                                            {mediaError}
                                        </p>
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            data-testid="cinema-retry"
                                            onClick={() =>
                                                setReloadNonce(
                                                    (value) => value + 1
                                                )
                                            }
                                        >
                                            <RotateCcwIcon data-icon="inline-start" />
                                            {t('view.channel.cinema.retry')}
                                        </Button>
                                    </div>
                                ) : null}
                            </div>
                        ) : (
                            <div
                                className="flex flex-col items-center gap-3"
                                data-testid="cinema-empty"
                            >
                                <ClapperboardIcon className="size-12 text-white/25" />
                                <p className="text-sm text-(--cinema-text-2)">
                                    {t('view.channel.cinema.queue_empty')}
                                </p>
                                <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled={locked}
                                    data-testid="cinema-empty-add"
                                    onClick={() => setPickOpen(true)}
                                >
                                    {t('view.channel.cinema.queue_add')}
                                </Button>
                            </div>
                        )}
                    </div>

                    <CinemaQueueBar
                        items={items}
                        currentUid={watch?.state?.currentUid ?? null}
                        locked={locked}
                        isHost={view.isHost}
                        nameOf={view.nameOf}
                        onAdd={() => setPickOpen(true)}
                        onPlay={handlePlay}
                        onRemove={handleRemove}
                        onMove={handleMove}
                        onClear={handleClear}
                    />
                </div>

                {chatOpen ? (
                    <aside
                        className="flex w-[300px] shrink-0 flex-col border-l border-(--cinema-line) bg-(--cinema-chat)"
                        data-testid="cinema-chat"
                    >
                        {chat}
                    </aside>
                ) : null}
            </div>

            <CinemaPickDialog
                open={pickOpen}
                onOpenChange={setPickOpen}
                queueEmpty={items.length === 0}
                onAdd={handleAdd}
            />
        </div>
    );
}
