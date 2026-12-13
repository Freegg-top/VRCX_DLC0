import { ChevronDownIcon, DownloadIcon, RefreshCwIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { tauriClient } from '@/platform/tauri/client';
import { formatBytes } from '@/shared/utils/formatBytes';
import { Button } from '@/ui/shadcn/button';
import { Progress } from '@/ui/shadcn/progress';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    commands,
    type MobileUpdateCheckResult,
    type MobileUpdateDownloadResult
} from '../../bindings';
import { MobileTextField } from '../MobileTextField';
import {
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus
} from './SettingsPrimitives';

/** 清单地址留空时后端走的就是这个地址（界面上只作占位提示）。 */
const DEFAULT_MANIFEST_URL = 'https://s3.freegg.top/vrcx/latest_android.json';

const PROGRESS_EVENT = 'mobileUpdateProgress';

/** `mobileUpdateProgress` 事件载荷（后端 `MobileUpdateProgressPayload`，camelCase）。 */
type UpdateProgressPayload = {
    phase: 'started' | 'progress' | 'finished' | 'failed';
    receivedBytes?: number;
    totalBytes?: number | null;
    message?: string | null;
};

type Notice = {
    tone: 'muted' | 'success' | 'error';
    text: string;
    detail?: string | null;
};

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

function NoticeLine({ notice }: { notice: Notice }) {
    return notice.tone === 'error' ? (
        <SettingsFailure message={notice.text} detail={notice.detail} />
    ) : (
        <SettingsStatus tone={notice.tone}>{notice.text}</SettingsStatus>
    );
}

/**
 * 应用更新区块：检查 → 下载（可取消）→ 拉起系统安装器。
 *
 * 三条口径：
 * - 清单认不出（`recognized: false`）时显式给出 `recognizedReason`，**不**落到「已是最新」；
 * - 下载命令会重新拉清单并校验，所以按钮只在「认得出且有更新」时才可用；
 * - 取消 / 失败 / 缺权限都按实情显示，不把没装上的包说成成功。
 */
export function UpdateSettingsSection() {
    const { t } = useTranslation('mobile');
    const manifestFieldId = useId();
    const [manifestOpen, setManifestOpen] = useState(false);
    const [manifestUrl, setManifestUrl] = useState('');
    const [check, setCheck] = useState<MobileUpdateCheckResult | null>(null);
    const [checking, setChecking] = useState(false);
    const [checkError, setCheckError] = useState<string | null>(null);
    const [downloading, setDownloading] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [progress, setProgress] = useState<{
        received: number;
        total: number | null;
    } | null>(null);
    const [downloaded, setDownloaded] =
        useState<MobileUpdateDownloadResult | null>(null);
    const [downloadNotice, setDownloadNotice] = useState<Notice | null>(null);
    const [installing, setInstalling] = useState(false);
    const [installNotice, setInstallNotice] = useState<Notice | null>(null);

    // 进度事件只在「本组件发起的下载」期间才认；命令结束后迟到的 `finished` 不改界面。
    const downloadActiveRef = useRef(false);
    const cancelRequestedRef = useRef(false);
    const progressFailureRef = useRef<string | null>(null);

    useEffect(() => {
        let unsubscribe: (() => void) | null = null;
        let disposed = false;
        void tauriClient.events
            .subscribe<UpdateProgressPayload>(PROGRESS_EVENT, (payload) => {
                if (!downloadActiveRef.current || !payload) {
                    return;
                }
                if (payload.phase === 'failed') {
                    // 命令自己也会报错；这里只留一份原始串做兜底。
                    progressFailureRef.current = payload.message ?? null;
                    return;
                }
                if (payload.phase === 'finished') {
                    return;
                }
                setProgress({
                    received: payload.receivedBytes ?? 0,
                    total: payload.totalBytes ?? null
                });
            })
            .then((off) => {
                if (disposed) {
                    off();
                    return;
                }
                unsubscribe = off;
            })
            .catch(() => {
                // 订阅失败只影响进度条，下载命令本身照常返回结果。
            });
        return () => {
            disposed = true;
            unsubscribe?.();
        };
    }, []);

    const manifest = check?.manifest ?? null;
    const recognized = check?.recognized === true;
    const updateAvailable = recognized && check.updateAvailable === true;
    const minSdkBlocked = updateAvailable && check.minSdkSatisfied === false;
    const canDownload =
        updateAvailable && !minSdkBlocked && !checking && !downloading;
    const showTransferRow = updateAvailable || downloaded !== null;
    const percent =
        progress && progress.total && progress.total > 0
            ? Math.min(
                  100,
                  Math.floor((progress.received / progress.total) * 100)
              )
            : null;

    const handleManifestUrlChange = (value: string) => {
        setManifestUrl(value);
        // 结论属于旧地址：改了地址就把上一份结果清掉，避免「按旧清单下载」。
        setCheck(null);
        setCheckError(null);
    };

    const runCheck = () => {
        if (checking || downloading) {
            return;
        }
        const url = manifestUrl.trim();
        setChecking(true);
        setCheck(null);
        setCheckError(null);
        void commands
            .appMobileUpdateCheck(url || null)
            .then((result) => setCheck(result))
            .catch((error: unknown) => setCheckError(errorMessage(error)))
            .finally(() => setChecking(false));
    };

    const startDownload = () => {
        if (!canDownload) {
            return;
        }
        const url = manifestUrl.trim();
        downloadActiveRef.current = true;
        cancelRequestedRef.current = false;
        progressFailureRef.current = null;
        setDownloading(true);
        setCancelling(false);
        setProgress({ received: 0, total: null });
        setDownloadNotice(null);
        setInstallNotice(null);
        void commands
            .appMobileUpdateDownload(url || null)
            .then((result) => {
                setDownloaded(result);
                setDownloadNotice({
                    tone: 'success',
                    text: t('mobileupdate.download_done', {
                        version: result.version,
                        versionCode: result.versionCode,
                        size: formatBytes(result.sizeBytes)
                    })
                });
            })
            .catch((error: unknown) => {
                const detail =
                    errorMessage(error) || progressFailureRef.current || '';
                // 只有「用户按了取消」且后端确实报的是取消才说「已取消」。
                const cancelled =
                    cancelRequestedRef.current && /cancel/i.test(detail);
                setDownloadNotice(
                    cancelled
                        ? {
                              tone: 'muted',
                              text: t('mobileupdate.download_cancelled')
                          }
                        : {
                              tone: 'error',
                              text: t('mobileupdate.download_failed'),
                              detail
                          }
                );
            })
            .finally(() => {
                downloadActiveRef.current = false;
                setDownloading(false);
                setCancelling(false);
                setProgress(null);
            });
    };

    const cancelDownload = () => {
        if (!downloading || cancelling) {
            return;
        }
        setCancelling(true);
        void commands
            .appMobileUpdateCancel()
            .then((cancelled) => {
                if (cancelled) {
                    cancelRequestedRef.current = true;
                    return;
                }
                // 后端没有正在进行的下载：命令会自己结束，取消按钮恢复可用。
                setCancelling(false);
            })
            .catch(() => setCancelling(false));
    };

    const startInstall = () => {
        if (installing || downloading) {
            return;
        }
        setInstalling(true);
        setInstallNotice(null);
        void commands
            .appMobileUpdateInstall()
            .then((result) => {
                if (result.started) {
                    setInstallNotice({
                        tone: 'success',
                        text: t('mobileupdate.install_started')
                    });
                    return;
                }
                if (result.permissionRequired) {
                    setInstallNotice({
                        tone: 'error',
                        text: t('mobileupdate.install_permission_required'),
                        detail: result.message
                    });
                    return;
                }
                // 既没拉起安装器也不是缺权限：按失败处理，不谎报成功。
                setInstallNotice({
                    tone: 'error',
                    text: t('mobileupdate.install_failed'),
                    detail: result.message
                });
            })
            .catch((error: unknown) => {
                // 安装失败后 APK 可能已被后端作废：回到「下载」让用户重新来过。
                setDownloaded(null);
                setDownloadNotice(null);
                setInstallNotice({
                    tone: 'error',
                    text: t('mobileupdate.install_failed'),
                    detail: errorMessage(error)
                });
            })
            .finally(() => setInstalling(false));
    };

    return (
        <SettingsSection
            title={t('mobileupdate.title')}
            footer={t('mobileupdate.footer')}
        >
            <SettingsRow
                label={t('mobileupdate.check_title')}
                description={t('mobileupdate.check_desc')}
            >
                <Button
                    type="button"
                    className="h-11 self-start rounded-xl"
                    disabled={checking || downloading}
                    onClick={runCheck}
                >
                    {checking ? (
                        <Spinner className="size-4" />
                    ) : (
                        <RefreshCwIcon />
                    )}
                    {t('mobileupdate.check_action')}
                </Button>
                {checking ? (
                    <SettingsStatus busy>
                        {t('mobileupdate.checking')}
                    </SettingsStatus>
                ) : null}
                {checkError !== null ? (
                    <SettingsFailure
                        message={t('mobileupdate.check_failed')}
                        detail={checkError}
                    />
                ) : null}
                {check && !check.recognized ? (
                    <div className="flex flex-col gap-1">
                        <SettingsStatus tone="error">
                            {t('mobileupdate.unrecognized')}
                        </SettingsStatus>
                        {/* 认不出的原因必须直接看到（不是折叠在「查看详情」后面）。 */}
                        {check.recognizedReason ? (
                            <p className="text-muted-foreground bg-muted/50 rounded-lg px-2.5 py-2 text-xs leading-relaxed break-words select-text">
                                {check.recognizedReason}
                            </p>
                        ) : null}
                    </div>
                ) : null}
                {recognized && !updateAvailable ? (
                    <SettingsStatus tone="success">
                        {t('mobileupdate.up_to_date')}
                    </SettingsStatus>
                ) : null}
                {recognized ? (
                    <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                        {t('mobileupdate.current_version', {
                            version: check.currentVersion,
                            versionCode: check.currentVersionCode
                        })}
                    </p>
                ) : null}
                {updateAvailable && manifest ? (
                    <div className="flex flex-col gap-1">
                        <SettingsStatus tone="success">
                            {t('mobileupdate.available', {
                                version: manifest.version,
                                versionCode: manifest.versionCode
                            })}
                        </SettingsStatus>
                        {manifest.publishedAt ? (
                            <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                                {t('mobileupdate.published_at', {
                                    time: manifest.publishedAt
                                })}
                            </p>
                        ) : null}
                        {manifest.notes ? (
                            <div className="flex flex-col gap-1">
                                <span className="text-muted-foreground px-1 text-xs font-medium">
                                    {t('mobileupdate.release_notes')}
                                </span>
                                <p className="text-muted-foreground bg-muted/50 rounded-lg px-2.5 py-2 text-xs leading-relaxed break-words whitespace-pre-line select-text">
                                    {manifest.notes}
                                </p>
                            </div>
                        ) : null}
                    </div>
                ) : null}
                {minSdkBlocked ? (
                    <SettingsFailure
                        tone="muted"
                        message={t('mobileupdate.min_sdk_blocked', {
                            minSdk: manifest?.minSdk ?? '?',
                            deviceSdk: check?.deviceSdk ?? '?'
                        })}
                    />
                ) : null}
                {check ? (
                    <p className="text-muted-foreground px-1 text-xs leading-relaxed break-all">
                        {t('mobileupdate.manifest_url', {
                            url: check.manifestUrl
                        })}
                    </p>
                ) : null}
            </SettingsRow>

            <div className="border-border flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
                <button
                    type="button"
                    aria-expanded={manifestOpen}
                    aria-controls={manifestFieldId}
                    onClick={() => setManifestOpen((open) => !open)}
                    className="mobile-pressable flex min-h-11 w-full items-center justify-between gap-2 rounded-lg text-left"
                >
                    <span className="text-base">
                        {t('mobileupdate.manifest_toggle')}
                    </span>
                    <ChevronDownIcon
                        className={cn(
                            'size-4 shrink-0 transition-transform',
                            manifestOpen && 'rotate-180'
                        )}
                    />
                </button>
                <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                    {t('mobileupdate.manifest_desc')}
                </p>
                {manifestOpen ? (
                    <div id={manifestFieldId}>
                        <MobileTextField
                            label={t('mobileupdate.manifest_label')}
                            value={manifestUrl}
                            onChange={handleManifestUrlChange}
                            placeholder={DEFAULT_MANIFEST_URL}
                            hint={t('mobileupdate.manifest_hint')}
                            inputMode="url"
                            autoComplete="off"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            disabled={checking || downloading}
                        />
                    </div>
                ) : null}
            </div>

            {showTransferRow ? (
                <SettingsRow
                    label={t('mobileupdate.download_title')}
                    description={t('mobileupdate.download_desc')}
                >
                    <div className="flex flex-wrap gap-2">
                        {downloaded ? (
                            <Button
                                type="button"
                                className="h-11 rounded-xl"
                                disabled={installing || downloading}
                                onClick={startInstall}
                            >
                                {installing ? (
                                    <Spinner className="size-4" />
                                ) : null}
                                {t('mobileupdate.install_action')}
                            </Button>
                        ) : (
                            <Button
                                type="button"
                                className="h-11 rounded-xl"
                                disabled={!canDownload}
                                onClick={startDownload}
                            >
                                <DownloadIcon />
                                {t('mobileupdate.download_action')}
                            </Button>
                        )}
                        {downloading ? (
                            <Button
                                type="button"
                                variant="outline"
                                className="h-11 rounded-xl"
                                disabled={cancelling}
                                onClick={cancelDownload}
                            >
                                {t('mobileupdate.download_cancel')}
                            </Button>
                        ) : null}
                    </div>
                    {downloading ? (
                        <div className="flex flex-col gap-1.5">
                            {/* 共享 Progress 的轨道只有 4px，手机上太细；加粗到 8px。 */}
                            <Progress
                                value={percent}
                                className="[&>[data-slot=progress-track]]:h-2"
                            />
                            <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs tabular-nums">
                                <span>
                                    {formatBytes(progress?.received ?? 0)}
                                    {progress?.total
                                        ? ` / ${formatBytes(progress.total)}`
                                        : ''}
                                </span>
                                <span>
                                    {percent === null ? '' : `${percent}%`}
                                </span>
                            </div>
                            <SettingsStatus busy>
                                {t(
                                    cancelling
                                        ? 'mobileupdate.download_cancelling'
                                        : 'mobileupdate.downloading'
                                )}
                            </SettingsStatus>
                        </div>
                    ) : null}
                    {installing ? (
                        <SettingsStatus busy>
                            {t('mobileupdate.installing')}
                        </SettingsStatus>
                    ) : null}
                    {downloaded ? (
                        <p className="text-muted-foreground px-1 text-xs leading-relaxed break-all">
                            {t('mobileupdate.download_path', {
                                path: downloaded.path
                            })}
                        </p>
                    ) : null}
                    {downloadNotice ? (
                        <NoticeLine notice={downloadNotice} />
                    ) : null}
                    {installNotice ? (
                        <NoticeLine notice={installNotice} />
                    ) : null}
                </SettingsRow>
            ) : null}
        </SettingsSection>
    );
}
