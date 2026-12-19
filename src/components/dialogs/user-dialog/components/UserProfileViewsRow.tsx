import { useTranslation } from 'react-i18next';

import { formatDateTime, formatRelativeTime } from '@/lib/dateTime';

import { useUserProfileViewStore } from '../userProfileViewState';
import { INFO_DASH, UserDialogInfoRow } from './UserDialogInfoCard';

/**
 * 「浏览次数」行：本地按玩家记的「我打开过这个人的资料页几次」。
 *
 * 记录由 `useUserProfileViewRecord` 在资料页打开时写入（已经含本次打开），
 * 这里只负责展示：
 * - 看自己的资料、还没有记录（读取中 / 记录失败）、计数不可用（NaN / 负数 / 0）时
 *   整行不渲染 —— 不留空行，也不显示「0 次」。
 * - 值后面的灰色小字：第一次看是「首次查看」，之后是「上次 <相对时间>」，
 *   指本次打开之前最近的那一次；首次和上次的精确时间放在行的 tooltip 里。
 */
export function UserProfileViewsRow({
    isCurrentUser,
    userId
}: {
    isCurrentUser: boolean;
    userId: string;
}) {
    const { i18n, t } = useTranslation();
    const entry = useUserProfileViewStore((state) => state.current);
    // 只认当前这个玩家的记录：上一次资料页的残留不会串到别人身上。
    const record =
        entry && entry.userId.trim() === userId.trim() ? entry.record : null;
    // 「上次」= 本次打开之前最近的一次；没有旧记录（第一次看）时用新记录的时间。
    const previousViewedAt =
        (entry && entry.userId.trim() === userId.trim()
            ? entry.previous?.lastViewedAt
            : null) || record?.lastViewedAt;
    const rawCount = Number(record?.viewCount);
    const viewCount = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;

    if (isCurrentUser || !record || viewCount < 1) {
        return null;
    }

    const locale = i18n.resolvedLanguage || i18n.language;
    const datePreferences = {
        appLocale: locale || undefined,
        fallback: INFO_DASH
    };
    const absoluteDateTime = (value: unknown) =>
        formatDateTime(
            value,
            { dateStyle: 'medium', timeStyle: 'medium' },
            datePreferences
        );
    const valueText =
        viewCount === 1
            ? t('dialog.user.info.profile_views_count_one')
            : t('dialog.user.info.profile_views_count', { count: viewCount });
    const hintText =
        viewCount === 1
            ? t('dialog.user.info.profile_views_first')
            : t('dialog.user.info.profile_views_last', {
                  time: formatRelativeTime(previousViewedAt, datePreferences)
              });
    const tooltip = t('dialog.user.info.profile_views_title', {
        first: absoluteDateTime(record.firstViewedAt),
        last: absoluteDateTime(previousViewedAt)
    });

    return (
        <div data-testid="user-profile-views">
            <UserDialogInfoRow
                label={t('dialog.user.info.profile_views')}
                tooltip={tooltip}
            >
                <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="text-content-secondary min-w-0 truncate text-sm leading-snug">
                        {valueText}
                    </span>
                    <span className="text-muted-foreground min-w-0 truncate text-xs leading-snug">
                        {hintText}
                    </span>
                </span>
            </UserDialogInfoRow>
        </div>
    );
}
