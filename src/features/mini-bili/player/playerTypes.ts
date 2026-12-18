// 播放器各文件共用的类型。

import type { VideoFullscreenMode } from './useVideoFullscreen';

export type BiliPlayerQuality = {
    id: number;
    label: string;
    disabled?: boolean;
    reason?: string | null;
};

/** BiliPlayer 的对外契约（页面按这个形状传参）。 */
export type BiliPlayerProps = {
    /** 要播放的 mp4 直链（匿名清晰度） */
    src: string;
    poster?: string | null;
    /** 弹幕 id；给了才会去拉弹幕 */
    cid?: number | null;
    /** 视频 BV 号；给了才能参与「一起看」（同步时要按它判断是不是同一个视频） */
    bvid?: string | null;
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
};

export type { VideoFullscreenMode };
