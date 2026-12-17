/**
 * 媒体处理组件的安装对话框与守卫。
 *
 * 起任务时后端发现 ffmpeg 没装会直接拒绝（任务不会排队），
 * 守卫把这次拒绝拦下来弹对话框，装完自动重试同一个动作。
 */

import { useCallback, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { IndeterminateProgress } from '@/components/IndeterminateProgress';
import { formatBytes } from '@/features/media-library/mediaLibraryModel';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Progress } from '@/ui/shadcn/progress';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    isToolMissingError,
    mediaErrorText,
    toolInstallCancelledError
} from './mediaJobActions';
import type { MediaToolProgress } from './mediaToolsRepository';
import { useMediaTool, type MediaToolController } from './useMediaTool';

function progressPercent(progress: MediaToolProgress | null): number | null {
    if (!progress || progress.totalBytes <= 0) {
        return null;
    }
    return Math.min(
        100,
        Math.max(0, (progress.receivedBytes / progress.totalBytes) * 100)
    );
}

export function MediaToolInstallDialog({
    open,
    tool,
    error,
    onInstall,
    onCancel
}: {
    open: boolean;
    tool: MediaToolController;
    error: string | null;
    onInstall: () => void;
    onCancel: () => void;
}) {
    const { t } = useTranslation();
    const percent = progressPercent(tool.progress);

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    onCancel();
                }
            }}
        >
            <DialogContent
                className="sm:max-w-md"
                data-testid="media-tool-install-dialog"
            >
                <DialogHeader>
                    <DialogTitle>
                        {t('view.media_tools.tool_dialog_title')}
                    </DialogTitle>
                    <DialogDescription>
                        {t('view.media_tools.tool_dialog_description')}
                    </DialogDescription>
                </DialogHeader>

                {tool.isInstalling ? (
                    <div
                        className="flex min-w-0 flex-col gap-1.5"
                        data-testid="media-tool-install-progress"
                    >
                        {percent === null ? (
                            <IndeterminateProgress />
                        ) : (
                            <Progress value={percent} />
                        )}
                        <p className="text-muted-foreground text-xs tabular-nums">
                            {t('view.media_tools.tool_installing')}
                            {tool.progress
                                ? ` · ${formatBytes(tool.progress.receivedBytes)} / ${formatBytes(tool.progress.totalBytes)}`
                                : ''}
                        </p>
                    </div>
                ) : null}

                {error ? (
                    <p
                        className="text-destructive text-xs break-words"
                        role="alert"
                        data-testid="media-tool-install-error"
                    >
                        {error}
                    </p>
                ) : null}

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={tool.isInstalling}
                        data-testid="media-tool-install-cancel"
                        onClick={onCancel}
                    >
                        {t('common.actions.cancel')}
                    </Button>
                    <Button
                        type="button"
                        disabled={tool.isInstalling}
                        data-testid="media-tool-install-confirm"
                        onClick={onInstall}
                    >
                        {tool.isInstalling ? (
                            <Spinner data-icon="inline-start" />
                        ) : null}
                        {t('view.media_tools.tool_download_and_continue')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

type PendingAction = {
    action: () => Promise<unknown>;
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
};

export type MediaToolGuard = {
    /** 跑一个起任务的动作；缺组件时先弹安装对话框，装完自动重试。 */
    run: (action: () => Promise<unknown>) => Promise<unknown>;
    /** 必须渲染出来的对话框元素。 */
    dialog: ReactElement;
};

export function useMediaToolGuard(): MediaToolGuard {
    const { t } = useTranslation();
    const tool = useMediaTool();
    const [open, setOpen] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const pendingRef = useRef<PendingAction | null>(null);

    const run = useCallback(async (action: () => Promise<unknown>) => {
        try {
            return await action();
        } catch (actionError) {
            if (!isToolMissingError(actionError)) {
                throw actionError;
            }
            // 上一个动作还没决定就被新的顶掉了（连点两次）：按取消收场。
            pendingRef.current?.reject(toolInstallCancelledError());
            return await new Promise<unknown>((resolve, reject) => {
                pendingRef.current = { action, resolve, reject };
                setError(null);
                setOpen(true);
            });
        }
    }, []);

    const handleCancel = useCallback(() => {
        const pending = pendingRef.current;
        pendingRef.current = null;
        setOpen(false);
        pending?.reject(toolInstallCancelledError());
    }, []);

    const handleInstall = useCallback(async () => {
        const pending = pendingRef.current;
        if (!pending) {
            setOpen(false);
            return;
        }
        setError(null);
        try {
            const status = await tool.install();
            if (!status.installed) {
                setError(
                    status.error || t('view.media_tools.tool_install_failed')
                );
                return;
            }
        } catch (installError) {
            setError(
                mediaErrorText(installError) ||
                    t('view.media_tools.tool_install_failed')
            );
            return;
        }
        pendingRef.current = null;
        setOpen(false);
        try {
            pending.resolve(await pending.action());
        } catch (retryError) {
            pending.reject(retryError);
        }
    }, [t, tool]);

    const dialog = (
        <MediaToolInstallDialog
            open={open}
            tool={tool}
            error={error}
            onInstall={() => {
                void handleInstall();
            }}
            onCancel={handleCancel}
        />
    );

    return { run, dialog };
}
