import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { commands } from '@/platform/tauri/bindings';
import { openExternalLink } from '@/services/entityMediaService';
import { formatUpdateSourceLabel } from '@/services/update-service/eta';
import { useUpdateSourceSpeeds } from '@/services/update-service/sourceSpeed';
import {
    formatReleaseDisplayVersion,
    getPreviewStableReleaseUpdateMode,
    normalizeUpdateSource,
    toNormalizedReleaseFromSnapshot,
    useUpdateSource,
    type NormalizedRelease,
    type UpdateSource
} from '@/services/updateService';
import { isUpdateCheckDisabledBuild } from '@/shared/buildLabel';
import { links } from '@/shared/constants/link';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { FieldGroup } from '@/ui/shadcn/field';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';

import { UpdateDownloadPanel } from './UpdateDownloadPanel';

type UpdaterDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
};

export function UpdaterDialog({ open, onOpenChange }: UpdaterDialogProps) {
    const { t } = useTranslation();
    const isPreviewUpdateCheck = getPreviewStableReleaseUpdateMode().enabled;
    const updateCheckDisabled = isUpdateCheckDisabledBuild();
    const [updateSource, setUpdateSource] = useUpdateSource();
    const sourceSpeeds = useUpdateSourceSpeeds();

    const [latestRelease, setLatestRelease] =
        useState<NormalizedRelease | null>(null);
    const [hasNewerRelease, setHasNewerRelease] = useState(false);
    const [checking, setChecking] = useState(false);
    const [detail, setDetail] = useState('');
    const [checkError, setCheckError] = useState('');
    const [releaseSource, setReleaseSource] = useState<UpdateSource | null>(
        null
    );
    const canInstallInApp =
        latestRelease?.updaterType === 'tauri' && !isPreviewUpdateCheck;
    const downloadVersion =
        canInstallInApp && hasNewerRelease && latestRelease
            ? latestRelease.canonicalVersion
            : null;
    const currentVersionText =
        formatReleaseDisplayVersion(VERSION || '') || '-';
    const latestVersionText =
        latestRelease?.displayVersion ||
        (latestRelease?.canonicalVersion
            ? formatReleaseDisplayVersion(latestRelease.canonicalVersion)
            : '') ||
        '-';
    const isUpToDate = Boolean(latestRelease && !hasNewerRelease);
    const installerSizeBytes = latestRelease?.installerSizeBytes ?? null;

    /**
     * 下载源文案：该源有上次实测速度、且知道当前安装包大小时才带预计时间，
     * 否则回退到不带时间的版本（不编造时间）。与设置页共用同一份实现。
     */
    function sourceLabel(source: UpdateSource) {
        return formatUpdateSourceLabel(
            t,
            source,
            installerSizeBytes,
            sourceSpeeds[source]
        );
    }

    // 打开 / 换源都只做「检查」：绝不开始下载，下载只由用户点按钮触发。
    useEffect(() => {
        if (!open || updateCheckDisabled) {
            return undefined;
        }

        let active = true;
        const { hasAvailableUpdate, latestUpdaterRelease } =
            useRuntimeStore.getState().updateLoop;
        const knownRelease = hasAvailableUpdate
            ? toNormalizedReleaseFromSnapshot(latestUpdaterRelease)
            : null;
        setLatestRelease(knownRelease);
        setHasNewerRelease(knownRelease !== null);
        setReleaseSource(latestUpdaterRelease?.source ?? null);
        setChecking(knownRelease === null);
        setCheckError('');
        setDetail(
            knownRelease ? '' : t('message.vrcx_updater.checking_update_state')
        );

        commands
            .appAppUpdateCheckRun()
            .then((snapshot) => {
                if (!active) {
                    return;
                }

                if (snapshot.error) {
                    // 检查失败必须看得见：老版静默是坑。
                    setCheckError(
                        userFacingErrorMessage(
                            snapshot.error,
                            t(
                                'message.vrcx_updater.failed_to_load_update_releases'
                            )
                        )
                    );
                    if (knownRelease) {
                        return;
                    }
                    setDetail('');
                    return;
                }

                const nextRelease = toNormalizedReleaseFromSnapshot(
                    snapshot.release
                );
                setLatestRelease(nextRelease);
                setHasNewerRelease(snapshot.hasAvailableUpdate);
                setReleaseSource(snapshot.source);
                setDetail(
                    nextRelease
                        ? ''
                        : !isPreviewUpdateCheck
                          ? t(
                                'message.vrcx_updater.no_downloadable_releases_found'
                            )
                          : t('message.vrcx_updater.no_releases_found')
                );
            })
            .catch((error: unknown) => {
                if (!active) {
                    return;
                }
                setCheckError(
                    userFacingErrorMessage(
                        error,
                        t('message.vrcx_updater.failed_to_load_update_releases')
                    )
                );
                if (!knownRelease) {
                    setDetail('');
                }
            })
            .finally(() => {
                if (active) {
                    setChecking(false);
                }
            });

        return () => {
            active = false;
        };
    }, [isPreviewUpdateCheck, open, t, updateCheckDisabled, updateSource]);

    async function handleOpenReleasePage() {
        await openExternalLink(latestRelease?.htmlUrl || links.releases);
    }

    function handleClose() {
        onOpenChange(false);
    }

    if (updateCheckDisabled) {
        return (
            <Dialog open={open} onOpenChange={onOpenChange}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {t('dialog.system.label.vrcx_0_update')}
                        </DialogTitle>
                        <DialogDescription>
                            {t(
                                'view.settings.general.application.update_check_disabled_build_description'
                            )}
                        </DialogDescription>
                    </DialogHeader>
                    <FieldGroup>
                        <div className="border-input bg-background flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                            <span className="text-foreground font-medium">
                                {t(
                                    'view.settings.general.application.check_for_updates_and_update'
                                )}
                            </span>
                            <Badge variant="secondary">
                                {t(
                                    'view.settings.general.application.update_check_disabled'
                                )}
                            </Badge>
                        </div>
                    </FieldGroup>
                </DialogContent>
            </Dialog>
        );
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {t('dialog.system.label.vrcx_0_update')}
                    </DialogTitle>
                    <DialogDescription>
                        {isUpToDate
                            ? t('dialog.vrcx_updater.up_to_date')
                            : t('dialog.system.dynamic.version_summary', {
                                  current: currentVersionText,
                                  latest: latestVersionText
                              })}
                    </DialogDescription>
                </DialogHeader>
                <FieldGroup>
                    <div className="border-input bg-background flex w-full flex-col gap-1 rounded-md border px-3 py-2 text-sm">
                        <div className="text-muted-foreground text-xs">
                            {isUpToDate
                                ? t('message.vrcx_updater.current_version')
                                : t('dialog.system.action.update_path')}
                        </div>
                        <div className="text-foreground truncate font-medium tabular-nums">
                            {isUpToDate
                                ? currentVersionText
                                : `${currentVersionText} -> ${latestVersionText}`}
                        </div>
                    </div>
                    <div className="border-input bg-background flex w-full flex-col gap-2 rounded-md border px-3 py-2 text-sm">
                        <div className="text-muted-foreground text-xs">
                            {t('dialog.vrcx_updater.source.label')}
                        </div>
                        <Select
                            value={updateSource}
                            items={[
                                {
                                    value: 's3',
                                    label: sourceLabel('s3')
                                },
                                {
                                    value: 'github',
                                    label: sourceLabel('github')
                                }
                            ]}
                            onValueChange={(value) => {
                                setUpdateSource(normalizeUpdateSource(value));
                            }}
                        >
                            <SelectTrigger
                                className="w-full"
                                aria-label={t(
                                    'dialog.vrcx_updater.source.label'
                                )}
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectGroup>
                                    <SelectItem value="s3">
                                        {sourceLabel('s3')}
                                    </SelectItem>
                                    <SelectItem value="github">
                                        {sourceLabel('github')}
                                    </SelectItem>
                                </SelectGroup>
                            </SelectContent>
                        </Select>
                        {releaseSource && releaseSource !== updateSource ? (
                            <div className="text-muted-foreground text-xs">
                                {t('dialog.vrcx_updater.source.actual', {
                                    value: t(
                                        `dialog.vrcx_updater.source.${releaseSource}_no_eta`
                                    )
                                })}
                            </div>
                        ) : null}
                    </div>
                    {checkError ? (
                        <div className="text-destructive text-sm break-words">
                            {checkError}
                        </div>
                    ) : null}
                    {detail ? (
                        <div className="text-muted-foreground text-sm">
                            {detail}
                        </div>
                    ) : null}
                </FieldGroup>
                <DialogFooter>
                    {downloadVersion ? (
                        <UpdateDownloadPanel
                            version={downloadVersion}
                            onCancel={handleClose}
                        />
                    ) : (
                        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={handleClose}
                            >
                                {t('common.actions.cancel')}
                            </Button>
                            {!isUpToDate && latestRelease ? (
                                <Button
                                    type="button"
                                    disabled={checking}
                                    onClick={() => {
                                        void handleOpenReleasePage();
                                    }}
                                >
                                    {t('dialog.vrcx_updater.open_release_page')}
                                </Button>
                            ) : null}
                        </div>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
