// 直播播放器：直接播程序侧给的 HLS 地址，配自定义控制条、实时弹幕层、网页全屏 / 全屏。
//
// 和点播播放器（`BiliPlayer`）共用控制条、弹幕设置、全屏与偏好设置，区别只有：
// - 没有进度条 / 时长 / 下载 / 清晰度（直播没有这些）；
// - 进入后先尝试带声音自动播放，被浏览器拦下就改成静音播放，并给出「点击开启声音」；
// - 每次加载完成时把播放位置贴到缓冲末端附近：原生 HLS 默认落后好几秒，弹幕却是实时的；
// - 画面出错时「重试」换备用线路，备用线路用完再让页面重新请求地址；
// - 画面落后太多时给出「回到直播」；主播下播时盖一层提示。
// 只读：弹幕只能看，不能发（界面上没有任何输入框）。
//
// 播放器根节点和点播一样通过 portal 渲染到自己建的容器里：普通状态挂在页面给的占位槽里，
// 网页全屏 / 全屏时整体挪到 document.body，切换全屏不打断播放。

import {
    Minimize2Icon,
    RadioIcon,
    RotateCcwIcon,
    TriangleAlertIcon,
    Volume2Icon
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

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import type { DanmakuSettings as DanmakuSettingsValue } from './danmakuEngine';
import type { LiveClock, LiveDanmakuItem } from './liveDanmaku';
import { LiveDanmakuOverlay } from './LiveDanmakuOverlay';
import { PlayerControls, type OpenPanel } from './PlayerControls';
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
import type { LiveDanmakuStatus } from './useLiveDanmaku';
import { useVideoFullscreen } from './useVideoFullscreen';

const CONTROLS_HIDE_DELAY_MS = 2500;
const VOLUME_STEP = 5;
const ACTIVITY_THROTTLE_MS = 200;
const MIN_PANEL_HEIGHT = 160;
const PANEL_CHROME_HEIGHT = 72;
/** 画面比缓冲末端落后这么多秒就算「落后太多」。 */
const LIVE_BEHIND_SECONDS = 6;
/** 刚加载完时落后这么多秒以上，就贴到直播边缘去（浏览器原生 HLS 默认从倒数第三段开始播）。 */
const LIVE_SNAP_BEHIND_SECONDS = 4;
/** 贴到边缘时留这么一段缓冲，免得贴着最前沿卡顿。 */
const LIVE_SNAP_MARGIN_SECONDS = 3;
/** 弹幕按画面落后量推迟显示，最多推迟这么多秒。 */
const LIVE_PICTURE_LAG_MAX_SECONDS = 15;

type PlaybackStatus = 'loading' | 'ready' | 'error';

/** 直播没有进度条：控制条要的拖动回调用不上。 */
const NOOP_SEEK = () => undefined;

/** 缓冲的末端：直播里它就是「最新」。 */
function liveEdge(video: HTMLVideoElement): number {
    const ranges = video.buffered;
    return ranges.length > 0
        ? ranges.end(ranges.length - 1)
        : video.currentTime;
}

/** 浏览器拒绝带声音自动播放（`play()` 抛 NotAllowedError）。 */
function isNotAllowedError(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        (error as { name?: unknown }).name === 'NotAllowedError'
    );
}

export type LivePlayerProps = {
    /** 直播流地址：`urls[0]` 是主线路，其余是备用线路。 */
    urls: readonly string[];
    title: string;
    /** 实时弹幕（已带直播时钟的 `time` 与稳定 id）。 */
    danmakuItems: readonly LiveDanmakuItem[];
    /** 直播时钟：与弹幕条目的 `time` 是同一套。 */
    clock: LiveClock;
    danmakuStatus: LiveDanmakuStatus;
    onRetryDanmaku: () => void;
    /** 是否在播：下播时画面上盖一层提示。 */
    live: boolean;
    /** 下播提示文字（事件自带的）；没有就用默认文案。 */
    offlineMessage?: string | null;
    /** 备用线路都用完了：让页面重新请求播放地址。 */
    onRequestPlayUrl: () => void;
};

export function LivePlayer({
    urls,
    title,
    danmakuItems,
    clock,
    danmakuStatus,
    onRetryDanmaku,
    live,
    offlineMessage = null,
    onRequestPlayUrl
}: LivePlayerProps): JSX.Element {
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
    const [volume, setVolume] = useState(readPlayerVolume);
    const [muted, setMuted] = useState(readPlayerMuted);
    /** 浏览器不让带声音自动播放：本次临时静音，画面上给「点击开启声音」。不写进偏好。 */
    const [autoMuted, setAutoMuted] = useState(false);
    const [behind, setBehind] = useState(false);
    const [danmakuSettings, setDanmakuSettings] = useState(readDanmakuSettings);
    const [controlsVisible, setControlsVisible] = useState(true);
    const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
    const panelOpen = openPanel !== null;
    const [controlsHovered, setControlsHovered] = useState(false);
    const [keyboardFocus, setKeyboardFocus] = useState(false);
    const [activity, setActivity] = useState(0);
    const [playerHeight, setPlayerHeight] = useState(0);
    /** 当前用的线路：0 是主线路，之后依次是备用线路。 */
    const [lineIndex, setLineIndex] = useState(0);

    const {
        mode: fullscreenMode,
        layoutFullscreen,
        toggleWebFullscreen,
        toggleWindowFullscreen,
        exitFullscreen
    } = useVideoFullscreen(rootRef);

    const src = urls[lineIndex] ?? urls[0] ?? '';

    /** 画面比实时慢了多少秒：弹幕按这个量推迟显示，才和画面对得上。 */
    const pictureLagRef = useRef(0);
    useEffect(() => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        const update = () => {
            // 暂停时画面不动、落后量会一直变大：这时沿用上一次的值。
            if (video.paused || video.buffered.length === 0) {
                return;
            }
            const lag = liveEdge(video) - video.currentTime;
            pictureLagRef.current = Number.isFinite(lag)
                ? Math.min(LIVE_PICTURE_LAG_MAX_SECONDS, Math.max(0, lag))
                : 0;
        };
        update();
        video.addEventListener('timeupdate', update);
        video.addEventListener('progress', update);
        video.addEventListener('seeked', update);
        return () => {
            video.removeEventListener('timeupdate', update);
            video.removeEventListener('progress', update);
            video.removeEventListener('seeked', update);
            pictureLagRef.current = 0;
        };
    }, [src]);
    const getPictureLag = useCallback(() => pictureLagRef.current, []);

    // 键盘处理在 window 上监听，需要读到最新的状态与回调。
    const userPausedRef = useRef(false);
    /** 每次重新加载只贴一次直播边缘：加载时置位，元数据就绪后用掉。 */
    const snapPendingRef = useRef(false);
    const hoveredRef = useRef(false);
    const panelOpenRef = useRef(false);
    const fullscreenModeRef = useRef(fullscreenMode);
    const statusRef = useRef(status);
    const volumeRef = useRef(volume);
    const mutedRef = useRef(muted);
    const autoMutedRef = useRef(autoMuted);
    const danmakuSettingsRef = useRef(danmakuSettings);
    const lastVolumeRef = useRef(volume > 0 ? volume : DEFAULT_PLAYER_VOLUME);
    const lastActivityRef = useRef(0);

    // 事件处理在 window 上监听，需要读到最新的状态：渲染后同步到 ref。
    useEffect(() => {
        fullscreenModeRef.current = fullscreenMode;
        statusRef.current = status;
        volumeRef.current = volume;
        mutedRef.current = muted;
        autoMutedRef.current = autoMuted;
        danmakuSettingsRef.current = danmakuSettings;
        panelOpenRef.current = panelOpen;
    });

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
            // 用户主动调过音量：临时静音的退路不再生效。
            setAutoMuted(false);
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
        if (mutedRef.current || autoMutedRef.current || currentVolume === 0) {
            applyVolume(
                currentVolume === 0 ? lastVolumeRef.current : currentVolume,
                false
            );
        } else {
            applyVolume(currentVolume, true);
        }
    }, [applyVolume]);

    /** 「点击开启声音」：取消临时静音，按偏好里的音量出声。 */
    const handleUnmute = useCallback(() => {
        const currentVolume = volumeRef.current;
        applyVolume(
            currentVolume === 0 ? lastVolumeRef.current : currentVolume,
            false
        );
    }, [applyVolume]);

    const handleTogglePlay = useCallback(() => {
        const video = videoRef.current;
        if (!video || statusRef.current === 'error') {
            return;
        }
        if (video.paused) {
            userPausedRef.current = false;
            Promise.resolve(video.play()).catch(() => undefined);
        } else {
            userPausedRef.current = true;
            video.pause();
        }
    }, []);

    /** 「重试」：换下一条线路；备用线路用完就让页面重新请求地址。 */
    const handleRetry = useCallback(() => {
        userPausedRef.current = false;
        setStatus('loading');
        setBuffering(false);
        setBehind(false);
        const next = lineIndex + 1;
        if (next < urls.length) {
            setLineIndex(next);
            return;
        }
        onRequestPlayUrl();
    }, [lineIndex, onRequestPlayUrl, urls.length]);

    /** 「回到直播」：跳到缓冲的末端。 */
    const handleBackToLive = useCallback(() => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        try {
            video.currentTime = liveEdge(video);
        } catch {
            // 还没有可跳的位置：忽略。
        }
        setBehind(false);
    }, []);

    /**
     * 元数据就绪：刚加载完时画面往往落后好几秒（浏览器原生 HLS 默认从倒数第三段开始播），
     * 而弹幕是实时到达的 —— 贴到缓冲末端附近，弹幕和画面才对得上。
     * 每次加载只做这一次；正常播放中不再干预，用户暂停过也不替他挪位置。
     */
    const handleLoadedMetadata = useCallback(() => {
        if (!snapPendingRef.current) {
            return;
        }
        snapPendingRef.current = false;
        const video = videoRef.current;
        if (!video || userPausedRef.current) {
            return;
        }
        const edge = liveEdge(video);
        if (edge - video.currentTime <= LIVE_SNAP_BEHIND_SECONDS) {
            return;
        }
        try {
            video.currentTime = Math.max(0, edge - LIVE_SNAP_MARGIN_SECONDS);
            setBehind(false);
        } catch {
            // 还没有可跳的位置：忽略。
        }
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

    // 铺满窗口时把 Tab 焦点圈在播放器里：外层页面的焦点陷阱不认识挪到 body 的播放器。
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

    // 音量 / 静音落到视频元素上（临时静音也算）。
    useEffect(() => {
        const video = videoRef.current;
        if (!video) {
            return;
        }
        video.volume = volume / 100;
        video.muted = muted || autoMuted;
    }, [volume, muted, autoMuted]);

    // 进入 / 换线路：重新加载，先尝试带声音自动播放。
    useEffect(() => {
        const video = videoRef.current;
        if (!video || !src) {
            return;
        }
        let cancelled = false;
        setStatus('loading');
        setBuffering(false);
        setBehind(false);
        // 这次加载完成后允许贴一次直播边缘（失败重试、换线路、下播恢复后的重新加载都算）。
        snapPendingRef.current = true;
        video.load();
        if (userPausedRef.current) {
            return;
        }
        const attempt = async () => {
            try {
                await video.play();
            } catch (error) {
                if (cancelled || !isNotAllowedError(error)) {
                    return;
                }
                // 浏览器不让带声音自动播放：改成静音播放，画面上给「点击开启声音」。
                video.muted = true;
                setAutoMuted(true);
                try {
                    await video.play();
                } catch {
                    // 静音也播不了：等用户点播放。
                }
            }
        };
        void attempt();
        return () => {
            cancelled = true;
        };
    }, [src]);

    // 播放时每帧看一眼落后多少；只有「落后太多」这个结论变了才更新界面。
    useEffect(() => {
        if (!playing) {
            return;
        }
        let request = 0;
        const tick = () => {
            const video = videoRef.current;
            if (video && !userPausedRef.current) {
                setBehind(
                    liveEdge(video) - video.currentTime > LIVE_BEHIND_SECONDS
                );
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
    // 直播没有进度可拖，所以没有左右方向键。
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
                    // 普通状态下不归播放器管：让外层页面自己处理。
                    return;
                }
                // 先关面板，再退全屏。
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
        handleVolumeChange
    ]);

    const showSpinner = status === 'loading' || buffering;
    const silent = muted || autoMuted;
    const exitLabel =
        fullscreenMode === 'window'
            ? t('view.mini_bili.player_exit_fullscreen')
            : t('view.mini_bili.player_exit_web_fullscreen');
    const badgeLabel = live
        ? t('view.mini_bili.live_badge')
        : t('view.freegg_video.not_live');
    const danmakuHint =
        danmakuStatus === 'connecting'
            ? t('view.mini_bili.live_danmaku_connecting')
            : danmakuStatus === 'reconnecting'
              ? t('view.mini_bili.live_danmaku_reconnecting')
              : danmakuStatus === 'failed'
                ? t('view.mini_bili.live_danmaku_failed')
                : null;
    // 铺满窗口时顶部有标题栏：角标与提示往下让一让。
    const cornerTop = layoutFullscreen ? 'top-14' : 'top-3';

    return (
        <>
            <div
                ref={slotRef}
                className="relative aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-black"
                data-testid="bili-live-player-slot"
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
                    data-testid="mini-bili-live-player"
                    data-fullscreen-mode={fullscreenMode}
                >
                    {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- 直播流没有字幕轨可给 */}
                    <video
                        ref={videoRef}
                        className="absolute inset-0 size-full object-contain"
                        src={src || undefined}
                        controls={false}
                        controlsList="nodownload"
                        disablePictureInPicture
                        playsInline
                        preload="auto"
                        onClick={handleTogglePlay}
                        onDoubleClick={toggleWebFullscreen}
                        onContextMenu={(event) => event.preventDefault()}
                        onCanPlay={() => {
                            setStatus('ready');
                            setBuffering(false);
                        }}
                        onLoadedMetadata={handleLoadedMetadata}
                        onPlay={() => {
                            setPlaying(true);
                            setBuffering(false);
                            userPausedRef.current = false;
                        }}
                        onPlaying={() => setBuffering(false)}
                        onPause={() => setPlaying(false)}
                        onWaiting={() => setBuffering(true)}
                        onError={() => {
                            setStatus('error');
                            setPlaying(false);
                            setBuffering(false);
                            setBehind(false);
                        }}
                        data-testid="mini-bili-live-player-video"
                    />

                    <LiveDanmakuOverlay
                        videoRef={videoRef}
                        src={src}
                        items={danmakuItems}
                        settings={danmakuSettings}
                        clock={clock}
                        delay={getPictureLag}
                    />

                    {showSpinner ? (
                        <div
                            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
                            data-testid="mini-bili-live-player-loading"
                        >
                            <Spinner className="size-8 text-white/80" />
                            <span className="sr-only">
                                {t('view.mini_bili.live_loading')}
                            </span>
                        </div>
                    ) : null}

                    {/* 左上角：直播中 / 未开播 */}
                    <div
                        className={cn(
                            'pointer-events-none absolute left-3 z-20 flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm',
                            cornerTop
                        )}
                        data-testid="mini-bili-live-player-badge"
                        data-live={live}
                    >
                        <span
                            className={cn(
                                'size-1.5 rounded-full',
                                live ? 'bg-red-500' : 'bg-white/50'
                            )}
                        />
                        {badgeLabel}
                    </div>

                    {/* 右上角：弹幕通道的状态；连上之后不显示任何提示 */}
                    {danmakuHint ? (
                        <div
                            className={cn(
                                'absolute right-3 z-20 flex items-center gap-2 rounded-full bg-black/55 px-2.5 py-1 text-xs text-white/90 backdrop-blur-sm',
                                cornerTop
                            )}
                            data-testid="mini-bili-live-player-danmaku-status"
                            data-status={danmakuStatus}
                        >
                            <span>{danmakuHint}</span>
                            {danmakuStatus === 'failed' ? (
                                <button
                                    type="button"
                                    className="rounded-xs underline underline-offset-2 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
                                    onClick={onRetryDanmaku}
                                    data-testid="mini-bili-live-player-danmaku-retry"
                                >
                                    {t('view.freegg_music.retry')}
                                </button>
                            ) : null}
                        </div>
                    ) : null}

                    {autoMuted && status !== 'error' ? (
                        <button
                            type="button"
                            className="absolute top-1/2 left-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-sm font-medium text-white backdrop-blur-sm transition-colors outline-none hover:bg-black/85 focus-visible:ring-2 focus-visible:ring-white/70"
                            onClick={handleUnmute}
                            data-testid="mini-bili-live-player-unmute"
                        >
                            <Volume2Icon className="size-4" />
                            {t('view.mini_bili.live_unmute')}
                        </button>
                    ) : null}

                    {behind && playing && status === 'ready' && live ? (
                        <button
                            type="button"
                            className={cn(
                                'absolute right-3 z-20 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs text-white/90 backdrop-blur-sm transition-colors outline-none hover:bg-black/80 focus-visible:ring-2 focus-visible:ring-white/70',
                                controlsVisible ? 'bottom-16' : 'bottom-3'
                            )}
                            onClick={handleBackToLive}
                            data-testid="mini-bili-live-player-back-to-live"
                        >
                            <RadioIcon className="size-3.5" />
                            {t('view.mini_bili.live_back_to_live')}
                        </button>
                    ) : null}

                    {status === 'error' && live ? (
                        <div
                            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/80 px-4 text-center"
                            role="alert"
                            data-testid="mini-bili-live-player-error"
                        >
                            <TriangleAlertIcon className="size-8 text-white/70" />
                            <p className="text-sm">
                                {t('view.mini_bili.live_load_failed')}
                            </p>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={handleRetry}
                                data-testid="mini-bili-live-player-retry"
                            >
                                <RotateCcwIcon data-icon="inline-start" />
                                {t('view.freegg_music.retry')}
                            </Button>
                        </div>
                    ) : null}

                    {/* 下播：盖一层半透明提示；弹幕通道保持连接，恢复后页面会重新加载直播流 */}
                    {live ? null : (
                        <div
                            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/60 px-4 text-center"
                            data-testid="mini-bili-live-player-offline"
                        >
                            <p className="text-sm text-white/90">
                                {offlineMessage ||
                                    t('view.mini_bili.live_offline')}
                            </p>
                        </div>
                    )}

                    {layoutFullscreen ? (
                        <div
                            className={cn(
                                'pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 bg-gradient-to-b from-black/70 to-transparent px-4 pt-3 pb-8 transition-opacity duration-200',
                                controlsVisible ? 'opacity-100' : 'opacity-0'
                            )}
                            data-testid="mini-bili-live-player-header"
                        >
                            <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-white">
                                    {title}
                                </p>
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
                                data-testid="mini-bili-live-player-exit-fullscreen"
                            >
                                <Minimize2Icon className="size-3.5" />
                                {exitLabel}
                            </button>
                        </div>
                    ) : null}

                    <PlayerControls
                        live
                        visible={controlsVisible}
                        playing={playing}
                        currentTime={0}
                        duration={0}
                        bufferedEnd={0}
                        volume={volume}
                        muted={silent}
                        danmakuSettings={danmakuSettings}
                        danmakuLoading={danmakuStatus === 'connecting'}
                        danmakuFailed={danmakuStatus === 'failed'}
                        fullscreenMode={fullscreenMode}
                        panelContainer={panelHost}
                        panelMaxHeight={Math.max(
                            MIN_PANEL_HEIGHT,
                            playerHeight - PANEL_CHROME_HEIGHT
                        )}
                        onTogglePlay={handleTogglePlay}
                        onSeek={NOOP_SEEK}
                        onVolumeChange={handleVolumeChange}
                        onToggleMute={handleToggleMute}
                        onDanmakuSettingsChange={updateDanmakuSettings}
                        onReloadDanmaku={onRetryDanmaku}
                        onToggleWebFullscreen={toggleWebFullscreen}
                        onToggleWindowFullscreen={toggleWindowFullscreen}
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
