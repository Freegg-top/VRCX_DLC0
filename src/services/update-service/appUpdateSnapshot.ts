import type {
    AppUpdateReleaseSnapshot,
    AppUpdateStatusSnapshot
} from '@/platform/tauri/bindings';

import type { NormalizedRelease } from './types';

export type { AppUpdateReleaseSnapshot, AppUpdateStatusSnapshot };

/**
 * 发行快照里的 `installerSizeBytes` 用带类型的局部读取。
 *
 * bindings 里已经有这个字段，但这里仍然做一次防御性读取：设置页会拿运行时
 * 快照（可能来自旧版本 / 测试替身）来问大小，字段缺失时返回 `null`，
 * 界面就不显示预计时间，而不是崩。
 */
type ReleaseWithInstallerSize = { installerSizeBytes?: number | null };

export function readInstallerSizeBytes(release: unknown): number | null {
    if (!release || typeof release !== 'object') {
        return null;
    }
    const value = (release as ReleaseWithInstallerSize).installerSizeBytes;
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null;
}

export function toNormalizedReleaseFromSnapshot(
    release: AppUpdateReleaseSnapshot | null
): NormalizedRelease | null {
    if (!release) {
        return null;
    }

    return {
        manifestUrl: release.manifestUrl || undefined,
        target: release.target || undefined,
        canonicalVersion: release.canonicalVersion,
        channel: release.channel,
        displayVersion: release.displayVersion,
        htmlUrl: release.htmlUrl,
        tagName: release.tagName,
        displayName: release.displayName,
        publishedAt: release.publishedAt,
        body: release.body,
        updaterType: release.updaterType === 'tauri' ? 'tauri' : 'manual',
        source: release.source,
        alternateManifestUrl: release.alternateManifestUrl || '',
        installerSizeBytes: readInstallerSizeBytes(release)
    };
}
