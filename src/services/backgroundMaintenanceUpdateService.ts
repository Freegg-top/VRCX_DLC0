import i18n from '@/services/i18nService';
import { resetUpdateDownloadState } from '@/services/updateInstallService';
import {
    DEFAULT_UPDATE_SOURCE,
    formatReleaseDisplayVersion,
    toNormalizedReleaseFromSnapshot,
    type AppUpdateStatusSnapshot,
    type NormalizedRelease
} from '@/services/updateService';
import { useRuntimeStore } from '@/state/runtimeStore';

type UpdaterReleaseSnapshotSource = NormalizedRelease | null;

function toUpdaterReleaseSnapshot(release: UpdaterReleaseSnapshotSource) {
    if (!release) {
        return null;
    }
    return {
        title: release.displayName || release.tagName || '',
        currentVersion:
            formatReleaseDisplayVersion(VERSION || '') || String(VERSION || ''),
        latestVersion:
            release.displayVersion ||
            formatReleaseDisplayVersion(release.canonicalVersion) ||
            String(release.tagName || ''),
        publishedAt: release.publishedAt || '',
        manifestUrl: release.manifestUrl || '',
        target: release.target || '',
        canonicalVersion: release.canonicalVersion || '',
        displayVersion: release.displayVersion || '',
        htmlUrl: release.htmlUrl || '',
        tagName: release.tagName || '',
        displayName: release.displayName || '',
        channel: release.channel,
        body: release.body || '',
        updaterType: release.updaterType || 'manual',
        source: release.source ?? DEFAULT_UPDATE_SOURCE,
        alternateManifestUrl: release.alternateManifestUrl || '',
        installerSizeBytes: release.installerSizeBytes ?? null
    };
}

function setUpdaterCheckResult(
    hasAvailableUpdate: boolean,
    detail: string = '',
    release: UpdaterReleaseSnapshotSource = null
) {
    const currentRelease =
        useRuntimeStore.getState().updateLoop.latestUpdaterRelease;
    const nextVersion = release?.canonicalVersion || '';
    const currentVersion = String(currentRelease?.canonicalVersion || '');
    if (!hasAvailableUpdate || nextVersion !== currentVersion) {
        // 新版本（或没有新版本）出现时，丢掉上一个版本的下载状态。
        resetUpdateDownloadState();
    }
    useRuntimeStore.getState().setUpdateLoopState({
        hasAvailableUpdate: Boolean(hasAvailableUpdate),
        lastUpdaterCheckAt: new Date().toISOString(),
        lastUpdaterCheckDetail: detail,
        latestUpdaterRelease: hasAvailableUpdate
            ? toUpdaterReleaseSnapshot(release)
            : null
    });
}

function recordAvailableUpdate(release: NormalizedRelease, version: string) {
    const displayVersion = formatReleaseDisplayVersion(version);
    const channelLabel = i18n.t(
        release.channel === 'beta'
            ? 'dialog.vrcx_updater.channel.beta'
            : 'dialog.vrcx_updater.channel.stable'
    );
    const message = i18n.t(
        'service.background_maintenance_service.dynamic.version_value_is_available_on_the_value_branch',
        { value: displayVersion, value2: channelLabel }
    );
    setUpdaterCheckResult(true, message, release);
}

async function applyAppUpdateCheckSnapshot(
    snapshot: AppUpdateStatusSnapshot
): Promise<void> {
    if (snapshot.error) {
        useRuntimeStore.getState().setUpdateLoopState({
            lastUpdaterCheckAt: new Date().toISOString(),
            lastUpdaterCheckDetail: snapshot.error
        });
        return;
    }

    const release = toNormalizedReleaseFromSnapshot(snapshot.release);
    if (!release || !snapshot.hasAvailableUpdate) {
        setUpdaterCheckResult(false, snapshot.detail);
        return;
    }

    if (!snapshot.shouldNotify) {
        setUpdaterCheckResult(true, snapshot.detail, release);
        return;
    }

    recordAvailableUpdate(release, release.canonicalVersion);
}

export async function handleAppUpdateStatusEvent(
    snapshot: AppUpdateStatusSnapshot
): Promise<void> {
    await applyAppUpdateCheckSnapshot(snapshot);
}
