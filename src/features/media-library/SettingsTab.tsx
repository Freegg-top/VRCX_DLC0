import { FolderIcon, LinkIcon, WrenchIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IndeterminateProgress } from '@/components/IndeterminateProgress';
import { LoadingState } from '@/components/layout/PageScaffold';
import { mediaErrorText } from '@/features/media-tools/mediaJobActions';
import { useMediaTool } from '@/features/media-tools/useMediaTool';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import type {
    MediaDownloadDirState,
    MediaServerStatus
} from '@/platform/tauri/bindings';
import { toast } from '@/services/toastService';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from '@/ui/shadcn/card';
import { Input } from '@/ui/shadcn/input';
import { Progress } from '@/ui/shadcn/progress';
import { Spinner } from '@/ui/shadcn/spinner';
import { Switch } from '@/ui/shadcn/switch';

import { formatBytes } from './mediaLibraryModel';
import {
    getDownloadDir,
    getServerStatus,
    pickFolder,
    setDownloadDir,
    setServerLan
} from './mediaTransferRepository';

/** 媒体处理组件（ffmpeg）：安装状态、安装入口与自定义路径。 */
function MediaToolCard() {
    const { t } = useTranslation();
    const tool = useMediaTool();
    const [customOpen, setCustomOpen] = useState(false);
    const [customPath, setCustomPath] = useState('');
    const [busy, setBusy] = useState(false);

    const status = tool.status;
    const installed = status?.installed === true;
    const progress = tool.progress;
    const percent =
        progress && progress.totalBytes > 0
            ? Math.min(
                  100,
                  Math.max(
                      0,
                      (progress.receivedBytes / progress.totalBytes) * 100
                  )
              )
            : null;

    const reportError = useCallback(
        (actionError: unknown) => {
            toast.add({
                type: 'error',
                title:
                    mediaErrorText(actionError) ||
                    t('common.error.action_failed')
            });
        },
        [t]
    );

    const handleInstall = useCallback(async () => {
        setBusy(true);
        try {
            await tool.install();
        } catch (installError) {
            reportError(installError);
        } finally {
            setBusy(false);
        }
    }, [reportError, tool]);

    const handleApplyPath = useCallback(
        async (path: string | null) => {
            setBusy(true);
            try {
                await tool.setPath(path);
                setCustomOpen(false);
            } catch (pathError) {
                reportError(pathError);
            } finally {
                setBusy(false);
            }
        },
        [reportError, tool]
    );

    return (
        <Card data-testid="media-library-tool-card">
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <WrenchIcon className="size-4" />
                    {t('view.media_tools.tool_card_title')}
                </CardTitle>
                <CardDescription>
                    {t('view.media_tools.tool_card_description')}
                </CardDescription>
            </CardHeader>
            <CardContent className="flex min-w-0 flex-col gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                    <Badge
                        variant={installed ? 'secondary' : 'outline'}
                        data-testid="media-library-tool-status"
                    >
                        {installed
                            ? t('view.media_tools.tool_installed')
                            : t('view.media_tools.tool_not_installed')}
                    </Badge>
                    {status?.version ? (
                        <span className="text-muted-foreground">
                            {t('view.media_tools.tool_version', {
                                version: status.version
                            })}
                        </span>
                    ) : null}
                </div>

                {status?.path ? (
                    <code
                        className="bg-muted/50 min-w-0 rounded-md border px-2 py-1 text-xs break-all"
                        data-testid="media-library-tool-path"
                    >
                        {status.path}
                    </code>
                ) : null}

                {tool.error ? (
                    <p className="text-destructive text-xs" role="alert">
                        {tool.error}
                    </p>
                ) : null}
                {status?.error ? (
                    <p
                        className="text-destructive text-xs break-words"
                        role="alert"
                        data-testid="media-library-tool-error"
                    >
                        {status.error}
                    </p>
                ) : null}

                {tool.isInstalling ? (
                    <div
                        className="flex min-w-0 flex-col gap-1.5"
                        data-testid="media-library-tool-progress"
                    >
                        {percent === null ? (
                            <IndeterminateProgress />
                        ) : (
                            <Progress value={percent} />
                        )}
                        {progress ? (
                            <p className="text-muted-foreground text-xs tabular-nums">
                                {formatBytes(progress.receivedBytes)} /{' '}
                                {formatBytes(progress.totalBytes)}
                            </p>
                        ) : null}
                    </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || tool.isInstalling}
                        data-testid="media-library-tool-install"
                        onClick={() => {
                            void handleInstall();
                        }}
                    >
                        {tool.isInstalling ? (
                            <Spinner data-icon="inline-start" />
                        ) : null}
                        {installed
                            ? t('view.media_tools.tool_reinstall')
                            : t('view.media_tools.tool_install')}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        data-testid="media-library-tool-custom-toggle"
                        onClick={() => {
                            setCustomPath(status?.path ?? '');
                            setCustomOpen((open) => !open);
                        }}
                    >
                        {t('view.media_tools.tool_custom_path')}
                    </Button>
                </div>

                {customOpen ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Input
                            className="min-w-40 flex-1"
                            value={customPath}
                            placeholder={t(
                                'view.media_tools.tool_custom_path_placeholder'
                            )}
                            aria-label={t(
                                'view.media_tools.tool_custom_path_placeholder'
                            )}
                            data-testid="media-library-tool-custom-path"
                            onChange={(event) => {
                                setCustomPath(event.target.value);
                            }}
                        />
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            data-testid="media-library-tool-custom-apply"
                            onClick={() => {
                                void handleApplyPath(customPath.trim() || null);
                            }}
                        >
                            {t('common.actions.save')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            data-testid="media-library-tool-custom-reset"
                            onClick={() => {
                                void handleApplyPath(null);
                            }}
                        >
                            {t('common.actions.reset')}
                        </Button>
                    </div>
                ) : null}
            </CardContent>
        </Card>
    );
}

export function SettingsTab() {
    const { t } = useTranslation();
    const [dir, setDir] = useState<MediaDownloadDirState | null>(null);
    const [server, setServer] = useState<MediaServerStatus | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [dirState, serverStatus] = await Promise.all([
                getDownloadDir(),
                getServerStatus()
            ]);
            setDir(dirState);
            setServer(serverStatus);
            setError(null);
        } catch (loadError) {
            setError(
                userFacingErrorMessage(
                    loadError,
                    t('common.error.failed_to_load_data')
                )
            );
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        void load();
    }, [load]);

    const reportError = useCallback(
        (actionError: unknown) => {
            toast.add({
                type: 'error',
                title: userFacingErrorMessage(
                    actionError,
                    t('common.error.action_failed')
                )
            });
        },
        [t]
    );

    const handleChangeDir = useCallback(async () => {
        setBusy(true);
        try {
            const picked = await pickFolder(
                t('view.media_library.pick_folder_title')
            );
            // 用户在系统对话框里点了取消：什么都不改。
            if (picked) {
                setDir(await setDownloadDir(picked));
            }
        } catch (changeError) {
            reportError(changeError);
        } finally {
            setBusy(false);
        }
    }, [reportError, t]);

    const handleResetDir = useCallback(async () => {
        setBusy(true);
        try {
            setDir(await setDownloadDir(null));
        } catch (resetError) {
            reportError(resetError);
        } finally {
            setBusy(false);
        }
    }, [reportError]);

    const handleLanChange = useCallback(
        async (enabled: boolean) => {
            setBusy(true);
            try {
                setServer(await setServerLan(enabled));
            } catch (lanError) {
                reportError(lanError);
            } finally {
                setBusy(false);
            }
        },
        [reportError]
    );

    if (loading && !dir && !server) {
        return <LoadingState variant="panel" />;
    }

    const lanEnabled = Boolean(server?.lanBaseUrl);

    return (
        <div className="flex min-w-0 flex-col gap-3">
            {error ? (
                <p
                    className="text-destructive text-xs"
                    role="alert"
                    data-testid="media-library-settings-error"
                >
                    {error}
                </p>
            ) : null}

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <FolderIcon className="size-4" />
                        {t('view.media_library.save_location_title')}
                    </CardTitle>
                    <CardDescription>
                        {t('view.media_library.dir_default_note')}
                    </CardDescription>
                </CardHeader>
                <CardContent className="flex min-w-0 flex-col gap-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <code
                            className="bg-muted/50 min-w-0 rounded-md border px-2 py-1 text-xs break-all"
                            data-testid="media-library-dir"
                        >
                            {dir?.dir ?? '—'}
                        </code>
                        {dir?.isDefault ? (
                            <Badge variant="outline">
                                {t('view.media_library.dir_default_badge')}
                            </Badge>
                        ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            data-testid="media-library-dir-change"
                            onClick={() => {
                                void handleChangeDir();
                            }}
                        >
                            {t('view.media_library.change_dir')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy || !dir || dir.isDefault}
                            data-testid="media-library-dir-reset"
                            onClick={() => {
                                void handleResetDir();
                            }}
                        >
                            {t('view.media_library.reset_dir')}
                        </Button>
                    </div>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <LinkIcon className="size-4" />
                        {t('view.media_library.server_title')}
                    </CardTitle>
                    <CardDescription>
                        {t('view.media_library.server_description')}
                    </CardDescription>
                </CardHeader>
                <CardContent className="flex min-w-0 flex-col gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                        <Switch
                            checked={lanEnabled}
                            disabled={busy || !server}
                            data-testid="media-library-lan-switch"
                            onCheckedChange={(checked) => {
                                void handleLanChange(checked);
                            }}
                        />
                        <span className="text-sm">
                            {t('view.media_library.server_lan_label')}
                        </span>
                    </div>
                    {server ? (
                        <div className="flex min-w-0 flex-col gap-1.5 text-xs">
                            <div className="flex min-w-0 items-center gap-2">
                                <span className="text-muted-foreground shrink-0">
                                    {t(
                                        'view.media_library.server_loopback_label'
                                    )}
                                </span>
                                <code
                                    className="bg-muted/50 min-w-0 rounded-md border px-2 py-1 break-all"
                                    data-testid="media-library-server-loopback"
                                >
                                    {server.loopbackBaseUrl}
                                </code>
                            </div>
                            {server.lanBaseUrl ? (
                                <div className="flex min-w-0 items-center gap-2">
                                    <span className="text-muted-foreground shrink-0">
                                        {t(
                                            'view.media_library.server_lan_address_label'
                                        )}
                                    </span>
                                    <code
                                        className="bg-muted/50 min-w-0 rounded-md border px-2 py-1 break-all"
                                        data-testid="media-library-server-lan"
                                    >
                                        {server.lanBaseUrl}
                                    </code>
                                </div>
                            ) : null}
                            {server.running ? null : (
                                <p className="text-muted-foreground">
                                    {t(
                                        'view.media_library.server_stopped_hint'
                                    )}
                                </p>
                            )}
                        </div>
                    ) : null}
                </CardContent>
            </Card>

            <MediaToolCard />
        </div>
    );
}
