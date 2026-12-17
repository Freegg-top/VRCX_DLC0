/**
 * 「生成 VRChat 播放链接」的一键入口：按钮 + 「带弹幕」开关 + 步骤进度 + 结果。
 *
 * 任务链本身在 `useVrchatLinkChain` 里；这里只负责把链的状态画出来，
 * 两个调用方（B 站播放页、解析页的 B 站结果卡片）共用同一份界面。
 * 页面自己决定「点一下要拿什么去起链」（`resolveInput`），这里不碰任何接口。
 */

import {
    ChevronRightIcon,
    CopyIcon,
    Link2Icon,
    TriangleAlertIcon
} from 'lucide-react';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IndeterminateProgress } from '@/components/IndeterminateProgress';
import {
    progressPercent,
    STATUS_LABEL_KEYS
} from '@/features/media-library/mediaLibraryModel';
import { cn } from '@/lib/utils';
import type { MediaDownloadJob } from '@/platform/tauri/bindings';
import { copyTextToClipboard } from '@/services/clipboardService';
import { Button } from '@/ui/shadcn/button';
import { Checkbox } from '@/ui/shadcn/checkbox';
import { Input } from '@/ui/shadcn/input';
import { Progress } from '@/ui/shadcn/progress';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    formatExpiryTime,
    jobProgressPercent,
    jobStageLabelKey
} from './mediaJobModel';
import type { MediaJob } from './mediaToolsRepository';
import { openMiniBili, MUSIC_PARSE_HASH } from './useJobStarter';
import type {
    VrchatChainStep,
    VrchatLinkChain,
    VrchatLinkChainInput
} from './useVrchatLinkChain';

/** 步骤文案键：下载 / 烧录复用现成的键，上传单独一个。 */
const STEP_LABEL_KEYS: Record<VrchatChainStep, string> = {
    source: 'view.freegg_video.download',
    danmaku: 'view.media_tools.burn_danmaku',
    upload: 'view.media_tools.vrchat_link_step_upload'
};

function isMediaJob(job: MediaJob | MediaDownloadJob): job is MediaJob {
    return typeof (job as MediaJob).kind === 'string';
}

function openHash(hash: string): void {
    if (typeof window !== 'undefined') {
        window.location.hash = hash;
    }
}

export function VrchatLinkChainPanel({
    chain,
    resolveInput,
    disabled = false,
    testId = 'vrchat-link-chain'
}: {
    chain: VrchatLinkChain;
    /** 点「生成」时取一次任务链入参（页面自己去拉清晰度 / 直链）。 */
    resolveInput: (
        withDanmaku: boolean
    ) => Promise<VrchatLinkChainInput> | VrchatLinkChainInput;
    disabled?: boolean;
    testId?: string;
}) {
    const { t, i18n } = useTranslation();
    const { state, starting } = chain;
    const [withDanmaku, setWithDanmaku] = useState(true);
    const [preparing, setPreparing] = useState(false);
    const [prepareError, setPrepareError] = useState<string | null>(null);

    const running = state.phase === 'running';
    const busy = starting || preparing || running;

    const generate = useCallback(async () => {
        if (busy) {
            return;
        }
        setPrepareError(null);
        setPreparing(true);
        try {
            const input = await resolveInput(withDanmaku);
            chain.start(input);
        } catch (error) {
            setPrepareError(
                error instanceof Error && error.message
                    ? error.message
                    : t('common.error.action_failed')
            );
        } finally {
            setPreparing(false);
        }
    }, [busy, chain, resolveInput, t, withDanmaku]);

    const job = state.job;
    const percent = job
        ? isMediaJob(job)
            ? jobProgressPercent(job)
            : progressPercent(job)
        : null;
    const stageText = job
        ? isMediaJob(job)
            ? (jobStageLabelKey(job.stage) ?? job.stage)
            : (STATUS_LABEL_KEYS[job.status] ?? job.status)
        : null;
    const steps: VrchatChainStep[] = state.withDanmaku
        ? ['source', 'danmaku', 'upload']
        : ['source', 'upload'];
    const expiry = formatExpiryTime(state.expiry, i18n.language);
    const error = prepareError ?? state.error;

    return (
        <div className="flex min-w-0 flex-col gap-2" data-testid={testId}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                    type="button"
                    size="sm"
                    disabled={disabled || busy}
                    data-testid={`${testId}-generate`}
                    onClick={() => {
                        void generate();
                    }}
                >
                    {busy ? (
                        <Spinner data-icon="inline-start" />
                    ) : (
                        <Link2Icon data-icon="inline-start" />
                    )}
                    {t('view.media_tools.vrchat_link_generate')}
                </Button>
                <label className="flex items-center gap-1.5 text-xs">
                    <Checkbox
                        checked={withDanmaku}
                        disabled={busy}
                        data-testid={`${testId}-danmaku`}
                        onCheckedChange={(checked) => {
                            setWithDanmaku(checked === true);
                        }}
                    />
                    {t('view.media_tools.vrchat_link_with_danmaku')}
                </label>
            </div>

            {state.phase !== 'idle' ? (
                <ol
                    className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1 text-xs"
                    data-testid={`${testId}-steps`}
                >
                    {steps.map((step, index) => (
                        <li className="flex items-center gap-1" key={step}>
                            {index > 0 ? (
                                <ChevronRightIcon
                                    className="size-3 shrink-0"
                                    aria-hidden="true"
                                />
                            ) : null}
                            <span
                                className={cn(
                                    'rounded-full px-2 py-0.5',
                                    state.step === step
                                        ? 'bg-primary/10 text-foreground font-medium'
                                        : 'text-muted-foreground'
                                )}
                                aria-current={
                                    state.step === step ? 'step' : undefined
                                }
                                data-testid={`${testId}-step-${step}`}
                                data-active={state.step === step}
                            >
                                {t(STEP_LABEL_KEYS[step])}
                            </span>
                        </li>
                    ))}
                </ol>
            ) : null}

            {running && job ? (
                <div
                    className="flex min-w-0 flex-col gap-1"
                    data-testid={`${testId}-progress`}
                >
                    {percent === null ? (
                        <IndeterminateProgress />
                    ) : (
                        <Progress value={percent} />
                    )}
                    {stageText ? (
                        <span
                            className="text-muted-foreground text-xs"
                            data-testid={`${testId}-stage`}
                        >
                            {t(stageText)}
                        </span>
                    ) : null}
                </div>
            ) : null}

            {error ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <p
                        className="text-destructive flex min-w-0 items-start gap-1.5 text-xs break-words"
                        role="alert"
                        data-testid={`${testId}-error`}
                    >
                        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="min-w-0">{error}</span>
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={busy}
                        data-testid={`${testId}-retry`}
                        onClick={() => {
                            if (prepareError) {
                                void generate();
                                return;
                            }
                            chain.retry();
                        }}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                    {state.login === 'website' ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            data-testid={`${testId}-login`}
                            onClick={() => {
                                openHash(MUSIC_PARSE_HASH);
                            }}
                        >
                            {t('view.freegg_parse.login')}
                        </Button>
                    ) : null}
                    {state.login === 'bili' ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            data-testid={`${testId}-login`}
                            onClick={openMiniBili}
                        >
                            {t('view.media_tools.error_bili_open_login')}
                        </Button>
                    ) : null}
                </div>
            ) : null}

            {state.phase === 'done' && state.publicUrl ? (
                <div
                    className="flex min-w-0 flex-col gap-1.5"
                    data-testid={`${testId}-result`}
                >
                    <div className="flex min-w-0 items-center gap-2">
                        <Input
                            readOnly
                            value={state.publicUrl}
                            className="min-w-0 flex-1"
                            data-testid={`${testId}-url`}
                            onFocus={(event) => event.currentTarget.select()}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid={`${testId}-copy`}
                            onClick={() => {
                                void copyTextToClipboard(
                                    state.publicUrl ?? '',
                                    {
                                        successMessage: t(
                                            'view.freegg_parse.copied'
                                        ),
                                        errorMessage: t(
                                            'view.freegg_parse.copy_failed'
                                        )
                                    }
                                );
                            }}
                        >
                            <CopyIcon data-icon="inline-start" />
                            {t('view.freegg_video.copy_link')}
                        </Button>
                    </div>
                    {expiry ? (
                        <p
                            className="text-muted-foreground text-xs"
                            data-testid={`${testId}-valid-until`}
                        >
                            {t('view.media_tools.valid_until', {
                                time: expiry
                            })}
                        </p>
                    ) : null}
                    <p
                        className="text-muted-foreground text-xs"
                        data-testid={`${testId}-hint`}
                    >
                        {t(
                            state.withDanmaku
                                ? 'view.media_tools.vrchat_link_hint'
                                : 'view.media_tools.vrchat_link_hint_plain'
                        )}
                    </p>
                </div>
            ) : null}

            {chain.dialog}
        </div>
    );
}
