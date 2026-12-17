/**
 * 起处理任务的统一入口：组件守卫 → 起任务 → 提示「已加入处理任务」并给出「查看任务」。
 *
 * 错误分三类提示：B 站没登录（带去登录的入口）、网站账号没登录（带去登录的入口）、
 * 其余原样透出后端文案。用户取消安装组件时静默收场。
 *
 * 不需要 ffmpeg 的任务传 `requiresTool: false` 跳过守卫；`openJobs` 起好后直接跳到任务页签。
 */

import { useCallback, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { toast } from '@/services/toastService';

import {
    isBiliLoginRequired,
    isBiliNoStreamError,
    isToolInstallCancelled,
    isWebsiteLoginRequired,
    mediaErrorText
} from './mediaJobActions';
import { useMediaToolGuard } from './MediaToolInstallDialog';
import type { MediaJob } from './mediaToolsRepository';

export const JOBS_TAB_HASH = '#/media-library?tab=jobs';
export const MINI_BILI_HASH = '#/mini-bili';
export const MUSIC_PARSE_HASH = '#/music-parse';

/** 路由是 HashRouter，直接改 hash 就能跳；不用 `useNavigate` 是为了不依赖 Router 上下文。 */
function openHash(hash: string): void {
    if (typeof window !== 'undefined') {
        window.location.hash = hash;
    }
}

export function openJobsTab(): void {
    openHash(JOBS_TAB_HASH);
}

export function openMiniBili(): void {
    openHash(MINI_BILI_HASH);
}

export type StartJobOptions = {
    /**
     * 任务要不要 ffmpeg；默认要（走后端拒绝时的安装对话框）。
     * 不需要的任务（如上传歌单）直接起，免得弹一个用不上的安装对话框。
     */
    requiresTool?: boolean;
    /** 起好之后直接跳到「处理任务」页签（录制直播要马上看到「停止」）。 */
    openJobs?: boolean;
};

export type JobStarter = {
    /** 起任务；失败或被取消时返回 null（错误已经提示过）。 */
    start: (
        action: () => Promise<MediaJob>,
        options?: StartJobOptions
    ) => Promise<MediaJob | null>;
    /** 必须渲染出来的对话框元素。 */
    dialog: ReactElement;
};

export function useJobStarter(): JobStarter {
    const { t } = useTranslation();
    const guard = useMediaToolGuard();
    const { run } = guard;

    const start = useCallback(
        async (
            action: () => Promise<MediaJob>,
            options: StartJobOptions = {}
        ) => {
            const { requiresTool = true, openJobs = false } = options;
            try {
                const job = (
                    requiresTool ? await run(action) : await action()
                ) as MediaJob;
                toast.add({
                    type: 'info',
                    title: t('view.media_tools.job_started'),
                    actionProps: {
                        children: t('view.media_tools.view_jobs'),
                        onClick: openJobsTab
                    }
                });
                if (openJobs) {
                    openJobsTab();
                }
                return job;
            } catch (error) {
                if (isToolInstallCancelled(error)) {
                    return null;
                }
                if (isBiliLoginRequired(error)) {
                    toast.add({
                        type: 'error',
                        title: t('view.media_tools.error_bili_login_required'),
                        actionProps: {
                            children: t(
                                'view.media_tools.error_bili_open_login'
                            ),
                            onClick: openMiniBili
                        }
                    });
                    return null;
                }
                if (isBiliNoStreamError(error)) {
                    toast.add({
                        type: 'error',
                        title: t('view.media_tools.error_no_stream')
                    });
                    return null;
                }
                if (isWebsiteLoginRequired(error)) {
                    // 后端文案里已经写了「请先登录」，原样透出并给一个去登录的入口。
                    toast.add({
                        type: 'error',
                        title: mediaErrorText(error),
                        actionProps: {
                            children: t('view.freegg_parse.login'),
                            onClick: () => {
                                openHash(MUSIC_PARSE_HASH);
                            }
                        }
                    });
                    return null;
                }
                toast.add({
                    type: 'error',
                    title:
                        mediaErrorText(error) || t('common.error.action_failed')
                });
                return null;
            }
        },
        [run, t]
    );

    return { start, dialog: guard.dialog };
}
