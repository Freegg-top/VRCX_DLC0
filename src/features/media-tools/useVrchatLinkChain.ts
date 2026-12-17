/**
 * 「生成 VRChat 播放链接」的一键任务链。
 *
 * 下载（合并任务或直链下载）→ 弹幕烧录（可选）→ 上传公开链接：上一步的任务结束后自动起下一步。
 *
 * 任务链只认自己起的任务 id：
 * - 任务列表被刷新（`listJobs` / `mediaDownloadList` 回来重盖一遍）不会让它重复起步骤；
 * - 别的任务（用户自己点的合并 / 烧录 / 上传）插进来也不会被当成链上的一步；
 * - 每一步在途时只有一个请求，步骤之间用「起之前先把上一步的 id 清掉」来保证不会起两次。
 *
 * 任何一步失败、被取消或任务记录被移出列表都停在原地给出「重试」，
 * 重试从失败的那一步继续，已经完成的步骤不会重跑。
 */

import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactElement
} from 'react';
import { useTranslation } from 'react-i18next';

import { startDownload } from '@/features/media-library/mediaTransferRepository';
import { useMediaDownloadJobs } from '@/features/media-library/useMediaDownloadJobs';
import type { MediaDownloadJob } from '@/platform/tauri/bindings';

import {
    BILI_REFERER,
    isBiliLoginRequired,
    isBiliNoStreamError,
    isToolInstallCancelled,
    isWebsiteLoginRequired,
    mediaErrorText,
    startBiliMerge,
    startDanmakuBurn,
    startUpload
} from './mediaJobActions';
import { useMediaToolGuard } from './MediaToolInstallDialog';
import type { MediaJob } from './mediaToolsRepository';
import { useMediaJobs } from './useMediaJobs';

/** 任务链的三步；带弹幕时三步都走，不带时跳过烧录。 */
export const VRCHAT_CHAIN_STEPS = ['source', 'danmaku', 'upload'] as const;

export type VrchatChainStep = (typeof VRCHAT_CHAIN_STEPS)[number];

export type VrchatChainPhase = 'idle' | 'running' | 'done' | 'error';

/** 失败原因指向的登录入口；界面据此给「去登录」。 */
export type VrchatChainLogin = 'website' | 'bili' | null;

export type VrchatLinkChainInput = {
    bvid: string;
    cid: number;
    /** 输出文件名的主干：`<标题>.mp4` / `<标题>.弹幕.mp4`。 */
    title: string;
    withDanmaku: boolean;
    /**
     * 进度式直链：最佳档位没有 DASH 分流时用它走下载管理。
     * 合并任务起不来（没有分流 / 没登录 B 站）时也退回它。
     */
    plainUrl?: string | null;
    /** 最佳档位的清晰度 id；传给合并任务，只合并这一档。 */
    quality?: number | null;
    /**
     * 最佳档位有没有 DASH 分流。
     * 明确为 false 且有直链时直接走下载；没给时先试合并，起不来再退回下载。
     */
    hasDash?: boolean;
};

export type VrchatLinkChainState = {
    phase: VrchatChainPhase;
    /** 正在进行的步骤；空闲与完成时为 null。 */
    step: VrchatChainStep | null;
    withDanmaku: boolean;
    /** 出错的步骤；重试从它继续。 */
    failedStep: VrchatChainStep | null;
    error: string | null;
    login: VrchatChainLogin;
    /** 上传完成后的公开链接。 */
    publicUrl: string | null;
    /** 公开链接的过期时间（后端给的 ISO 串）。 */
    expiry: string | null;
    /** 当前步骤的任务快照，给进度条用。 */
    job: MediaJob | MediaDownloadJob | null;
};

export type VrchatLinkChain = {
    state: VrchatLinkChainState;
    /** 正在起某一步的任务（请求在途）。 */
    starting: boolean;
    /** 从头起一条新的任务链；链还在跑时忽略。 */
    start: (input: VrchatLinkChainInput) => void;
    /** 从失败的那一步继续。 */
    retry: () => void;
    /** 丢掉当前链，回到空闲。 */
    reset: () => void;
    /** 必须渲染出来的对话框元素（缺 ffmpeg 时的安装对话框）。 */
    dialog: ReactElement;
};

const INITIAL_STATE: VrchatLinkChainState = {
    phase: 'idle',
    step: null,
    withDanmaku: true,
    failedStep: null,
    error: null,
    login: null,
    publicUrl: null,
    expiry: null,
    job: null
};

/** 链上的一步在跑时的记录；`jobId` 为 null 表示这一步还没起（或正在起）。 */
type ChainRun = {
    input: VrchatLinkChainInput;
    step: VrchatChainStep;
    /** 这一步的任务在哪个表里：处理任务表还是下载表。 */
    table: 'media' | 'download';
    jobId: string | null;
    /** 上一步产出的本地文件（烧录与上传要用）。 */
    path: string | null;
};

type StepOutcome =
    | { kind: 'running' }
    | {
          kind: 'done';
          path: string | null;
          url: string | null;
          message: string | null;
      }
    | { kind: 'failed'; message: string | null };

function isMediaJob(job: MediaJob | MediaDownloadJob): job is MediaJob {
    return typeof (job as MediaJob).kind === 'string';
}

/** 处理任务：排队 / 执行中算进行中，完成才算结束。 */
function mediaOutcome(job: MediaJob): StepOutcome {
    if (job.status === 'completed') {
        return {
            kind: 'done',
            path: job.outputPath,
            url: job.outputUrl,
            message: job.message
        };
    }
    if (job.status === 'failed' || job.status === 'cancelled') {
        return { kind: 'failed', message: job.message };
    }
    return { kind: 'running' };
}

/** 下载任务：暂停时也按「还在跑」处理，用户自己决定要不要继续。 */
function downloadOutcome(job: MediaDownloadJob): StepOutcome {
    if (job.status === 'completed') {
        return {
            kind: 'done',
            path: job.targetPath,
            url: null,
            message: null
        };
    }
    if (job.status === 'failed' || job.status === 'cancelled') {
        return { kind: 'failed', message: job.error };
    }
    return { kind: 'running' };
}

/** 第一步默认走合并；明确没有分流且有直链时直接走下载。 */
function prefersDownload(input: VrchatLinkChainInput): boolean {
    return input.hasDash === false && Boolean(input.plainUrl);
}

type StepFailure = { message: string; login: VrchatChainLogin };

export function useVrchatLinkChain(): VrchatLinkChain {
    const { t } = useTranslation();
    const guard = useMediaToolGuard();
    const media = useMediaJobs();
    const downloads = useMediaDownloadJobs();
    const [state, setState] = useState<VrchatLinkChainState>(INITIAL_STATE);
    const [starting, setStarting] = useState(false);
    const runRef = useRef<ChainRun | null>(null);
    const startingRef = useRef(false);
    const aliveRef = useRef(true);

    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    const upsertMediaJob = media.upsertJob;
    const upsertDownloadJob = downloads.upsertJob;

    const describeFailure = useCallback(
        (error: unknown): StepFailure => {
            if (isToolInstallCancelled(error)) {
                return {
                    message: t('view.media_tools.vrchat_link_cancelled'),
                    login: null
                };
            }
            if (isWebsiteLoginRequired(error)) {
                return {
                    message:
                        mediaErrorText(error) ||
                        t('view.media_tools.vrchat_link_website_login'),
                    login: 'website'
                };
            }
            if (isBiliLoginRequired(error)) {
                return {
                    message: t('view.media_tools.error_bili_login_required'),
                    login: 'bili'
                };
            }
            return {
                message:
                    mediaErrorText(error) || t('common.error.action_failed'),
                login: null
            };
        },
        [t]
    );

    /** 停在失败的这一步：`jobId` 清掉，链不再自己往前跑。 */
    const fail = useCallback((run: ChainRun, failure: StepFailure) => {
        run.jobId = null;
        if (runRef.current !== run || !aliveRef.current) {
            return;
        }
        setState((current) => ({
            ...current,
            phase: 'error',
            step: run.step,
            failedStep: run.step,
            error: failure.message,
            login: failure.login,
            job: null
        }));
    }, []);

    /** 起当前这一步的任务；失败时整条链停在这一步。 */
    const startStep = useCallback(
        async (run: ChainRun) => {
            if (startingRef.current || runRef.current !== run) {
                return;
            }
            if (run.jobId !== null) {
                // 这一步已经起过了：任务列表刷新不该让它再起一次。
                return;
            }
            startingRef.current = true;
            setStarting(true);
            setState((current) => ({
                ...current,
                phase: 'running',
                step: run.step,
                failedStep: null,
                error: null,
                login: null,
                job: null
            }));
            try {
                const started = await launchStep(run, guard.run);
                if (runRef.current !== run) {
                    return;
                }
                if (isMediaJob(started)) {
                    upsertMediaJob(started);
                } else {
                    upsertDownloadJob(started);
                }
                run.jobId = started.id;
                setState((current) => ({ ...current, job: started }));
            } catch (error) {
                if (runRef.current !== run) {
                    return;
                }
                fail(run, describeFailure(error));
            } finally {
                startingRef.current = false;
                if (aliveRef.current) {
                    setStarting(false);
                }
            }
        },
        [describeFailure, fail, guard.run, upsertDownloadJob, upsertMediaJob]
    );

    // 盯住当前这一步的任务：完成就起下一步，失败 / 被取消就停下。
    useEffect(() => {
        const run = runRef.current;
        if (!run || run.jobId === null) {
            return;
        }
        const snapshot =
            run.table === 'download'
                ? (downloads.jobsById.get(run.jobId) ?? null)
                : (media.byId.get(run.jobId) ?? null);
        if (!snapshot) {
            // 任务记录被移出了列表：没法再等它，停下来让用户决定要不要重试。
            fail(run, {
                message: t('view.media_tools.vrchat_link_job_removed'),
                login: null
            });
            return;
        }
        const outcome = isMediaJob(snapshot)
            ? mediaOutcome(snapshot)
            : downloadOutcome(snapshot);
        if (outcome.kind === 'running') {
            setState((current) =>
                current.job === snapshot
                    ? current
                    : { ...current, job: snapshot }
            );
            return;
        }
        if (outcome.kind === 'failed') {
            fail(run, {
                message:
                    outcome.message?.trim() || t('common.error.action_failed'),
                login: null
            });
            return;
        }
        // 这一步完成了：上传是最后一步，其余的接着起下一步。
        run.jobId = null;
        if (run.step === 'upload') {
            setState((current) => ({
                ...current,
                phase: 'done',
                step: null,
                failedStep: null,
                error: null,
                login: null,
                publicUrl: outcome.url,
                expiry: outcome.message,
                job: snapshot
            }));
            return;
        }
        if (!outcome.path) {
            fail(run, {
                message: t('view.media_tools.vrchat_link_no_output'),
                login: null
            });
            return;
        }
        run.path = outcome.path;
        run.table = 'media';
        run.step =
            run.step === 'source' && run.input.withDanmaku
                ? 'danmaku'
                : 'upload';
        void startStep(run);
    }, [downloads.jobsById, fail, media.byId, startStep, t]);

    const start = useCallback(
        (input: VrchatLinkChainInput) => {
            if (startingRef.current) {
                return;
            }
            const current = runRef.current;
            if (current && current.jobId !== null) {
                // 上一条链还在跑：不让两条链同时起任务。
                return;
            }
            const run: ChainRun = {
                input,
                step: 'source',
                table: prefersDownload(input) ? 'download' : 'media',
                jobId: null,
                path: null
            };
            runRef.current = run;
            setState({
                ...INITIAL_STATE,
                phase: 'running',
                step: 'source',
                withDanmaku: input.withDanmaku
            });
            void startStep(run);
        },
        [startStep]
    );

    const retry = useCallback(() => {
        const run = runRef.current;
        if (!run || startingRef.current) {
            return;
        }
        run.jobId = null;
        void startStep(run);
    }, [startStep]);

    const reset = useCallback(() => {
        runRef.current = null;
        setState(INITIAL_STATE);
    }, []);

    return { state, starting, start, retry, reset, dialog: guard.dialog };
}

/** 起当前这一步的任务；返回值就是第一条任务快照。 */
async function launchStep(
    run: ChainRun,
    guardRun: (action: () => Promise<unknown>) => Promise<unknown>
): Promise<MediaJob | MediaDownloadJob> {
    const { bvid, cid, title, plainUrl } = run.input;
    if (run.step === 'source') {
        const download = async () =>
            startDownload({
                url: plainUrl ?? '',
                fileName: `${title}.mp4`,
                referer: BILI_REFERER
            });
        if (run.table === 'download') {
            return download();
        }
        try {
            return (await guardRun(() =>
                startBiliMerge({
                    bvid,
                    cid,
                    title,
                    quality: run.input.quality ?? null
                })
            )) as MediaJob;
        } catch (error) {
            // 合并起不来（这一档没有分流 / 没登录 B 站）：有直链就退回下载管理。
            if (
                plainUrl &&
                (isBiliNoStreamError(error) || isBiliLoginRequired(error))
            ) {
                run.table = 'download';
                return download();
            }
            throw error;
        }
    }
    if (run.step === 'danmaku') {
        return (await guardRun(() =>
            startDanmakuBurn({ inputPath: run.path ?? '', cid, title })
        )) as MediaJob;
    }
    return (await guardRun(() =>
        startUpload({ path: run.path ?? '' })
    )) as MediaJob;
}
