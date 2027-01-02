// 播放器各文件共用的类型。

import type { Ref } from 'react';

import type { VideoFullscreenMode } from './useVideoFullscreen';

export type BiliPlayerQuality = {
    id: number;
    label: string;
    disabled?: boolean;
    reason?: string | null;
};

/**
 * 播放状态里的 `status`：
 * - `idle`：没有视频（没给地址，或视频元素还没挂上）；
 * - `loading`：正在取地址或缓冲；
 * - `ready`：可以播放；
 * - `blocked`：自动播放被浏览器拦住，要用户点一下中间的大播放键；
 * - `error`：加载失败。
 */
export type BiliPlayerPlaybackStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'blocked'
    | 'error';

/** 播放器对外报告的播放状态（放映厅的同步引擎按它判断本机播到哪了）。 */
export type BiliPlayerPlaybackState = {
    /** 清单里的记录 id（由页面通过 `itemUid` 传进来）；没给时为 null。 */
    uid: string | null;
    bvid: string;
    cid: number | null;
    positionMs: number;
    durationMs: number;
    playing: boolean;
    status: BiliPlayerPlaybackStatus;
};

/** 要求播放器做到的进度与播放 / 暂停。 */
export type BiliPlayerApplyState = {
    positionMs: number;
    playing: boolean;
};

/**
 * 播放器的命令式句柄（`ref`）。
 *
 * 放映厅页面拿着它把播放器接给同步引擎：读本机状态、把远端状态写回播放器。
 */
export type BiliPlayerHandle = {
    getPlaybackState(): BiliPlayerPlaybackState;
    applyPlaybackState(state: BiliPlayerApplyState): void;
};

/** BiliPlayer 的对外契约（页面按这个形状传参）。 */
export type BiliPlayerProps = {
    ref?: Ref<BiliPlayerHandle>;
    /** 要播放的 mp4 直链（匿名清晰度） */
    src: string;
    poster?: string | null;
    /** 弹幕 id；给了才会去拉弹幕 */
    cid?: number | null;
    /** 视频 BV 号；状态里原样带上 */
    bvid?: string | null;
    /** 清单里的记录 id（放映厅用它判断是不是同一条）；原样放进播放状态的 `uid`。 */
    itemUid?: string | null;
    title: string;
    /** 可下载的清晰度；不给就不显示下载菜单 */
    downloadQualities?: BiliPlayerQuality[];
    onDownload?: (qualityId: number | null) => void;
    onOpenUploader?: () => void;
    /**
     * 吸顶小栏里的紧凑模式：收起控制条与中间的大播放键，只留画面
     * （点画面照常播放 / 暂停，双击照常进网页全屏）。
     */
    compact?: boolean;
    /**
     * 本机播放状态变化时回调：播放、暂停、拖动进度、加载完成都会通知；
     * 播放中的进度变化按 1 秒节流，并保证最后一次变化一定补发。
     */
    onPlaybackStateChange?: (state: BiliPlayerPlaybackState) => void;
    /** 递增一次就主动开始播放一次（用于「已恢复」提示上的手动播放按钮）。 */
    playRequestNonce?: number;
};

export type { VideoFullscreenMode };
