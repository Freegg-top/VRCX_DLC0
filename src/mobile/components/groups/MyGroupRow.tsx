import {
    CrownIcon,
    EyeOffIcon,
    MoreHorizontalIcon,
    UsersIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { MobileAvatar } from '../MobileAvatar';
import { formatGroupCode, type MobileMyGroupRow } from './myGroupsModel';

function privacyLabelKey(privacy: string): string | null {
    if (privacy === 'private') {
        return 'groups.privacy_private';
    }
    if (privacy === 'default') {
        return 'groups.privacy_default';
    }
    return null;
}

/**
 * 已加入群组的一行（我创建的 / 我加入的）。
 *
 * 字段照桌面卡片：头像、名称、短码、成员数；右上角的标记照桌面换成行内图标
 * （所有者皇冠 / 成员可见性），另加桌面卡片没有单独展示的群组隐私。
 * 整行可点进群组详情；右侧「更多」按钮打开行操作面板（两个按钮并列，不嵌套）。
 */
export function MyGroupRow({
    row,
    isOwner,
    onOpen,
    onOpenActions
}: {
    row: MobileMyGroupRow;
    isOwner: boolean;
    onOpen: (groupId: string) => void;
    onOpenActions: (row: MobileMyGroupRow) => void;
}) {
    const { t } = useTranslation('mobile');
    const code = formatGroupCode(row);
    const privacyKey = privacyLabelKey(row.privacy);
    const meta = [
        code,
        t('groups.members', { count: row.memberCount }),
        privacyKey ? t(privacyKey) : ''
    ]
        .filter(Boolean)
        .join(' · ');

    return (
        <div className="flex h-full w-full items-center gap-1 px-3">
            <button
                type="button"
                onClick={() => onOpen(row.groupId)}
                className="mobile-pressable flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-2 text-left"
            >
                <MobileAvatar imageUrl={row.iconUrl} name={row.name} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-base font-medium">
                            {row.name}
                        </span>
                        {isOwner ? (
                            <span
                                className="shrink-0 text-amber-400"
                                title={t('groups.owner')}
                                aria-label={t('groups.owner')}
                            >
                                <CrownIcon
                                    className="size-4"
                                    aria-hidden="true"
                                />
                            </span>
                        ) : null}
                        {row.memberVisibility === 'friends' ? (
                            <span
                                className="text-muted-foreground shrink-0"
                                title={t('groups.visibility_friends')}
                                aria-label={t('groups.visibility_friends')}
                            >
                                <UsersIcon
                                    className="size-4"
                                    aria-hidden="true"
                                />
                            </span>
                        ) : row.memberVisibility === 'hidden' ? (
                            <span
                                className="text-muted-foreground shrink-0"
                                title={t('groups.visibility_hidden')}
                                aria-label={t('groups.visibility_hidden')}
                            >
                                <EyeOffIcon
                                    className="size-4"
                                    aria-hidden="true"
                                />
                            </span>
                        ) : null}
                    </span>
                    <span className="text-muted-foreground truncate text-sm">
                        {meta}
                    </span>
                </span>
            </button>
            <button
                type="button"
                aria-label={t('groups.row_actions')}
                onClick={() => onOpenActions(row)}
                className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
            >
                <MoreHorizontalIcon className="size-5" />
            </button>
        </div>
    );
}
