import type { AppUpdateSource } from '@/platform/tauri/bindings';
import type { ReleaseChannel } from '@/shared/utils/releaseVersion';

export type UpdateDownloadProgress = {
    downloadedBytes: number;
    totalBytes: number;
    percent: number;
};

export type GitHubRelease = {
    tag_name?: string;
    html_url?: string;
    name?: string;
    prerelease?: boolean;
    published_at?: string;
    body?: string;
};

export type NormalizedRelease = {
    manifestUrl?: string;
    target?: string;
    canonicalVersion: string;
    channel: ReleaseChannel;
    displayVersion: string;
    htmlUrl: string;
    tagName: string;
    displayName: string;
    publishedAt: string;
    body: string;
    updaterType: 'tauri' | 'manual';
    /** 生效清单所属的下载源（后端快照给出）。 */
    source?: AppUpdateSource;
    /** 另一条渠道的清单地址；没有时为空串。 */
    alternateManifestUrl?: string;
    /** 当前安装包字节数（后端快照给出）；拿不到时为 `null`。 */
    installerSizeBytes?: number | null;
};
