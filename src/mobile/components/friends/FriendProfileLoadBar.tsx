import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    cancelMobileFriendProfileLoad,
    retryMobileFriendProfileLoad
} from '../../runtime/mobileFriendProfileController';
import { useMobileFriendProfileLoadStore } from '../../state/mobileFriendProfileLoadStore';
import { SettingsFailure } from '../settings/SettingsPrimitives';

/**
 * 好友资料补全状态条。
 *
 * - 运行中：显示 `friendProfileLoadStatus` 的进度 + 取消入口；
 * - 启动失败（自动重试用尽）：一行「重试」，不会把好友列表打成错误页；
 * - 后端只补 `date_joined` 为空的好友（拉过的不再请求），并发与限流都在后端；
 *   单个好友失败只会让那一行继续用占位头像。
 */
export function FriendProfileLoadBar() {
    const { t } = useTranslation('mobile');
    const { status, processed, total } = useRuntimeStore(
        useShallow((state) => ({
            status: state.friendProfileLoad.status,
            processed: state.friendProfileLoad.processedFriends,
            total: state.friendProfileLoad.totalFriends
        }))
    );
    const startFailed = useMobileFriendProfileLoadStore(
        (state) => state.startFailed
    );
    const lastError = useMobileFriendProfileLoadStore(
        (state) => state.lastError
    );

    const running = status === 'running' || status === 'cancelling';
    if (!running && !startFailed) {
        return null;
    }

    if (!running) {
        return (
            <div className="border-border flex min-h-11 shrink-0 items-center gap-3 border-b px-4">
                <div className="min-w-0 flex-1">
                    <SettingsFailure
                        message={t('friends.profile_load_failed')}
                        detail={lastError}
                    />
                </div>
                <button
                    type="button"
                    onClick={() => retryMobileFriendProfileLoad()}
                    className="text-foreground flex min-h-11 shrink-0 items-center px-2 text-sm"
                >
                    {t('friends.profile_load_retry')}
                </button>
            </div>
        );
    }

    const cancelling = status === 'cancelling';
    const percent = total
        ? Math.min(100, Math.round((processed / total) * 100))
        : 0;

    return (
        <div className="border-border flex min-h-11 shrink-0 items-center gap-3 border-b px-4">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-muted-foreground truncate text-xs">
                    {cancelling
                        ? t('friends.profile_load_cancelling')
                        : t('friends.profile_load_running', {
                              processed,
                              total
                          })}
                </span>
                <span className="bg-muted block h-1 w-full overflow-hidden rounded-full">
                    <span
                        className="bg-primary block h-full rounded-full transition-[width]"
                        style={{ width: `${percent}%` }}
                    />
                </span>
            </div>
            <button
                type="button"
                disabled={cancelling}
                onClick={() => void cancelMobileFriendProfileLoad()}
                className="text-muted-foreground hover:text-foreground flex min-h-11 shrink-0 items-center px-2 text-sm disabled:opacity-50"
            >
                {t('friends.profile_load_cancel')}
            </button>
        </div>
    );
}
