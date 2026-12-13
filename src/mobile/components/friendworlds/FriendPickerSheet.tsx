import { CheckIcon, SearchIcon, XIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { BottomSheet } from '../feed/BottomSheet';
import { MobileAvatar } from '../MobileAvatar';
import { VirtualRowList } from '../VirtualRowList';

/**
 * 好友选择面板（好友的世界 / 共同好友两页共用）。
 *
 * 桌面用的是带搜索的 `FriendPicker` 下拉；手机上没有下拉，落到这块底部面板：
 * 搜索框 + 虚拟滚动列表（名册动辄上千行，只渲染视口附近的行）。
 * 标题 / 搜索框 / 空态文案由调用方传（两页各用自己域里的键）。
 */

/** 行高（px）：头像 36 + 上下留白，≥ 44px 触控目标。 */
export const FRIEND_PICKER_ROW_HEIGHT = 60;

export type FriendPickerOption = {
    userId: string;
    label: string;
    iconUrl: string;
    /** 右侧小字（例如共同好友数量）；没有就不显示。 */
    meta?: string;
};

export function FriendPickerSheet({
    open,
    title,
    searchPlaceholder,
    emptyText,
    noMatchText,
    options,
    selectedUserId,
    onSelect,
    onClose
}: {
    open: boolean;
    title: string;
    searchPlaceholder: string;
    emptyText: string;
    noMatchText: string;
    options: readonly FriendPickerOption[];
    selectedUserId: string;
    onSelect: (userId: string) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [query, setQuery] = useState('');

    const rows = useMemo(() => {
        if (!open) {
            return [];
        }
        const normalizedQuery = query.trim().toLowerCase();
        if (!normalizedQuery) {
            return options;
        }
        return options.filter(
            (option) =>
                option.label.toLowerCase().includes(normalizedQuery) ||
                option.userId.toLowerCase().includes(normalizedQuery)
        );
    }, [open, options, query]);

    return (
        <BottomSheet
            open={open}
            title={title}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex min-h-0 flex-1 flex-col gap-2 px-2">
                <div className="relative flex items-center">
                    <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3 size-4" />
                    <input
                        type="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={searchPlaceholder}
                        aria-label={searchPlaceholder}
                        className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-full border pr-12 pl-9 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {query ? (
                        <button
                            type="button"
                            aria-label={t('common.close')}
                            onClick={() => setQuery('')}
                            className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                        >
                            <XIcon className="size-4" />
                        </button>
                    ) : null}
                </div>

                {/*
                 * 列表必须有一个确定的高度上限：虚拟滚动按视口高度决定渲染哪些行，
                 * 高度跟着内容长（1500 个好友 = 90000px）就等于全量渲染。
                 */}
                <div className="flex max-h-[55vh] min-h-0 flex-col">
                    <VirtualRowList
                        rows={rows}
                        getRowHeight={() => FRIEND_PICKER_ROW_HEIGHT}
                        getRowKey={(row) => row.userId}
                        ariaLabel={title}
                        renderRow={(row) => (
                            <button
                                type="button"
                                aria-pressed={row.userId === selectedUserId}
                                onClick={() => {
                                    onSelect(row.userId);
                                    onClose();
                                }}
                                className={cn(
                                    'mobile-pressable flex h-full w-full items-center gap-3 rounded-xl px-2 text-left',
                                    row.userId === selectedUserId &&
                                        'bg-[var(--state-selected-surface)]'
                                )}
                            >
                                <MobileAvatar
                                    imageUrl={row.iconUrl}
                                    name={row.label}
                                    className="size-9 [&_img]:size-full"
                                />
                                <span className="flex min-w-0 flex-1 flex-col">
                                    <span className="truncate text-sm font-medium">
                                        {row.label}
                                    </span>
                                    {row.meta ? (
                                        <span className="text-muted-foreground truncate text-xs">
                                            {row.meta}
                                        </span>
                                    ) : null}
                                </span>
                                {row.userId === selectedUserId ? (
                                    <CheckIcon className="text-primary size-4 shrink-0" />
                                ) : null}
                            </button>
                        )}
                        emptyState={
                            <p className="text-muted-foreground px-2 py-6 text-center text-sm">
                                {query.trim() ? noMatchText : emptyText}
                            </p>
                        }
                    />
                </div>
            </div>
        </BottomSheet>
    );
}
