import { UserIcon, UserXIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import type { FeedRowOutput } from '../../bindings';
import { BottomSheet } from './BottomSheet';
import {
    normalizeFeedText,
    resolveFeedDisplayNameCandidate,
    resolveFeedUserId
} from './feedRowModel';

/**
 * 单行动作面板：查看资料 / 排除此用户（已排除则是取消排除）。
 *
 * 桌面是行右键菜单，手机端只有这块面板；按钮都是整行高度（≥ 48px）。
 */
export function FeedRowActionSheet({
    row,
    excluded,
    onClose,
    onToggleExclude
}: {
    row: FeedRowOutput | null;
    excluded: boolean;
    onClose: () => void;
    onToggleExclude: (userId: string, excluded: boolean) => void;
}) {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const userId = row ? resolveFeedUserId(row) : '';
    const displayName = row
        ? resolveFeedDisplayNameCandidate(row.displayName, userId) ||
          normalizeFeedText(row.displayName)
        : '';

    return (
        <BottomSheet
            open={Boolean(row)}
            title={
                displayName
                    ? `${t('feed.row_actions.title')} · ${displayName}`
                    : t('feed.row_actions.title')
            }
            closeLabel={t('feed.row_actions.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-2 px-2 pt-1">
                <button
                    type="button"
                    disabled={!userId}
                    onClick={() => {
                        if (!userId) {
                            return;
                        }
                        onClose();
                        navigate(`/friend/${encodeURIComponent(userId)}`);
                    }}
                    className="border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-base active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    <UserIcon className="size-5 shrink-0" />
                    <span className="min-w-0 truncate">
                        {t('feed.row_actions.open_profile')}
                    </span>
                </button>
                <button
                    type="button"
                    disabled={!userId}
                    onClick={() => {
                        if (!userId) {
                            return;
                        }
                        onClose();
                        onToggleExclude(userId, !excluded);
                    }}
                    className="border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-base active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    <UserXIcon className="size-5 shrink-0" />
                    <span className="min-w-0 truncate">
                        {excluded
                            ? t('feed.row_actions.unexclude_user')
                            : t('feed.row_actions.exclude_user')}
                    </span>
                </button>
            </div>
        </BottomSheet>
    );
}
