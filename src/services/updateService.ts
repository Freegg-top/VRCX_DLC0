export type {
    NormalizedRelease,
    UpdateDownloadProgress
} from './update-service/types';

export type {
    AppUpdateReleaseSnapshot,
    AppUpdateStatusSnapshot
} from './update-service/appUpdateSnapshot';
export { toNormalizedReleaseFromSnapshot } from './update-service/appUpdateSnapshot';

export {
    fetchBranchReleasePage,
    getPreviewStableReleaseUpdateMode
} from './update-service/github';
export type {
    AppUpdateDownloadProgressPayload,
    AppUpdateDownloadStatusSnapshot,
    AppUpdateInstalledPayload,
    UpdaterMetadata
} from './update-service/downloadInstall';
export {
    confirmInstall,
    getDownloadStatus,
    startDownload
} from './update-service/downloadInstall';
export {
    DEFAULT_UPDATE_SOURCE,
    UPDATE_SOURCE_CONFIG_KEY,
    loadUpdateSource,
    normalizeUpdateSource,
    saveUpdateSource,
    useUpdateSource,
    type UpdateSource
} from './update-service/updateSource';
export { formatReleaseDisplayVersion } from '@/shared/utils/releaseVersion';
