import { CheckIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { BottomSheet } from '../feed/BottomSheet';
import {
    MOBILE_MY_AVATARS_SORT_OPTIONS,
    type MobileMyAvatarsSortId
} from './myAvatarsModel';

/** 排序档位的展示文案（与桌面网格排序下拉的四档一一对应）。 */
export function useMobileMyAvatarsSortLabel() {
    const { t } = useTranslation('mobile');
    return (sortId: MobileMyAvatarsSortId) => {
        switch (sortId) {
            case 'name':
                return t('avatars.sort_name');
            case 'timeSpent':
                return t('avatars.sort_time_spent');
            case 'created_at':
                return t('avatars.sort_created_at');
            case 'updated_at':
            default:
                return t('avatars.sort_updated_at');
        }
    };
}

/** 我的模型排序面板（桌面网格排序下拉的手机版）。 */
export function MyAvatarsSortSheet({
    open,
    value,
    onChange,
    onClose
}: {
    open: boolean;
    value: MobileMyAvatarsSortId;
    onChange: (value: MobileMyAvatarsSortId) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const label = useMobileMyAvatarsSortLabel();

    return (
        <BottomSheet
            open={open}
            title={t('avatars.sort_title')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-2 px-2 pb-2">
                {MOBILE_MY_AVATARS_SORT_OPTIONS.map((option) => (
                    <button
                        key={option.id}
                        type="button"
                        aria-pressed={value === option.id}
                        onClick={() => {
                            onChange(option.id);
                            onClose();
                        }}
                        className={cn(
                            'mobile-pressable border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-base',
                            value === option.id &&
                                'bg-[var(--state-selected-surface)]'
                        )}
                    >
                        <span className="min-w-0 flex-1 truncate">
                            {label(option.id)}
                        </span>
                        {value === option.id ? (
                            <CheckIcon className="text-primary size-4 shrink-0" />
                        ) : null}
                    </button>
                ))}
            </div>
        </BottomSheet>
    );
}
