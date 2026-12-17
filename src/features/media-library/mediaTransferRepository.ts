/**
 * 「下载管理」相关命令的类型化封装。
 *
 * 页面与 hook 只认这里导出的函数，不直接碰 `commands`：
 * 入参收窄成界面真正需要的形状（生成的绑定里字段全是可选的），
 * 换后端签名时也只改这一处。
 */

import {
    commands,
    type MediaDownloadDirState,
    type MediaDownloadJob,
    type MediaParseHistoryRow,
    type MediaServerStatus
} from '@/platform/tauri/bindings';

export type StartDownloadInput = {
    url: string;
    fileName?: string | null;
    referer?: string | null;
    headers?: Record<string, string> | null;
};

export type ParseHistoryUpsert = {
    kind: 'video' | 'live';
    platform: 'bili' | 'douyin' | 'douyu' | 'huya';
    /** 解析结果的稳定键：bvid / 房间号 / 抖音视频 id。 */
    itemKey: string;
    /** 用户提交的原始输入。 */
    input: string;
    title?: string;
    owner?: string;
    coverUrl?: string;
    /** JSON 字符串，目前放播放地址与分P。 */
    extra?: string;
};

// ───────────────────────── 下载任务 ─────────────────────────

export function startDownload(
    input: StartDownloadInput
): Promise<MediaDownloadJob> {
    return commands.mediaDownloadStart(input);
}

export function listDownloads(): Promise<MediaDownloadJob[]> {
    return commands.mediaDownloadList();
}

export function pauseDownload(id: string): Promise<MediaDownloadJob> {
    return commands.mediaDownloadPause(id);
}

export function resumeDownload(id: string): Promise<MediaDownloadJob> {
    return commands.mediaDownloadResume(id);
}

export function cancelDownload(id: string): Promise<MediaDownloadJob> {
    return commands.mediaDownloadCancel(id);
}

/** `deleteFile` 为 true 时连同磁盘上的文件一起删掉。 */
export function removeDownload(id: string, deleteFile: boolean): Promise<null> {
    return commands.mediaDownloadRemove(id, deleteFile);
}

/** 在资源管理器里定位文件。 */
export function revealDownload(id: string): Promise<null> {
    return commands.mediaDownloadReveal(id);
}

// ───────────────────────── 保存位置 ─────────────────────────

export function getDownloadDir(): Promise<MediaDownloadDirState> {
    return commands.mediaDownloadDirGet();
}

/** 传 null 恢复默认目录。 */
export function setDownloadDir(
    dir: string | null
): Promise<MediaDownloadDirState> {
    return commands.mediaDownloadDirSet(dir);
}

/** 弹出系统的「选择文件夹」对话框；用户取消时返回 null。 */
export function pickFolder(title?: string): Promise<string | null> {
    return commands.mediaPickFolder(title ?? null);
}

// ───────────────────────── 本机链接服务 ─────────────────────────

export function getServerStatus(): Promise<MediaServerStatus> {
    return commands.mediaServerStatus();
}

export function setServerLan(enabled: boolean): Promise<MediaServerStatus> {
    return commands.mediaServerLanSet(enabled);
}

/** 下载目录里的文件名 → 可直接播放的本机链接。 */
export function getServerUrlFor(relativePath: string): Promise<string> {
    return commands.mediaServerUrlFor(relativePath);
}

// ───────────────────────── 解析历史 ─────────────────────────

export function listHistory(limit?: number): Promise<MediaParseHistoryRow[]> {
    return commands.mediaHistoryList(limit ?? null);
}

export function upsertHistory(
    row: ParseHistoryUpsert
): Promise<MediaParseHistoryRow> {
    return commands.mediaHistoryUpsert(row);
}

export function removeHistory(id: number): Promise<number> {
    return commands.mediaHistoryRemove(id);
}

export function clearHistory(): Promise<number> {
    return commands.mediaHistoryClear();
}
