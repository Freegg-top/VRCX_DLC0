// 应用内的 B 站播放器：自定义控制条、音量、弹幕层、网页全屏 / 全屏。
//
// 播放器根节点通过 portal 渲染到一个自己建的容器里：
// - 普通状态：容器挂在页面给的占位槽（aspect-video）里，跟着弹窗布局走；
// - 网页全屏 / 全屏：容器整体挪到 document.body，根节点变成 fixed inset-0 铺满窗口。
// 容器始终是同一个 DOM 节点（视频元素不重建），所以切换全屏不会打断播放。

import {
    Minimize2Icon,
    PlayIcon,
    RotateCcwIcon,
    TriangleAlertIcon,
    UserIcon
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type FocusEvent as ReactFocusEvent,
    type JSX,
    type KeyboardEvent as ReactKeyboardEvent
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { registerWatchPlayerAdapter, type WatchState } from '@/features/party';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { requestMiniBiliOpen } from '../pendingOpenRequest';
import type { DanmakuSettings as DanmakuSettingsValue } from './danmakuEngine';
import { DanmakuOverlay } from './DanmakuOverlay';
import {
    PlayerControls,
    SEEK_STEP_SECONDS,
    type OpenPanel
} from './PlayerControls';
import {
    isKeyboardFocused,
    isTextEntry,
    isValueControl
} from './playerKeyboard';
import {
    DEFAULT_PLAYER_VOLUME,
    clampPlayerVolume,
    readDanmakuSettings,
    readPlayerMuted,
    readPlayerVolume,
    writeDanmakuSettings,
    writePlayerMuted,
    writePlayerVolume
} from './playerSettings';
import type { BiliPlayerProps } from './playerTypes';
import { useDanmakuItems } from './useDanmaku';
import { useVideoFullscreen } from './useVideoFullscreen';

const CONTROLS_HIDE_DELAY_MS = 2500;
const VOLUME_STEP = 5;
const ACTIVITY_THROTTLE_MS = 200;
const MIN_PANEL_HEIGHT = 160;
const PANEL_CHROME_HEIGHT = 72;

type PlaybackStatus = 'loading' | 'ready' | 'error';

function bufferedEndAt(video: HTMLVideoElement): number {
    const ranges = video.buffered;
    const time = video.currentTime;
    let end = 0;
    for (let index = 0; index < ranges.length; index++) {
        const stop = ranges.end(index);
        if (ranges.start(index) <= time + 0.5 && stop >= time) {
            return stop;
        }
        if (stop > end) {
            end = stop;
        }
    }
    return end;
}

/** 「一起看」：进度相差超过这个值才跳转，避免各端微小的时钟误差来回纠正。 */
const WATCH_SEEK_THRESHOLD_SECONDS = 2;
/** 「一起看」：本机进度变化通知同步引擎的最小间隔。 */
const WATCH_NOTIFY_INTERVAL_MS = 1000;

/**
 * 「一起看」：远端要求切到另一个视频时，先把要应用的状态记在这里，等新视频的
 * 播放器挂载并读到时长后再应用（跳进度 + 播放 / 暂停），保证切视频后各端进度一致。
 * 带保存时间：打开失败或超时后丢弃，避免残留到用户下一次手动打开同一个视频。
 */
const WATCH_PENDING_APPLY_TTL_MS = 30_000;

let pendingWatchApply: { state: WatchState; at: number } | null = null;

/** 两个状态指向的是不是同一个视频（BV 号 + 分 P；任一侧没有分 P 时只比 BV 号）。 */
function isSameWatchVideo(
    left: { bvid: string; cid: number | null },
    right: { bvid: string; cid: number | null }
): boolean {
    if (left.bvid !== right.bvid) {
        return false;
    }
    return left.cid === null || right.cid === null || left.cid === right.cid;
}

/** 把一起看的远端状态写到一个视频元素上（跳进度、播放或暂停）。 */
function applyWatchStateToVideo(
    video: HTMLVideoElement,
    state: WatchState
): void {
    const targetSeconds = state.positionMs / 1000;
    if (
        Number.isFinite(targetSeconds) &&
        Math.abs(video.currentTime - targetSeconds) >
            WATCH_SEEK_THRESHOLD_SECONDS
    ) {
        video.currentTime = targetSeconds;
    }
    if (state.playing) {
        void video.play().catch(() => undefined);
    } else {
        video.pause();
    }
}

export function BiliPlayer({
    src,
    poster = null,
    cid = null,
    bvid = null,
    title,
    downloadQualities,
    onDownload,
    onOpenUploader,
    compact = false
}: BiliPlayerProps): JSX.Element {
    const { t } = useTranslation();
    const rootRef = useRef<HTMLDivElement>(null);
    const slotRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    // portal 容器和弹层宿主整个生命周期只建一次。
    const [portalContainer] = useState(() => document.createElement('div'));
    const [panelHost] = useState(() => document.createElement('div'));

    const [status, setStatus] = useState<PlaybackStatus>('loading');
    const [buffering, setBuffering] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [started, setStarted] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [bufferedEnd, setBufferedEnd] = useState(0);
    const [volume, setVolume] = useState(readPlayerVolume);
    const [muted, setMuted] = useState(readPlayerMuted);
    const [danmakuSettings, setDanmakuSettings] = useState(readDanmakuSettings);
    const [controlsVisible, setControlsVisible] = useState(true);
    const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
    const panelOpen = openPanel !== null;
    const [controlsHovered, setControlsHovered] = useState(false);
    const [keyboardFocus, setKeyboardFocus] = useState(false);
    const [activity, setActivity] = useState(0);
    const [playerHeight, setPlayerHeight] = useState(0);

    const {
        mode: fullscreenMode,
        layoutFullscreen,
        toggleWebFullscreen,
        toggleWindowFullscreen,
        exitFullscreen
    } = useVideoFullscreen(rootRef);
    const danmaku = useDanmakuItems(cid);

    // 键盘处理在 window 上监听，需要读到最新的状态与回调。
    const hoveredRef = useRef(false);
    const panelOpenRef = useRef(false);
    const fullscreenModeRef = useRef(fullscreenMode);
    const statusRef = useRef(status);
    const durationRef = useRef(duration);
    const volumeRef = useRef(volume);
    const currentTimeRef = useRef(currentTime);
    const mutedRef = useRef(muted);
    const danmakuSettingsRef = useRef(danmakuSettings);
    const lastVolumeRef = useRef(volume > 0 ? volume : DEFAULT_PLAYER_VOLUME);
    const lastActivityRef = useRef(0);
    // 「一起看」适配器读取的是最新的一份视频信息（适配器在挂载时注册一次）。
    const bvidRef = useRef(bvid);
    const cidRef = useRef(cid);
    const titleRef = useRef(title);
    const posterRef = useRef(poster);
    const watchListenersRef = useRef(new Set<(state: WatchState) => void>());
    const lastWatchNotifyRef = useRef(0);
    // 节流期间保留一次「尾部通知」用的定时器。
    const watchTrailingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
        null
    );

    // 事件处理在 window 上监听，需要读到最新的状态与回调：渲染后同步到 ref。
    useEffect(() => {
        fullscreenModeRef.current = fullscreenMode;
        statusRef.current = status;
        durationRef.current = duration;
        volumeRef.current = volume;
        mutedRef.current = muted;
        currentTimeRef.current = currentTime;
        danmakuSettingsRef.current = danmakuSettings;
        panelOpenRef.current = panelOpen;
        bvidRef.current = bvid;
        cidRef.current = cid;
        titleRef.current = title;
        posterRef.current = poster;
    });

    /** 「一起看」：读出本机当前的播放状态（没有视频元素时返回 null）。 */
    const readWatchState = useCallback((): WatchState | null => {
        const video = videoRef.current;
        if (!video) {
            return null;
        }
        return {
            bvid: bvidRef.current ?? '',
            cid: cidRef.current ?? null,
            title: titleRef.current,
            cover: posterRef.current ?? '',
            durationMs: Math.round(
                (Number.isFinite(video.duration) ? video.duration : 0) * 1000
            ),
            positionMs: Math.round(video.currentTime * 1000),
            playing: !video.paused && !video.ended
        };
    }, []);

    /** 「一起看」：立刻把本机当前播放状态发给同步引擎。 */
    const emitWatchState = useCallback(() => {
        const state = readWatchState();
        if (!state) {
            return;
        }
        lastWatchNotifyRef.current = Date.now();
        for (const listener of watchListenersRef.current) {
            listener(state);
        }
    }, [readWatchState]);

    /**
     * 「一起看」：把本机当前播放状态告诉同步引擎。
     * `throttle` 为 true 时按固定间隔节流，并保证最后一次变化一定会补发一次
     * （否则暂停时拖动进度这类只产生少量变化的情况可能整段丢失）。
     */
    const notifyWatchListeners = useCallback(
        (throttle = false) => {
            if (!videoRef.current) {
                return;
            }
            if (
                throttle &&
                Date.now() - lastWatchNotifyRef.current <
                    WATCH_NOTIFY_INTERVAL_MS
            ) {
                if (!watchTrailingTimerRef.current) {
                    watchTrailingTimerRef.current = setTimeout(() => {
                        watchTrailingTimerRef.current = null;
                        emitWatchState();
                    }, WATCH_NOTIFY_INTERVAL_MS);
                }
                return;
            }
            emitWatchState();
        },
        [emitWatchState]
    );

    // 播放器挂载期间把「一起看」的播放器适配器注册进去，卸载时摘掉。
    useEffect(() => {
        const listeners = watchListenersRef.current;
        const trailingTimer = watchTrailingTimerRef;
        const getState = () => readWatchState();
        const applyState = (state: WatchState) => {
            const video = videoRef.current;
            const current = {
                bvid: bvidRef.current ?? '',
                cid: cidRef.current ?? null
            };
            // 远端在放另一个视频（BV 号或分 P 不同）：请小B站打开它，
            // 等新播放器挂载后再应用进度。
            if (
                state.bvid &&
                current.bvid &&
                !isSameWatchVideo(state, current)
            ) {
                pendingWatchApply = { state, at: Date.now() };
                requestMiniBiliOpen({
                    kind: 'video',
                    bvid: state.bvid,
                    cid: state.cid ?? null
                });
                return;
            }
            if (!video) {
                // 同一个视频但播放器还没挂载：留给挂载后的「读取到时长」时机应用。
                pendingWatchApply = { state, at: Date.now() };
                return;
            }
            pendingWatchApply = null;
            applyWatchStateToVideo(video, state);
        };
        registerWatchPlayerAdapter({
            getState,
            applyState,
            subscribe(listener) {
                listeners.add(listener);
                return () => {
                    listeners.delete(listener);
                };
            }
        });
        return () => {
            if (trailingTimer.current) {
                clearTimeout(trailingTimer.current);
                trailingTimer.current = null;
            }
            registerWatchPlayerAdapter(null);
        };
    }, [readWatchState]);

    const updateDanmakuSettings = useCallback(
        (patch: Partial<DanmakuSettingsValue>) => {
            const next = { ...danmakuSettingsRef.current, ...patch };
            danmakuSettingsRef.current = next;
            setDanmakuSettings(next);
            writeDanmakuSettings(next);
        },
        []
    );

    const applyVolume = useCallback(
        (nextVolume: number, nextMuted: boolean) => {
            const video = videoRef.current;
            if (video) {
                video.volume = nextVolume / 100;
                video.muted = nextMuted;
            }
            setVolume(nextVolume);
            setMuted(nextMuted);
            writePlayerVolume(nextVolume);
            writePlayerMuted(nextMuted);
        },
        []
    );

    const handleVolumeChange = useCallback(
        (requested: number) => {
            const next = clampPlayerVolume(requested);
            if (next > 0) {
                lastVolumeRef.current = next;
            }
            // 静音时拖动滑杆：直接取消静音并采用新音量。
            applyVolume(next, next === 0 ? mutedRef.current : false);
        },
        [applyVolume]
    );

    const handleToggleMute = useCallback(() => {
        const currentVolume = volumeRef.current;
        if (mutedRef.current || currentVolume === 0) {
            applyVolume(
                currentVolume === 0 ? lastVolumeRef.current : currentVolume,
                false
            );
        } else {
            applyVolume(currentVolume, true);
        }
    }, [applyVolume]);

    const seekTo = useCallback((time: number) => {
        const video = videoRef.current;
        const limit =
            video && Number.isFinite(video.duration) && video.duration > 0
                ? video.duration
                : durationRef.current;
        const clamped = Math.min(
            limit > 0 ? limit : Number.MAX_SAFE_INTEGER,
            Math.max(0, time)
        );
        setCurrentTime(clamped);
        if (video) {
            try {
                video.currentTime = clamped;
            } catch {
                // 还没有元数据：忽略，等元数据到了再定位。
            }
        }
    }, []);

    const seekBy = useCallback(
        (delta: number) => {
            const video = videoRef.current;
            const base =
                video && Number.isFinite(video.currentTime)
                    ? video.currentTime
                    : currentTimeRef.current;
            seekTo(base + delta);
        },
        [seekTo]
    );

    const handleTogglePlay = useCallback(() => {
        const video = videoRef.current;
        if (!video || statusRef.current === 'error') {
            return;
        }
        if (video.paused || video.ended) {
            if (video.ended) {
                try {
                    video.currentTime = 0;
                } catch {
                    // 忽略
                }
            }
            Promise.resolve(video.play()).catch(() => undefined);
        } else {
            video.pause();
        }
    }, []);

    const handleRetry = useCallback(() => {
        const video = videoRef.current;
        setStatus('loading');
        setBuffering(false);
        setCurrentTime(0);
        video?.load();
    }, []);

    const handlePointerActivity = useCallback(() => {
        const now = performance.now();
        if (now - lastActivityRef.current < ACTIVITY_THROTTLE_MS) {
            return;
        }
        lastActivityRef.current = now;
        setActivity((value) => value + 1);
    }, []);

    const handleFocus = useCallback((event: ReactFocusEvent<HTMLElement>) => {
        const active = event.currentTarget.ownerDocument.activeElement;
        setKeyboardFocus(
            event.currentTarget.contains(active) && isKeyboardFocused(active)
        );
    }, []);

    const handleBlur = useCallback((event: ReactFocusEvent<HTMLElement>) => {
        const next = event.relatedTarget;
        setKeyboardFocus(
            next instanceof Node &&
                event.currentTarget.contains(next) &&
                isKeyboardFocused(next)
        );
    }, []);

    // 铺满窗口时把 Tab 焦点圈在播放器里：外层弹窗的焦点陷阱不认识挪到 body 的播放器。
    const handleRootKeyDown = useCallback(
        (event: ReactKeyboardEvent<HTMLElement>) => {
            if (event.key !== 'Tab' || !layoutFullscreen) {
                return;
            }
            const root = event.currentTarget;
            const tabbable = Array.from(
                root.querySelectorAll<HTMLElement>(
                    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                )
            ).filter((element) => element.offsetParent !== null);
            if (tabbable.length === 0) {
                return;
            }
            const first = tabbable[0];
            const last = tabbable[tabbable.length - 1];
            const active = root.ownerDocument.activeElement;
            if (event.shiftKey && (active === first || active === root)) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && active === last) {
                event.preventDefault();
                first.focus();
            }
        },
        [layoutFullscreen]
    );

    // 换视频：状态归零（视频元素靠 key 重建）。
    useEffect(() => {
        setStatus('loading');
        setBuffering(false);
        setPlaying(false);
        setStarted(false);
        setCurrentTime(0);
        setDuration(0);
        setBufferedEnd(0);
    }, [src]);

    // 音量 / 静音落到视频元素上（换视频后元素是新的，要重新设置）。
    useEffect(() => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        video.volume = volume / 100;
        video.muted = muted;
    }, [volume, muted, src]);

    // 播放时每帧刷新进度，暂停时靠 timeupdate。
    useEffect(() => {
        if (!playing) {
            return;
        }
        let request = 0;
        let lastTime = -1;
        let lastBuffered = -1;
        const tick = () => {
            const video = videoRef.current;
            if (video) {
                const time = video.currentTime;
                if (Math.abs(time - lastTime) >= 0.05) {
                    lastTime = time;
                    setCurrentTime(time);
                }
                const buffered = bufferedEndAt(video);
                if (Math.abs(buffered - lastBuffered) >= 0.5) {
                    lastBuffered = buffered;
                    setBufferedEnd(buffered);
                }
            }
            request = requestAnimationFrame(tick);
        };
        request = requestAnimationFrame(tick);
        return () => {
            cancelAnimationFrame(request);
        };
    }, [playing]);

    // 控制条自动隐藏：播放中 2.5 秒没动静就收起；暂停、鼠标停在控制条上、
    // 面板开着、键盘焦点在里面时一直显示。
    useEffect(() => {
        // 有动静（鼠标移动、进入 / 离开控制条、开关面板、暂停）就先显示出来，再重新计时。
        setControlsVisible(true);
        if (!playing || panelOpen || controlsHovered || keyboardFocus) {
            return;
        }
        const timer = window.setTimeout(() => {
            setControlsVisible(false);
        }, CONTROLS_HIDE_DELAY_MS);
        return () => {
            window.clearTimeout(timer);
        };
    }, [playing, panelOpen, controlsHovered, keyboardFocus, activity]);

    // 播放器根节点：普通状态挂在占位槽里，铺满窗口时挪到 body。
    useLayoutEffect(() => {
        const target = layoutFullscreen ? document.body : slotRef.current;
        if (target && portalContainer.parentElement !== target) {
            target.appendChild(portalContainer);
        }
    }, [layoutFullscreen, portalContainer]);

    useLayoutEffect(() => {
        const root = rootRef.current;
        if (root && panelHost.parentElement !== root) {
            root.appendChild(panelHost);
        }
    }, [panelHost]);

    useEffect(() => {
        return () => {
            portalContainer.remove();
            panelHost.remove();
        };
    }, [portalContainer, panelHost]);

    useEffect(() => {
        const root = rootRef.current;
        if (!root || typeof ResizeObserver !== 'function') {
            return;
        }
        const observer = new ResizeObserver(() => {
            setPlayerHeight(Math.round(root.getBoundingClientRect().height));
        });
        observer.observe(root);
        return () => {
            observer.disconnect();
        };
    }, []);

    // 快捷键：只在播放器被聚焦或鼠标悬停时生效；输入框里不抢键；不碰 Ctrl / Cmd / Alt 组合。
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (
                event.defaultPrevented ||
                event.ctrlKey ||
                event.metaKey ||
                event.altKey
            ) {
                return;
            }
            const root = rootRef.current;
            if (!root) {
                return;
            }
            const target = event.target instanceof Node ? event.target : null;
            const inside = target !== null && root.contains(target);

            if (event.key === 'Escape') {
                if (document.fullscreenElement) {
                    // 元素全屏（没有窗口 API 时的退路）：浏览器自己会处理 Esc。
                    return;
                }
                if (
                    fullscreenModeRef.current === 'normal' &&
                    !panelOpenRef.current
                ) {
                    // 普通状态下不归播放器管：让外层弹窗自己处理。
                    return;
                }
                // 先关面板，再退全屏；按键到此为止，不让外层弹窗也跟着关。
                event.preventDefault();
                event.stopPropagation();
                if (panelOpenRef.current) {
                    setOpenPanel(null);
                    return;
                }
                exitFullscreen();
                return;
            }

            if (!inside && !hoveredRef.current) {
                return;
            }
            if (isTextEntry(target)) {
                return;
            }
            const ownsKeys = isValueControl(target);
            switch (event.key) {
                case ' ':
                case 'Spacebar': {
                    if (ownsKeys) {
                        return;
                    }
                    // 键盘聚焦在按钮上时，空格是「按下这个按钮」。
                    if (
                        target instanceof HTMLButtonElement &&
                        isKeyboardFocused(target)
                    ) {
                        return;
                    }
                    event.preventDefault();
                    handleTogglePlay();
                    return;
                }
                case 'ArrowLeft':
                    if (ownsKeys) {
                        return;
                    }
                    event.preventDefault();
                    seekBy(-SEEK_STEP_SECONDS);
                    return;
                case 'ArrowRight':
                    if (ownsKeys) {
                        return;
                    }
                    event.preventDefault();
                    seekBy(SEEK_STEP_SECONDS);
                    return;
                case 'ArrowUp':
                    if (ownsKeys) {
                        return;
                    }
                    event.preventDefault();
                    handleVolumeChange(volumeRef.current + VOLUME_STEP);
                    return;
                case 'ArrowDown':
                    if (ownsKeys) {
                        return;
                    }
                    event.preventDefault();
                    handleVolumeChange(volumeRef.current - VOLUME_STEP);
                    return;
                case 'm':
                case 'M':
                    event.preventDefault();
                    handleToggleMute();
                    return;
                default:
                    return;
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => {
            window.removeEventListener('keydown', onKeyDown, true);
        };
    }, [
        exitFullscreen,
        handleToggleMute,
        handleTogglePlay,
        handleVolumeChange,
        seekBy
    ]);

    const showSpinner = status === 'loading' || buffering;
    const showBigPlay = status === 'ready' && !playing && !started && !compact;
    // 紧凑模式（小栏里）只留画面：控制条放不下，也不需要
    const showControls = controlsVisible && !compact;
    const exitLabel =
        fullscreenMode === 'window'
            ? t('view.mini_bili.player_exit_fullscreen')
            : t('view.mini_bili.player_exit_web_fullscreen');

    return (
        <>
            <div
                ref={slotRef}
                className="relative aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-black"
                data-testid="bili-player-slot"
            />
            {createPortal(
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 播放器自己处理悬停、聚焦和快捷键
                <div
                    ref={rootRef}
                    role="group"
                    aria-label={title}
                    tabIndex={0}
                    className={cn(
                        '@container absolute inset-0 overflow-hidden bg-black text-white outline-none select-none focus-visible:ring-2 focus-visible:ring-white/50 focus-visible:ring-inset',
                        layoutFullscreen
                            ? 'fixed inset-0 z-[70]'
                            : 'rounded-lg',
                        !controlsVisible && 'cursor-none'
                    )}
                    onPointerMove={handlePointerActivity}
                    onPointerDown={handlePointerActivity}
                    onPointerEnter={() => {
                        hoveredRef.current = true;
                    }}
                    onPointerLeave={() => {
                        hoveredRef.current = false;
                    }}
                    onFocus={handleFocus}
                    onBlur={handleBlur}
                    onKeyDown={handleRootKeyDown}
                    data-testid="bili-player"
                    data-fullscreen-mode={fullscreenMode}
                >
                    {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- B 站直链没有字幕轨可给 */}
                    <video
                        key={src}
                        ref={videoRef}
                        className="absolute inset-0 size-full object-contain"
                        src={src}
                        poster={poster ?? undefined}
                        controls={false}
                        controlsList="nodownload"
                        disablePictureInPicture
                        playsInline
                        preload="auto"
                        onClick={handleTogglePlay}
                        onDoubleClick={toggleWebFullscreen}
                        onContextMenu={(event) => event.preventDefault()}
                        onLoadedMetadata={() => {
                            const video = videoRef.current;
                            setDuration(
                                video && Number.isFinite(video.duration)
                                    ? video.duration
                                    : 0
                            );
                            // 刚按「一起看」的远端要求切到了这个视频：应用之前记下的进度和播放状态
                            // （超过保存时限的旧记录直接丢弃，避免影响用户之后手动打开的视频）。
                            const pending = pendingWatchApply;
                            pendingWatchApply = null;
                            if (
                                video &&
                                pending &&
                                Date.now() - pending.at <
                                    WATCH_PENDING_APPLY_TTL_MS &&
                                (!pending.state.bvid ||
                                    isSameWatchVideo(pending.state, {
                                        bvid: bvid ?? '',
                                        cid
                                    }))
                            ) {
                                applyWatchStateToVideo(video, pending.state);
                            }
                        }}
                        onCanPlay={() => {
                            setStatus('ready');
                            setBuffering(false);
                        }}
                        onPlay={() => {
                            setPlaying(true);
                            setStarted(true);
                            setBuffering(false);
                            notifyWatchListeners();
                        }}
                        onPlaying={() => setBuffering(false)}
                        onPause={() => {
                            setPlaying(false);
                            notifyWatchListeners();
                        }}
                        onEnded={() => notifyWatchListeners()}
                        // 拖动进度结束立即通知（不等节流），暂停时的 seek 也能同步给房间里的人。
                        onSeeked={() => notifyWatchListeners()}
                        onWaiting={() => setBuffering(true)}
                        onTimeUpdate={() => {
                            const video = videoRef.current;
                            if (video) {
                                setCurrentTime(video.currentTime);
                                setBufferedEnd(bufferedEndAt(video));
                            }
                            notifyWatchListeners(true);
                        }}
                        onProgress={() => {
                            const video = videoRef.current;
                            if (video) {
                                setBufferedEnd(bufferedEndAt(video));
                            }
                        }}
                        onError={() => {
                            setStatus('error');
                            setPlaying(false);
                            setBuffering(false);
                        }}
                        data-testid="bili-player-video"
                    />

                    <DanmakuOverlay
                        videoRef={videoRef}
                        src={src}
                        items={danmaku.items}
                        settings={danmakuSettings}
                    />

                    {showSpinner ? (
                        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                            <Spinner className="size-8 text-white/80" />
                        </div>
                    ) : null}

                    {showBigPlay ? (
                        <button
                            type="button"
                            aria-label={t('view.mini_bili.player_play')}
                            className="absolute top-1/2 left-1/2 z-10 flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition-transform outline-none hover:scale-105 hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white/70"
                            onClick={handleTogglePlay}
                            data-testid="bili-player-big-play"
                        >
                            <PlayIcon className="size-8 translate-x-0.5 fill-current" />
                        </button>
                    ) : null}

                    {status === 'error' ? (
                        <div
                            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/80 px-4 text-center"
                            role="alert"
                            data-testid="bili-player-error"
                        >
                            <TriangleAlertIcon className="size-8 text-white/70" />
                            <p className="text-sm">
                                {t('view.mini_bili.player_error')}
                            </p>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={handleRetry}
                                data-testid="bili-player-retry"
                            >
                                <RotateCcwIcon data-icon="inline-start" />
                                {t('view.mini_bili.player_retry')}
                            </Button>
                        </div>
                    ) : null}

                    {layoutFullscreen ? (
                        <div
                            className={cn(
                                'pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 bg-gradient-to-b from-black/70 to-transparent px-4 pt-3 pb-8 transition-opacity duration-200',
                                controlsVisible ? 'opacity-100' : 'opacity-0'
                            )}
                            data-testid="bili-player-header"
                        >
                            <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-white">
                                    {title}
                                </p>
                                {onOpenUploader ? (
                                    <button
                                        type="button"
                                        className={cn(
                                            'mt-1 inline-flex items-center gap-1 text-xs text-white/75 transition-colors outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-white/70',
                                            controlsVisible
                                                ? 'pointer-events-auto'
                                                : 'pointer-events-none'
                                        )}
                                        onClick={onOpenUploader}
                                        data-testid="bili-player-uploader"
                                    >
                                        <UserIcon className="size-3.5" />
                                        {t(
                                            'view.mini_bili.player_open_uploader'
                                        )}
                                    </button>
                                ) : null}
                            </div>
                            <button
                                type="button"
                                className={cn(
                                    'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-black/50 px-3 py-1.5 text-xs text-white/90 backdrop-blur-sm transition-colors outline-none hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white/70',
                                    controlsVisible
                                        ? 'pointer-events-auto'
                                        : 'pointer-events-none'
                                )}
                                onClick={exitFullscreen}
                                data-testid="bili-player-exit-fullscreen"
                            >
                                <Minimize2Icon className="size-3.5" />
                                {exitLabel}
                            </button>
                        </div>
                    ) : null}

                    <PlayerControls
                        visible={showControls}
                        playing={playing}
                        currentTime={currentTime}
                        duration={duration}
                        bufferedEnd={bufferedEnd}
                        volume={volume}
                        muted={muted}
                        danmakuSettings={danmakuSettings}
                        danmakuLoading={danmaku.loading}
                        danmakuFailed={danmaku.failed}
                        fullscreenMode={fullscreenMode}
                        downloadQualities={downloadQualities}
                        panelContainer={panelHost}
                        panelMaxHeight={Math.max(
                            MIN_PANEL_HEIGHT,
                            playerHeight - PANEL_CHROME_HEIGHT
                        )}
                        onTogglePlay={handleTogglePlay}
                        onSeek={seekTo}
                        onVolumeChange={handleVolumeChange}
                        onToggleMute={handleToggleMute}
                        onDanmakuSettingsChange={updateDanmakuSettings}
                        onReloadDanmaku={danmaku.reload}
                        onToggleWebFullscreen={toggleWebFullscreen}
                        onToggleWindowFullscreen={toggleWindowFullscreen}
                        onDownload={onDownload}
                        openPanel={openPanel}
                        onOpenPanelChange={setOpenPanel}
                        onHoverChange={setControlsHovered}
                    />
                </div>,
                portalContainer
            )}
        </>
    );
}
