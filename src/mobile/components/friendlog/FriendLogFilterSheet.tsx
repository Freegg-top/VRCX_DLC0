import { XIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type {
    MobileFriendLogFilters,
    MobileFriendLogTargetUser
} from '../../state/mobileFriendLogStore';
import { BottomSheet } from '../feed/BottomSheet';
import { MOBILE_FRIEND_LOG_TYPE_GROUPS } from './friendLogRowModel';

/**
 * 筛选抽屉：类型（多选）/ 目标用户 / 关键词 / 日期区间。
 *
 * 桌面是工具栏上的一排下拉 + 搜索框 + 日期范围选择器；手机端全部收进这块
 * 底部面板，点「应用筛选」才发查询（草稿期间不发命令）。
 */
export function FriendLogFilterSheet({
    open,
    filters,
    onApply,
    onClear,
    onClose
}: {
    open: boolean;
    filters: MobileFriendLogFilters;
    onApply: (filters: MobileFriendLogFilters) => void;
    onClear: () => void;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [selectedTypes, setSelectedTypes] = useState<string[]>(
        filters.selectedTypes
    );
    const [targetUser, setTargetUser] =
        useState<MobileFriendLogTargetUser | null>(filters.targetUser);
    const [searchQuery, setSearchQuery] = useState(filters.searchQuery);
    const [dateFrom, setDateFrom] = useState(filters.dateFrom);
    const [dateTo, setDateTo] = useState(filters.dateTo);

    // 每次打开都从已生效的筛选重新起草（面板关闭期间的改动不带进来）。
    useEffect(() => {
        if (!open) {
            return;
        }
        setSelectedTypes(filters.selectedTypes);
        setTargetUser(filters.targetUser);
        setSearchQuery(filters.searchQuery);
        setDateFrom(filters.dateFrom);
        setDateTo(filters.dateTo);
    }, [filters, open]);

    const toggleType = (type: string) => {
        setSelectedTypes((current) =>
            current.includes(type)
                ? current.filter((entry) => entry !== type)
                : [...current, type]
        );
    };

    return (
        <BottomSheet
            open={open}
            title={t('friendlog.filter.title')}
            closeLabel={t('friendlog.filter.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pt-1">
                {targetUser ? (
                    <div className="flex flex-col gap-1.5">
                        <span className="text-muted-foreground text-xs">
                            {t('friendlog.target_user', {
                                name: targetUser.name || targetUser.id
                            })}
                        </span>
                        <button
                            type="button"
                            aria-label={t('friendlog.target_user_clear')}
                            onClick={() => setTargetUser(null)}
                            className="border-border flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 text-left text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            <span className="min-w-0 truncate">
                                {targetUser.name || targetUser.id}
                            </span>
                            <XIcon className="size-4 shrink-0" />
                        </button>
                    </div>
                ) : null}

                <div className="flex flex-col gap-2">
                    <span className="text-muted-foreground text-xs">
                        {t('friendlog.filter.types')}
                    </span>
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            aria-pressed={!selectedTypes.length}
                            onClick={() => setSelectedTypes([])}
                            className={cn(
                                'min-h-11 rounded-full border px-4 text-sm',
                                !selectedTypes.length
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border text-foreground'
                            )}
                        >
                            {t('friendlog.filter.types_all')}
                        </button>
                    </div>
                    {MOBILE_FRIEND_LOG_TYPE_GROUPS.map((group) => (
                        <div
                            key={group.labelKey}
                            className="flex flex-col gap-1.5"
                        >
                            <span className="text-muted-foreground text-xs">
                                {t(group.labelKey)}
                            </span>
                            <div className="flex flex-wrap gap-2">
                                {group.types.map((type) => {
                                    const active = selectedTypes.includes(type);
                                    return (
                                        <button
                                            key={type}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => toggleType(type)}
                                            className={cn(
                                                'min-h-11 rounded-full border px-4 text-sm',
                                                active
                                                    ? 'border-primary bg-primary text-primary-foreground'
                                                    : 'border-border text-foreground'
                                            )}
                                        >
                                            {t(`friendlog.type.${type}`)}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>

                <label className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground text-xs">
                        {t('friendlog.filter.search')}
                    </span>
                    <input
                        type="search"
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        placeholder={t('friendlog.filter.search_placeholder')}
                        aria-label={t('friendlog.filter.search')}
                        className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-xl border px-3 text-base outline-none focus-visible:ring-3"
                    />
                </label>

                <div className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground text-xs">
                        {t('friendlog.filter.date_range')}
                    </span>
                    <div className="flex items-center gap-2">
                        <input
                            type="date"
                            value={dateFrom}
                            onChange={(event) =>
                                setDateFrom(event.target.value)
                            }
                            aria-label={t('friendlog.filter.date_from')}
                            className="border-input bg-background focus-visible:border-ring focus-visible:ring-ring/40 h-11 min-w-0 flex-1 rounded-xl border px-3 text-base outline-none focus-visible:ring-3"
                        />
                        <span className="text-muted-foreground shrink-0">
                            –
                        </span>
                        <input
                            type="date"
                            value={dateTo}
                            onChange={(event) => setDateTo(event.target.value)}
                            aria-label={t('friendlog.filter.date_to')}
                            className="border-input bg-background focus-visible:border-ring focus-visible:ring-ring/40 h-11 min-w-0 flex-1 rounded-xl border px-3 text-base outline-none focus-visible:ring-3"
                        />
                    </div>
                    <span className="text-muted-foreground text-xs leading-relaxed">
                        {t('friendlog.filter.date_hint')}
                    </span>
                </div>

                <div className="flex items-center gap-2 pb-2">
                    <button
                        type="button"
                        onClick={() => {
                            onClear();
                            onClose();
                        }}
                        className="border-border min-h-12 flex-1 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('friendlog.filter.clear')}
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            onApply({
                                selectedTypes,
                                targetUser,
                                searchQuery,
                                dateFrom,
                                dateTo
                            });
                            onClose();
                        }}
                        className="bg-primary text-primary-foreground min-h-12 flex-1 rounded-full px-4 text-sm font-medium"
                    >
                        {t('friendlog.filter.apply')}
                    </button>
                </div>
            </div>
        </BottomSheet>
    );
}
