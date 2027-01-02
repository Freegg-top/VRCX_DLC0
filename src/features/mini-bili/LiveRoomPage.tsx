// 直播观看页：铺满内容宽度的 16:9 直播播放器 + 标题 / 主播 / 人气 · 看过 · 粉丝 / 操作。
//
// 直播流地址由程序侧给（`bili__live_play_url`），直接交给 <video> 播；
// 弹幕由程序侧实时推送（`bili-live-danmaku` 事件），只能看、不能发。
// 主播头像 / 昵称 / 粉丝数 / 认证说明另走 `bili__live_room_info`，拿不到就回退到列表数据。
// 内容不长，整页滚动，没有吸顶小栏。

import {
    ArrowLeftIcon,
    ExternalLinkIcon,
    Link2Icon,
    RadioIcon,
    TriangleAlertIcon,
    UserIcon
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { BackgroundPlaybackToggle } from '@/features/media-auto-pause/MediaAutoPausedPlaceholder';
import { commands } from '@/platform/tauri/bindings';
import { isRecord } from '@/shared/utils/record';
import { Avatar, AvatarFallback } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { useLiveRoomActions } from './liveRoomActions';
import { formatCount, normalizeImageUrl, readBiliError } from './miniBiliModel';
import type { BiliLiveRoom } from './miniBiliRepository';
import { LivePlayer } from './player/LivePlayer';
import { useLiveDanmaku } from './player/useLiveDanmaku';
import { useLiveRoomInfo } from './useLiveRoomInfo';

type PlayUrlPhase = 'loading' | 'ready' | 'error';

/** 命令返回 `{ urls: string[] }`：`urls[0]` 是主线路，其余是备用线路。 */
function parseLivePlayUrls(value: unknown): string[] {
    if (!isRecord(value) || !Array.isArray(value.urls)) {
        return [];
    }
    const urls: string[] = [];
    for (const entry of value.urls) {
        if (typeof entry === 'string' && entry.trim() !== '') {
            urls.push(entry.trim());
        }
    }
    return urls;
}

export function LiveRoomPage({
    room,
    onBack
}: {
    room: BiliLiveRoom;
    /** 「返回」：回到直播列表与它之前的滚动位置。 */
    onBack: () => void;
}) {
    const { t, i18n } = useTranslation();
    const { recordingRoomId, copyLink, record, open, dialog } =
        useLiveRoomActions();
    const danmaku = useLiveDanmaku(room.roomId);
    // 主播头像 / 昵称 / 粉丝数 / 认证说明：失败时静默，页面照常显示。
    const roomInfo = useLiveRoomInfo(room.roomId);

    const [phase, setPhase] = useState<PlayUrlPhase>('loading');
    const [urls, setUrls] = useState<string[]>([]);
    /** B 站自己的说明；null = 没给文案，界面只显示通用提示。 */
    const [error, setError] = useState<string | null>(null);
    /** 每请求一次播放地址加一；上一个请求的结果随之作废。 */
    const [attempt, setAttempt] = useState(0);
    /** 加载失败的那张头像地址；换了地址之后自动再试一次。 */
    const [failedFace, setFailedFace] = useState<string | null>(null);

    const requestPlayUrl = useCallback(() => {
        setAttempt((value) => value + 1);
    }, []);

    // 进入页面请求一次；「重试」与下播后恢复都只是再请求一次。
    useEffect(() => {
        let active = true;
        setPhase('loading');
        setError(null);
        const load = async () => {
            try {
                const next = parseLivePlayUrls(
                    await commands.biliLivePlayUrl(room.roomId, null)
                );
                if (!active) {
                    return;
                }
                if (next.length === 0) {
                    setUrls([]);
                    setPhase('error');
                    return;
                }
                setUrls(next);
                setPhase('ready');
            } catch (loadError) {
                if (!active) {
                    return;
                }
                setUrls([]);
                setError(readBiliError(loadError).message);
                setPhase('error');
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [attempt, room.roomId]);

    // 下播后恢复直播：重新请求播放地址（播放器会重新加载并自动播放）。
    const liveRef = useRef(true);
    useEffect(() => {
        if (danmaku.live === liveRef.current) {
            return;
        }
        liveRef.current = danmaku.live;
        if (danmaku.live) {
            requestPlayUrl();
        }
    }, [danmaku.live, requestPlayUrl]);

    // 人气用列表带来的在线人数：弹幕通道给的 popularity 实测恒为 1，不可靠，不用它。
    const online =
        Number.isFinite(room.online) && room.online > 0 ? room.online : null;
    const watched = danmaku.watched;
    // 「看过」优先用事件自带的文字（`textSmall`），没有再自己格式化。
    const watchedText =
        danmaku.watchedText || formatCount(watched, i18n.language);
    const fans = roomInfo.info?.fans ?? null;
    const stats = [
        online === null
            ? null
            : {
                  key: 'popularity',
                  label: t('view.mini_bili.live_popularity'),
                  value: formatCount(online, i18n.language)
              },
        watched === null
            ? null
            : {
                  key: 'watched',
                  label: t('view.mini_bili.live_watched'),
                  value: watchedText
              },
        fans === null
            ? null
            : {
                  key: 'fans',
                  label: t('view.mini_bili.live_fans'),
                  value: formatCount(fans, i18n.language)
              }
    ].filter((stat) => stat !== null);

    // 主播一行：接口给了就用接口的，没给 / 失败就回退到列表里的昵称与占位头像。
    const streamerName =
        roomInfo.info?.uname || room.uname || t('view.mini_bili.unknown_user');
    const face = normalizeImageUrl(roomInfo.info?.face);
    const faceUrl = face !== null && face !== failedFace ? face : null;
    const officialDesc = roomInfo.info?.officialDesc ?? null;

    return (
        <div
            className="flex min-w-0 flex-col gap-3"
            data-testid="mini-bili-live-room"
        >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-ml-1"
                    data-testid="mini-bili-live-room-back"
                    onClick={onBack}
                >
                    <ArrowLeftIcon data-icon="inline-start" />
                    {t('view.mini_bili.uploader_back')}
                </Button>
                <BackgroundPlaybackToggle
                    testId="bili-live-background-playback"
                    compact
                />
            </div>

            <div
                className="overflow-hidden rounded-(--bili-radius-media) bg-black"
                data-testid="mini-bili-live-room-player"
            >
                {phase === 'ready' ? (
                    <LivePlayer
                        urls={urls}
                        title={room.title || room.uname}
                        danmakuItems={danmaku.items}
                        clock={danmaku.clock}
                        danmakuStatus={danmaku.status}
                        onRetryDanmaku={danmaku.retry}
                        live={danmaku.live}
                        offlineMessage={danmaku.streamMessage}
                        onRequestPlayUrl={requestPlayUrl}
                    />
                ) : (
                    <div className="relative flex aspect-video w-full items-center justify-center">
                        {phase === 'loading' ? (
                            <div
                                className="flex items-center justify-center"
                                data-testid="mini-bili-live-room-loading"
                            >
                                <Spinner className="size-8 text-white/80" />
                                <span className="sr-only">
                                    {t('view.mini_bili.live_loading')}
                                </span>
                            </div>
                        ) : (
                            <div
                                className="flex flex-col items-center gap-3 px-4 text-center text-white"
                                role="alert"
                                data-testid="mini-bili-live-room-error"
                            >
                                <TriangleAlertIcon className="size-8 text-white/70" />
                                <p className="text-sm">
                                    {t('view.mini_bili.live_load_failed')}
                                </p>
                                {error ? (
                                    <p className="max-w-full text-xs break-words text-white/70">
                                        {error}
                                    </p>
                                ) : null}
                                <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    data-testid="mini-bili-live-room-retry"
                                    onClick={requestPlayUrl}
                                >
                                    {t('view.freegg_music.retry')}
                                </Button>
                            </div>
                        )}
                    </div>
                )}
            </div>

            <div className="flex min-w-0 flex-col gap-3 px-1">
                <h2
                    className="text-xl leading-7 font-semibold break-words"
                    data-testid="mini-bili-live-room-title"
                >
                    {room.title || '—'}
                </h2>

                <div
                    className="flex min-w-0 flex-wrap items-center gap-3"
                    data-testid="mini-bili-live-room-streamer"
                >
                    <Avatar className="size-10 shrink-0">
                        {faceUrl ? (
                            // B 站图床会按 Referer 防盗链，不带 Referer 才加载得出来。
                            <img
                                className="size-full rounded-full object-cover"
                                src={faceUrl}
                                alt={streamerName}
                                referrerPolicy="no-referrer"
                                data-testid="mini-bili-live-room-face"
                                onError={() => {
                                    setFailedFace(faceUrl);
                                }}
                            />
                        ) : (
                            <AvatarFallback data-testid="mini-bili-live-room-face-fallback">
                                <UserIcon className="size-4" />
                            </AvatarFallback>
                        )}
                    </Avatar>
                    <div className="flex min-w-0 flex-col">
                        <div className="flex min-w-0 items-center gap-1.5">
                            <span
                                className="min-w-0 truncate text-sm font-medium"
                                data-testid="mini-bili-live-room-streamer-name"
                            >
                                {streamerName}
                            </span>
                            {officialDesc ? (
                                <span
                                    className="text-muted-foreground min-w-0 truncate text-xs"
                                    data-testid="mini-bili-live-room-official"
                                >
                                    {officialDesc}
                                </span>
                            ) : null}
                        </div>
                        {room.areaName ? (
                            <span className="text-muted-foreground text-xs">
                                {room.areaName}
                            </span>
                        ) : null}
                    </div>
                </div>

                {stats.length ? (
                    <dl
                        className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs"
                        data-testid="mini-bili-live-room-stats"
                    >
                        {stats.map((stat) => (
                            <div
                                key={stat.key}
                                className="flex items-center gap-1"
                                data-testid={`mini-bili-live-room-stat-${stat.key}`}
                            >
                                <dt>{stat.label}</dt>
                                <dd className="text-foreground tabular-nums">
                                    {stat.value || '0'}
                                </dd>
                            </div>
                        ))}
                    </dl>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        variant="default"
                        size="sm"
                        data-testid="mini-bili-live-room-copy"
                        onClick={() => {
                            copyLink(room);
                        }}
                    >
                        <Link2Icon data-icon="inline-start" />
                        {t('view.mini_bili.copy_play_link')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={recordingRoomId !== null}
                        data-testid="mini-bili-live-room-record"
                        onClick={() => {
                            void record(room);
                        }}
                    >
                        {recordingRoomId === room.roomId ? (
                            <Spinner data-icon="inline-start" />
                        ) : (
                            <RadioIcon data-icon="inline-start" />
                        )}
                        {t('view.media_tools.record_live')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="mini-bili-live-room-open"
                        onClick={() => {
                            open(room);
                        }}
                    >
                        <ExternalLinkIcon data-icon="inline-start" />
                        {t('view.mini_bili.open_in_browser')}
                    </Button>
                </div>
            </div>

            {/* 安装对话框放在页面外层：它自己也是一个弹窗，嵌套渲染没必要。 */}
            {dialog}
        </div>
    );
}
