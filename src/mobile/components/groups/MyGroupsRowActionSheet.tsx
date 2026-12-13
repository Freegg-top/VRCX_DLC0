import { CheckIcon, LogOutIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { GroupMemberVisibility } from '../../bindings';
import { BottomSheet } from '../feed/BottomSheet';
import type { MobileMyGroupRow } from './myGroupsModel';

const VISIBILITY_OPTIONS: readonly GroupMemberVisibility[] = [
    'visible',
    'friends',
    'hidden'
];

const VISIBILITY_LABEL_KEYS: Record<GroupMemberVisibility, string> = {
    visible: 'groups.visibility_visible',
    friends: 'groups.visibility_friends',
    hidden: 'groups.visibility_hidden'
};

/**
 * 已加入群组的行操作面板（桌面卡片右上角菜单的触屏版）。
 *
 * 成员可见性三项 + 退出群组；所有者不能退出（桌面同口径，入口直接不画）。
 */
export function MyGroupsRowActionSheet({
    row,
    isOwner,
    busy,
    onClose,
    onSetVisibility,
    onLeave
}: {
    row: MobileMyGroupRow | null;
    isOwner: boolean;
    busy: boolean;
    onClose: () => void;
    onSetVisibility: (
        row: MobileMyGroupRow,
        visibility: GroupMemberVisibility
    ) => void;
    onLeave: (row: MobileMyGroupRow) => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <BottomSheet
            open={Boolean(row)}
            title={row?.name ?? ''}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            {row ? (
                <div className="flex flex-col gap-1 px-2 pb-2">
                    <p className="text-muted-foreground px-2 py-1 text-xs font-medium">
                        {t('groups.set_visibility')}
                    </p>
                    {VISIBILITY_OPTIONS.map((option) => {
                        const current = option === row.memberVisibility;
                        return (
                            <button
                                key={option}
                                type="button"
                                aria-pressed={current}
                                disabled={busy || current}
                                onClick={() => onSetVisibility(row, option)}
                                className={cn(
                                    'flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 text-left text-sm disabled:opacity-50',
                                    current
                                        ? 'bg-[var(--state-selected-surface)]'
                                        : 'active:bg-[var(--state-pressed-surface)]'
                                )}
                            >
                                <span>{t(VISIBILITY_LABEL_KEYS[option])}</span>
                                {current ? (
                                    <CheckIcon
                                        className="size-4 shrink-0"
                                        aria-hidden="true"
                                    />
                                ) : null}
                            </button>
                        );
                    })}
                    {isOwner ? null : (
                        <>
                            <span className="bg-border my-1 h-px" />
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => onLeave(row)}
                                className="text-destructive flex min-h-11 items-center gap-2 rounded-xl px-3 text-left text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                            >
                                <LogOutIcon
                                    className="size-4 shrink-0"
                                    aria-hidden="true"
                                />
                                {t('groups.leave')}
                            </button>
                        </>
                    )}
                </div>
            ) : null}
        </BottomSheet>
    );
}
