/**
 * 「媒体处理」相关命令的类型化封装。
 *
 * 页面与 hook 只认这里导出的函数，不直接碰 `commands`：
 * B 站 DASH 的返回是原始 JSON，在这里收窄成界面能直接用的形状，
 * 换后端签名时也只改这一处。
 */

import {
    commands,
    type BiliSessionSummary,
    type MediaJob,
    type MediaJobInput,
    type MediaSong,
    type MediaToolProgress,
    type MediaToolStatus
} from '@/platform/tauri/bindings';
import { isRecord } from '@/shared/utils/record';

export type {
    BiliSessionSummary,
    MediaJob,
    MediaJobInput,
    MediaSong,
    MediaToolProgress,
    MediaToolStatus
};

// ───────────────────────── 媒体处理组件 ─────────────────────────

/** 组件状态（是否已装、版本、路径）；安装进度在 `progress` 里。 */
export function getToolStatus(): Promise<MediaToolStatus> {
    return commands.mediaToolStatus();
}

/** 幂等：已在下载时不会重复拉；完成后返回最新状态。 */
export function installTool(): Promise<MediaToolStatus> {
    return commands.mediaToolInstall();
}

/** 传 null 恢复程序目录下的那份。 */
export function setToolPath(path: string | null): Promise<MediaToolStatus> {
    return commands.mediaToolPathSet(path);
}

// ───────────────────────── 处理任务 ─────────────────────────

export function startJob(input: MediaJobInput): Promise<MediaJob> {
    return commands.mediaJobStart(input);
}

export function listJobs(): Promise<MediaJob[]> {
    return commands.mediaJobList();
}

export function cancelJob(id: string): Promise<MediaJob> {
    return commands.mediaJobCancel(id);
}

/** 只删记录，不动磁盘上的文件。 */
export function removeJob(id: string): Promise<null> {
    return commands.mediaJobRemove(id);
}

// ───────────────────────── B 站 DASH 分流 ─────────────────────────

/** 1080P 高码率档；实际给哪条轨道由 `pickDashStreams` 决定。 */
export const BILI_DASH_QUALITY = 80;

/** B 站 DASH 的一条视频轨；接口同时给 `baseUrl` 与 `base_url`，两个都留着。 */
export type BiliDashVideoTrack = {
    id: number | null;
    baseUrl: string | null;
    base_url: string | null;
    bandwidth: number | null;
    width: number | null;
    height: number | null;
    /** 7 = H.264，12 = HEVC。 */
    codecid: number | null;
};

export type BiliDashAudioTrack = {
    id: number | null;
    baseUrl: string | null;
    base_url: string | null;
    bandwidth: number | null;
};

export type BiliDash = {
    video: BiliDashVideoTrack[];
    audio: BiliDashAudioTrack[];
};

function text(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
}

function num(value: unknown): number | null {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function list(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function toVideoTrack(value: unknown): BiliDashVideoTrack | null {
    if (!isRecord(value)) {
        return null;
    }
    return {
        id: num(value.id),
        baseUrl: text(value.baseUrl),
        base_url: text(value.base_url),
        bandwidth: num(value.bandwidth),
        width: num(value.width),
        height: num(value.height),
        codecid: num(value.codecid)
    };
}

function toAudioTrack(value: unknown): BiliDashAudioTrack | null {
    if (!isRecord(value)) {
        return null;
    }
    return {
        id: num(value.id),
        baseUrl: text(value.baseUrl),
        base_url: text(value.base_url),
        bandwidth: num(value.bandwidth)
    };
}

/** 本地保存的 B 站登录态（不发网络请求）。 */
export function getBiliSession(): Promise<BiliSessionSummary> {
    return commands.biliSessionGet();
}

/** 1080P 的音视频分流；未登录时命令会以 `bili:not_logged_in` 拒绝。 */
export async function getBiliDash(
    bvid: string,
    cid: number
): Promise<BiliDash> {
    const raw = await commands.biliPlayUrls(bvid, cid, true, BILI_DASH_QUALITY);
    const dash = isRecord(raw) && isRecord(raw.dash) ? raw.dash : null;
    return {
        video: list(dash?.video)
            .map(toVideoTrack)
            .filter((track): track is BiliDashVideoTrack => track !== null),
        audio: list(dash?.audio)
            .map(toAudioTrack)
            .filter((track): track is BiliDashAudioTrack => track !== null)
    };
}
