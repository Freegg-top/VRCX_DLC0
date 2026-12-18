// 播放器底部的控制条：进度条、播放 / 暂停、时间、音量、弹幕开关与设置、下载菜单、
// 网页全屏、全屏。布局照 B 站网页播放器，配色跟着应用的深色界面走（黑底白字）。

import {
    DownloadIcon,
    Maximize2Icon,
    MessageSquareOffIcon,
    MessageSquareTextIcon,
    Minimize2Icon,
    PauseIcon,
    PlayIcon,
    RectangleHorizontalIcon,
    SlidersHorizontalIcon,
    Volume1Icon,
    Volume2Icon,
    VolumeXIcon
} from 'lucide-react';
import {
    useRef,
    useState,
    type ComponentProps,
    type KeyboardEvent as ReactKeyboardEvent,
    type PointerEvent as ReactPointerEvent
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Slider } from '@/ui/shadcn/slider';

import type { DanmakuSettings as DanmakuSettingsValue } from './danmakuEngine';
import { DanmakuSettings } from './DanmakuSettings';
import {
    PlayerPopover,
    PlayerPopoverContent,
    PlayerPopoverTrigger
} from './PlayerPopover';
import type { BiliPlayerQuality, VideoFullscreenMode } from './playerTypes';

/** 快进 / 快退的步长（秒），键盘和进度条共用。 */
export const SEEK_STEP_SECONDS = 5;
const SEEK_THROTTLE_MS = 100;

export function formatPlayerTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) {
        return '00:00';
    }
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const rest = String(total % 60).padStart(2, '0');
    return hours > 0 ? `${hours}:${minutes}:${rest}` : `${minutes}:${rest}`;
}

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

function ControlButton({ className, ...props }: ComponentProps<'button'>) {
    return (
        <button
            type="button"
            className={cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-white/90 transition-colors outline-none select-none hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70 disabled:pointer-events-none disabled:opacity-50',
                className
            )}
            {...props}
        />
    );
}

type SeekBarProps = {
    currentTime: number;
    duration: number;
    bufferedEnd: number;
    onSeek: (time: number) => void;
};

function SeekBar({ currentTime, duration, bufferedEnd, onSeek }: SeekBarProps) {
    const { t } = useTranslation();
    const trackRef = useRef<HTMLDivElement>(null);
    const lastSeekRef = useRef(0);
    const [hoverTime, setHoverTime] = useState<number | null>(null);
    // 拖动过程中的位置：进度条立刻跟手，视频本身限流后再跳。
    const [dragTime, setDragTime] = useState<number | null>(null);

    const safeDuration =
        Number.isFinite(duration) && duration > 0 ? duration : 0;
    const shownTime = dragTime ?? currentTime;
    const played = safeDuration > 0 ? clamp01(shownTime / safeDuration) : 0;
    const buffered = safeDuration > 0 ? clamp01(bufferedEnd / safeDuration) : 0;
    const hover =
        hoverTime !== null && safeDuration > 0
            ? clamp01(hoverTime / safeDuration)
            : null;

    const timeAt = (clientX: number): number | null => {
        const track = trackRef.current;
        if (!track || safeDuration <= 0) {
            return null;
        }
        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) {
            return null;
        }
        return clamp01((clientX - rect.left) / rect.width) * safeDuration;
    };

    const seekTo = (time: number, force: boolean) => {
        const now = performance.now();
        if (!force && now - lastSeekRef.current < SEEK_THROTTLE_MS) {
            return;
        }
        lastSeekRef.current = now;
        onSeek(time);
    };

    const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'mouse' && event.button !== 0) {
            return;
        }
        const time = timeAt(event.clientX);
        if (time === null) {
            return;
        }
        event.preventDefault();
        event.currentTarget.focus();
        try {
            // 指针已经抬起 / 事件是脚本合成的时会抛错：捕获不到就照常拖。
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
            // 忽略
        }
        setDragTime(time);
        seekTo(time, true);
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        const time = timeAt(event.clientX);
        setHoverTime(time);
        if (dragTime !== null && time !== null) {
            setDragTime(time);
            seekTo(time, false);
        }
    };

    const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (dragTime === null) {
            return;
        }
        const time = timeAt(event.clientX) ?? dragTime;
        seekTo(time, true);
        setDragTime(null);
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    };

    const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        let target: number;
        switch (event.key) {
            case 'ArrowRight':
            case 'ArrowUp':
                target = shownTime + SEEK_STEP_SECONDS;
                break;
            case 'ArrowLeft':
            case 'ArrowDown':
                target = shownTime - SEEK_STEP_SECONDS;
                break;
            case 'Home':
                target = 0;
                break;
            case 'End':
                target = safeDuration;
                break;
            default:
                return;
        }
        event.preventDefault();
        event.stopPropagation();
        onSeek(Math.min(safeDuration, Math.max(0, target)));
    };

    return (
        <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label={t('view.mini_bili.player_seek')}
            aria-valuemin={0}
            aria-valuemax={Math.round(safeDuration)}
            aria-valuenow={Math.round(shownTime)}
            aria-valuetext={formatPlayerTime(shownTime)}
            className="group/seek relative flex h-4 w-full cursor-pointer touch-none items-center outline-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => setDragTime(null)}
            onPointerLeave={() => {
                if (dragTime === null) {
                    setHoverTime(null);
                }
            }}
            onKeyDown={handleKeyDown}
            data-testid="bili-player-seek"
        >
            <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-[height] group-hover/seek:h-1.5 group-focus-visible/seek:h-1.5">
                <div
                    className="absolute inset-y-0 left-0 bg-white/35"
                    style={{ width: `${buffered * 100}%` }}
                />
                <div
                    className="absolute inset-y-0 left-0 bg-white"
                    style={{ width: `${played * 100}%` }}
                />
            </div>
            <div
                className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow-sm transition-opacity group-hover/seek:opacity-100 group-focus-visible/seek:opacity-100"
                style={{ left: `${played * 100}%` }}
            />
            {hover !== null && hoverTime !== null ? (
                <div
                    className="pointer-events-none absolute -top-5 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-[11px] leading-none text-white tabular-nums"
                    style={{ left: `${hover * 100}%` }}
                >
                    {formatPlayerTime(hoverTime)}
                </div>
            ) : null}
        </div>
    );
}

export type PlayerControlsProps = {
    visible: boolean;
    playing: boolean;
    currentTime: number;
    duration: number;
    bufferedEnd: number;
    /** 直播模式：没有进度条和时长（直播没有进度可拖），其余控件照常。 */
    live?: boolean;
    volume: number;
    muted: boolean;
    danmakuSettings: DanmakuSettingsValue;
    danmakuLoading: boolean;
    danmakuFailed: boolean;
    fullscreenMode: VideoFullscreenMode;
    downloadQualities?: BiliPlayerQuality[];
    /** 当前打开的面板（弹幕设置 / 下载菜单）；由父组件持有，Esc 时父组件直接关。 */
    openPanel: OpenPanel;
    onOpenPanelChange: (panel: OpenPanel) => void;
    /** 弹层渲染到哪个元素里（播放器根节点下的专用容器） */
    panelContainer: HTMLElement;
    /** 弹层的最大高度：小播放器里超出部分自己滚动 */
    panelMaxHeight: number;
    onTogglePlay: () => void;
    onSeek: (time: number) => void;
    onVolumeChange: (volume: number) => void;
    onToggleMute: () => void;
    onDanmakuSettingsChange: (patch: Partial<DanmakuSettingsValue>) => void;
    onReloadDanmaku: () => void;
    onToggleWebFullscreen: () => void;
    onToggleWindowFullscreen: () => void;
    onDownload?: (qualityId: number | null) => void;
    onHoverChange: (hovering: boolean) => void;
};

/** 控制条里可以弹出的面板。 */
export type OpenPanel = 'danmaku' | 'download' | null;

/**
 * 音量滑杆：悬停 / 聚焦时显示，其余时候隐藏且不响应鼠标。
 *
 * 鼠标操作由这里自己处理。宽度始终保持不变，滑块的位置才是对的；另外组件库
 * （Base UI）的滑块在软件里只有键盘能改取值，鼠标按下和拖动都不会生效，所以按下和
 * 拖动时直接按指针在滑杆上的位置换算音量。
 */
function VolumeSlider({
    volume,
    onVolumeChange,
    label
}: {
    volume: number;
    onVolumeChange: (volume: number) => void;
    label: string;
}) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const draggingRef = useRef(false);

    const apply = (clientX: number) => {
        const element = wrapRef.current;
        if (!element) {
            return;
        }
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0) {
            return;
        }
        const ratio = Math.min(
            1,
            Math.max(0, (clientX - rect.left) / rect.width)
        );
        onVolumeChange(Math.round(ratio * 100));
    };

    const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) {
            return;
        }
        draggingRef.current = true;
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
            // 指针已经被别的元素接住（例如滑块本身）：事件仍会冒泡到这里，不影响。
        }
        apply(event.clientX);
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (draggingRef.current) {
            apply(event.clientX);
        }
    };

    const stop = () => {
        draggingRef.current = false;
    };

    return (
        <div
            ref={wrapRef}
            className="pointer-events-none w-24 opacity-0 transition-opacity duration-150 group-hover/volume:pointer-events-auto group-hover/volume:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={stop}
            onPointerCancel={stop}
        >
            <Slider
                className="w-20 [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:border-white [&_[data-slot=slider-track]]:bg-white/30"
                value={[volume]}
                min={0}
                max={100}
                step={1}
                onValueChange={(next) =>
                    onVolumeChange(Array.isArray(next) ? next[0] : next)
                }
                aria-label={label}
                data-testid="bili-player-volume-slider"
            />
        </div>
    );
}

export function PlayerControls({
    visible,
    playing,
    currentTime,
    duration,
    bufferedEnd,
    live = false,
    volume,
    muted,
    danmakuSettings,
    danmakuLoading,
    danmakuFailed,
    fullscreenMode,
    downloadQualities,
    openPanel,
    onOpenPanelChange,
    panelContainer,
    panelMaxHeight,
    onTogglePlay,
    onSeek,
    onVolumeChange,
    onToggleMute,
    onDanmakuSettingsChange,
    onReloadDanmaku,
    onToggleWebFullscreen,
    onToggleWindowFullscreen,
    onDownload,
    onHoverChange
}: PlayerControlsProps) {
    const { t } = useTranslation();

    const handlePanelOpenChange =
        (panel: 'danmaku' | 'download') => (open: boolean) => {
            onOpenPanelChange(open ? panel : null);
        };

    const silent = muted || volume === 0;
    const VolumeIcon = silent
        ? VolumeXIcon
        : volume < 50
          ? Volume1Icon
          : Volume2Icon;
    const playLabel = playing
        ? t('view.mini_bili.player_pause')
        : t('view.mini_bili.player_play');
    const webFullscreenLabel =
        fullscreenMode === 'web'
            ? t('view.mini_bili.player_exit_web_fullscreen')
            : t('view.mini_bili.player_web_fullscreen');
    const windowFullscreenLabel =
        fullscreenMode === 'window'
            ? t('view.mini_bili.player_exit_fullscreen')
            : t('view.mini_bili.player_fullscreen');
    const danmakuLabel = t('view.mini_bili.player_danmaku');

    return (
        <div
            className={cn(
                'absolute inset-x-0 bottom-0 z-20 flex flex-col gap-0.5 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-3 pt-6 pb-2 transition-opacity duration-200',
                visible ? 'opacity-100' : 'pointer-events-none opacity-0'
            )}
            inert={!visible}
            onPointerEnter={() => onHoverChange(true)}
            onPointerLeave={() => onHoverChange(false)}
            onContextMenu={(event) => event.preventDefault()}
            data-testid="bili-player-controls"
        >
            {live ? null : (
                <SeekBar
                    currentTime={currentTime}
                    duration={duration}
                    bufferedEnd={bufferedEnd}
                    onSeek={onSeek}
                />
            )}

            <div className="flex items-center gap-1">
                <ControlButton
                    aria-label={playLabel}
                    title={playLabel}
                    onClick={onTogglePlay}
                    data-testid="bili-player-play"
                >
                    {playing ? (
                        <PauseIcon className="size-4" />
                    ) : (
                        <PlayIcon className="size-4" />
                    )}
                </ControlButton>

                {/* 窄播放器里逐级收起：先收总时长，再收整个时间，最后收文字标签。 */}
                {live ? null : (
                    <span
                        className="hidden shrink-0 px-1 text-xs text-white/90 tabular-nums @sm:inline"
                        data-testid="bili-player-time"
                    >
                        {formatPlayerTime(currentTime)}
                        <span className="hidden @md:inline">
                            <span className="text-white/50"> / </span>
                            {formatPlayerTime(duration)}
                        </span>
                    </span>
                )}

                <div
                    className="group/volume flex items-center"
                    data-testid="bili-player-volume"
                >
                    <ControlButton
                        aria-label={
                            silent
                                ? t('view.mini_bili.player_unmute')
                                : t('view.mini_bili.player_mute')
                        }
                        aria-pressed={muted}
                        title={
                            silent
                                ? t('view.mini_bili.player_unmute')
                                : t('view.mini_bili.player_mute')
                        }
                        onClick={onToggleMute}
                        data-testid="bili-player-mute"
                    >
                        <VolumeIcon className="size-4" />
                    </ControlButton>
                    <VolumeSlider
                        volume={volume}
                        onVolumeChange={onVolumeChange}
                        label={t('view.mini_bili.player_volume')}
                    />
                </div>

                <div className="flex-1" />

                <ControlButton
                    aria-label={danmakuLabel}
                    aria-pressed={danmakuSettings.enabled}
                    title={danmakuLabel}
                    onClick={() =>
                        onDanmakuSettingsChange({
                            enabled: !danmakuSettings.enabled
                        })
                    }
                    data-testid="bili-player-danmaku-toggle"
                >
                    {danmakuSettings.enabled ? (
                        <MessageSquareTextIcon className="size-4" />
                    ) : (
                        <MessageSquareOffIcon className="size-4 opacity-60" />
                    )}
                    <span className="hidden @xl:inline">{danmakuLabel}</span>
                </ControlButton>

                <PlayerPopover
                    open={openPanel === 'danmaku'}
                    onOpenChange={handlePanelOpenChange('danmaku')}
                >
                    <PlayerPopoverTrigger
                        render={
                            <ControlButton
                                aria-label={t(
                                    'view.mini_bili.player_danmaku_settings'
                                )}
                                title={t(
                                    'view.mini_bili.player_danmaku_settings'
                                )}
                                data-testid="bili-player-danmaku-settings"
                            />
                        }
                    >
                        <SlidersHorizontalIcon className="size-4" />
                    </PlayerPopoverTrigger>
                    <PlayerPopoverContent
                        container={panelContainer}
                        className="w-80 overflow-y-auto p-0"
                        style={{ maxHeight: panelMaxHeight }}
                        data-testid="bili-player-danmaku-panel"
                    >
                        <DanmakuSettings
                            settings={danmakuSettings}
                            onChange={onDanmakuSettingsChange}
                            loading={danmakuLoading}
                            failed={danmakuFailed}
                            onReload={onReloadDanmaku}
                        />
                    </PlayerPopoverContent>
                </PlayerPopover>

                {downloadQualities && downloadQualities.length > 0 ? (
                    <PlayerPopover
                        open={openPanel === 'download'}
                        onOpenChange={handlePanelOpenChange('download')}
                    >
                        <PlayerPopoverTrigger
                            render={
                                <ControlButton
                                    aria-label={t(
                                        'view.mini_bili.player_download'
                                    )}
                                    title={t('view.mini_bili.player_download')}
                                    data-testid="bili-player-download"
                                />
                            }
                        >
                            <DownloadIcon className="size-4" />
                            <span className="hidden @xl:inline">
                                {t('view.mini_bili.player_download')}
                            </span>
                        </PlayerPopoverTrigger>
                        <PlayerPopoverContent
                            container={panelContainer}
                            className="w-56 p-1.5"
                            data-testid="bili-player-download-panel"
                        >
                            <p className="text-muted-foreground px-2 py-1 text-xs">
                                {t('view.mini_bili.player_download_quality')}
                            </p>
                            <ul className="flex flex-col">
                                {downloadQualities.map((quality) => {
                                    const disabled = quality.disabled === true;
                                    return (
                                        <li key={quality.id}>
                                            <button
                                                type="button"
                                                disabled={disabled}
                                                title={
                                                    disabled && quality.reason
                                                        ? quality.reason
                                                        : undefined
                                                }
                                                className="hover:bg-accent focus-visible:ring-ring flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm transition-colors outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-55"
                                                onClick={() => {
                                                    if (disabled) {
                                                        return;
                                                    }
                                                    onDownload?.(quality.id);
                                                    onOpenPanelChange(null);
                                                }}
                                                data-testid={`bili-player-download-${quality.id}`}
                                            >
                                                <span className="truncate">
                                                    {quality.label}
                                                </span>
                                                {disabled && quality.reason ? (
                                                    <span className="text-muted-foreground shrink-0 text-xs">
                                                        {quality.reason}
                                                    </span>
                                                ) : null}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </PlayerPopoverContent>
                    </PlayerPopover>
                ) : null}

                <ControlButton
                    aria-label={webFullscreenLabel}
                    aria-pressed={fullscreenMode !== 'normal'}
                    title={webFullscreenLabel}
                    onClick={onToggleWebFullscreen}
                    data-testid="bili-player-web-fullscreen"
                >
                    <RectangleHorizontalIcon className="size-4" />
                    <span className="hidden @xl:inline">
                        {t('view.mini_bili.player_web_fullscreen')}
                    </span>
                </ControlButton>

                <ControlButton
                    aria-label={windowFullscreenLabel}
                    aria-pressed={fullscreenMode === 'window'}
                    title={windowFullscreenLabel}
                    onClick={onToggleWindowFullscreen}
                    data-testid="bili-player-fullscreen"
                >
                    {fullscreenMode === 'window' ? (
                        <Minimize2Icon className="size-4" />
                    ) : (
                        <Maximize2Icon className="size-4" />
                    )}
                    <span className="hidden @xl:inline">
                        {windowFullscreenLabel}
                    </span>
                </ControlButton>
            </div>
        </div>
    );
}
