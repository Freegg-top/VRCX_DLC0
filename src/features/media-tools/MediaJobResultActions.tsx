/**
 * 已完成任务的产出操作。
 *
 * 本地文件：复制本机链接、复制文件路径，mp4 还能再上传换公开链接；
 * 烧录好的歌单：上传歌单公开链接；
 * 上传任务：公开链接 + 复制 + 有效期。
 *
 * 「上传」默认由组件自己起任务（自带组件守卫与提示）；
 * 调用方已经有一份守卫时传 `onUpload` / `onPublish`，免得在弹窗里再套一层对话框。
 */

import { CopyIcon, LinkIcon, UploadIcon } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { copyTextToClipboard } from '@/services/clipboardService';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';

import { startUpload, startUploadPlaylist } from './mediaJobActions';
import {
    formatExpiryTime,
    isMp4Path,
    isPublicLinkJobKind
} from './mediaJobModel';
import type { MediaJob } from './mediaToolsRepository';
import { useJobStarter } from './useJobStarter';

export type MediaJobResultActionsProps = {
    job: MediaJob;
    /** 上传任务起好之后交给调用方跟踪。 */
    onJobStarted?: (job: MediaJob) => void;
    /** 点「上传获取公开链接」时调用；不传时组件自己起任务。 */
    onUpload?: () => void;
    /** 点「上传歌单公开链接」时调用；不传时组件自己起任务。 */
    onPublish?: () => void;
};

function ResultActionsView({
    job,
    onUpload,
    uploading = false,
    onPublish,
    publishing = false
}: {
    job: MediaJob;
    onUpload?: () => void;
    uploading?: boolean;
    onPublish?: () => void;
    publishing?: boolean;
}) {
    const { t, i18n } = useTranslation();

    if (job.status !== 'completed') {
        return null;
    }

    const outputPath = job.outputPath?.trim() ?? '';
    const outputUrl = job.outputUrl?.trim() ?? '';

    // 上传任务：`message` 里是公开链接的过期时间（歌单上传不带过期时间）。
    if (isPublicLinkJobKind(job.kind)) {
        const expiry = formatExpiryTime(job.message, i18n.language);
        return (
            <div
                className="flex min-w-0 flex-col gap-1.5"
                data-testid="media-job-public"
            >
                <div className="flex min-w-0 items-center gap-2">
                    <Input
                        readOnly
                        value={outputUrl}
                        className="min-w-0 flex-1"
                        data-testid="media-job-public-url"
                        onFocus={(event) => event.currentTarget.select()}
                    />
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="media-job-public-copy"
                        onClick={() => {
                            void copyTextToClipboard(outputUrl, {
                                successMessage: t('view.freegg_parse.copied'),
                                errorMessage: t('view.freegg_parse.copy_failed')
                            });
                        }}
                    >
                        <CopyIcon data-icon="inline-start" />
                        {t('view.freegg_parse.copy')}
                    </Button>
                </div>
                {expiry ? (
                    <p
                        className="text-muted-foreground text-xs"
                        data-testid="media-job-valid-until"
                    >
                        {t('view.media_tools.valid_until', { time: expiry })}
                    </p>
                ) : null}
            </div>
        );
    }

    if (!outputPath) {
        return null;
    }

    return (
        <div
            className="flex min-w-0 flex-col gap-1.5"
            data-testid="media-job-result-actions"
        >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                {outputUrl ? (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="media-job-copy-local-link"
                        onClick={() => {
                            void copyTextToClipboard(outputUrl, {
                                successMessage: t('view.freegg_parse.copied'),
                                errorMessage: t('view.freegg_parse.copy_failed')
                            });
                        }}
                    >
                        <LinkIcon data-icon="inline-start" />
                        {t('view.media_tools.copy_local_link')}
                    </Button>
                ) : null}
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="media-job-copy-path"
                    onClick={() => {
                        void copyTextToClipboard(outputPath, {
                            successMessage: t('view.freegg_parse.copied'),
                            errorMessage: t('view.freegg_parse.copy_failed')
                        });
                    }}
                >
                    <CopyIcon data-icon="inline-start" />
                    {t('view.media_tools.copy_file_path')}
                </Button>
                {onUpload && isMp4Path(outputPath) ? (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={uploading}
                        data-testid="media-job-upload"
                        onClick={onUpload}
                    >
                        {uploading ? (
                            <Spinner data-icon="inline-start" />
                        ) : (
                            <UploadIcon data-icon="inline-start" />
                        )}
                        {t('view.media_tools.upload_public_link')}
                    </Button>
                ) : null}
                {onPublish && job.kind === 'music_hls' ? (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={publishing}
                        data-testid="media-job-publish-playlist"
                        onClick={onPublish}
                    >
                        {publishing ? (
                            <Spinner data-icon="inline-start" />
                        ) : (
                            <UploadIcon data-icon="inline-start" />
                        )}
                        {t('view.media_tools.upload_playlist_link')}
                    </Button>
                ) : null}
            </div>
            {outputUrl ? (
                <p className="text-muted-foreground text-xs">
                    {t('view.media_tools.local_link_note')}
                </p>
            ) : null}
        </div>
    );
}

function ResultActionsWithStarter({
    job,
    onJobStarted,
    onPublish
}: Omit<MediaJobResultActionsProps, 'onUpload'>) {
    const { start, dialog } = useJobStarter();
    const [uploading, setUploading] = useState(false);
    const [publishing, setPublishing] = useState(false);
    const outputPath = job.outputPath?.trim() ?? '';

    const handleUpload = useCallback(async () => {
        if (!outputPath) {
            return;
        }
        setUploading(true);
        try {
            const started = await start(() =>
                startUpload({ path: outputPath })
            );
            if (started) {
                onJobStarted?.(started);
            }
        } finally {
            setUploading(false);
        }
    }, [onJobStarted, outputPath, start]);

    const handlePublish = useCallback(async () => {
        if (!outputPath || onPublish) {
            return;
        }
        setPublishing(true);
        try {
            // 歌单上传不碰 ffmpeg：跳过组件守卫，起好之后直接去任务页签看公开链接。
            const started = await start(
                () =>
                    startUploadPlaylist({
                        inputPath: outputPath,
                        outputName: job.label
                    }),
                { requiresTool: false, openJobs: true }
            );
            if (started) {
                onJobStarted?.(started);
            }
        } finally {
            setPublishing(false);
        }
    }, [job.label, onJobStarted, onPublish, outputPath, start]);

    return (
        <>
            <ResultActionsView
                job={job}
                uploading={uploading}
                publishing={publishing}
                onUpload={() => {
                    void handleUpload();
                }}
                onPublish={
                    onPublish ??
                    (() => {
                        void handlePublish();
                    })
                }
            />
            {dialog}
        </>
    );
}

export function MediaJobResultActions(props: MediaJobResultActionsProps) {
    return props.onUpload ? (
        <ResultActionsView
            job={props.job}
            onUpload={props.onUpload}
            onPublish={props.onPublish}
        />
    ) : (
        <ResultActionsWithStarter
            job={props.job}
            onJobStarted={props.onJobStarted}
            onPublish={props.onPublish}
        />
    );
}
