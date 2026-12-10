import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { FriendNetworkResultUser } from '@/features/charts/friend-network/friendNetworkCloud';
import { Button } from '@/ui/shadcn/button';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';

import { FriendNetworkResultRow } from './FriendNetworkResultRow';

export function FriendNetworkResults({
    metLoaded,
    onPageChange,
    onPageSizeChange,
    page,
    rows,
    selectedFriendId,
    selectedFriendName,
    totalCount,
    cloudPredictionCount = 0,
    cloudLoading = false
}: {
    metLoaded: boolean;
    onPageChange: (page: number) => void;
    onPageSizeChange: (pageSize: number) => void;
    page: { num: number; size: number; sizes: number[]; total: number };
    rows: FriendNetworkResultUser[];
    selectedFriendId: string;
    selectedFriendName: string;
    totalCount: number;
    /** 本次查询里云端预测行的总数（0 = 没有云端来源）。 */
    cloudPredictionCount?: number;
    cloudLoading?: boolean;
}) {
    const { t } = useTranslation();

    if (!metLoaded) {
        return (
            <p className="text-muted-foreground text-sm">
                {t('friend_network.met_need_pool')}
            </p>
        );
    }
    if (!selectedFriendId) {
        return (
            <p className="text-muted-foreground text-sm">
                {t('friend_network.select_hint')}
            </p>
        );
    }

    const hasCloudRows = cloudPredictionCount > 0;
    // 分页可能把两类行切到不同页：只在当前页第一次出现云端行时插入分隔标题。
    const firstCloudIndex = rows.findIndex((row) => row.source === 'cloud');

    return (
        <>
            <span className="text-sm">
                {t(
                    hasCloudRows
                        ? 'friend_network.metfof_summary'
                        : 'friend_network.metfof_summary_local',
                    {
                        name: selectedFriendName,
                        total: totalCount
                    }
                )}
            </span>
            {hasCloudRows ? (
                <p className="text-muted-foreground text-xs">
                    {t('friend_network.cloud_predict_note')}
                </p>
            ) : null}
            {cloudLoading && !hasCloudRows ? (
                <p className="text-muted-foreground text-xs">
                    {t('common.loading')}
                </p>
            ) : null}
            {rows.length === 0 ? (
                <p className="text-muted-foreground py-2 text-center text-sm">
                    {t('friend_network.metfof_empty')}
                </p>
            ) : (
                <div role="list" className="flex flex-col gap-2">
                    {rows.map((user, index) => (
                        <div key={user.userId} className="flex flex-col gap-2">
                            {index === firstCloudIndex ? (
                                <p className="text-muted-foreground pt-1 text-xs font-medium">
                                    {t('friend_network.cloud_predict_badge')}
                                </p>
                            ) : null}
                            <FriendNetworkResultRow user={user} />
                        </div>
                    ))}
                </div>
            )}
            {totalCount > 0 ? (
                <div className="mt-1 flex w-full flex-wrap items-center justify-end gap-2">
                    <span className="text-muted-foreground text-xs">
                        {t('friend_network.page_size')}
                    </span>
                    <Select<string>
                        value={String(page.size)}
                        onValueChange={(value) => {
                            if (value) {
                                onPageSizeChange(Number(value));
                            }
                        }}
                    >
                        <SelectTrigger
                            size="sm"
                            aria-label={t('friend_network.page_size')}
                            title={t('friend_network.page_size')}
                            className="w-auto"
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="end">
                            <SelectGroup>
                                {page.sizes.map((size) => (
                                    <SelectItem key={size} value={String(size)}>
                                        {size}
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                    <span className="text-muted-foreground text-xs tabular-nums">
                        {t('friend_network.page_info', {
                            page: page.num,
                            total: page.total
                        })}
                    </span>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('table.pagination.previous')}
                        title={t('table.pagination.previous')}
                        disabled={page.num <= 1}
                        onClick={() => onPageChange(page.num - 1)}
                    >
                        <ChevronLeftIcon />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('table.pagination.next')}
                        title={t('table.pagination.next')}
                        disabled={page.num >= page.total}
                        onClick={() => onPageChange(page.num + 1)}
                    >
                        <ChevronRightIcon />
                    </Button>
                </div>
            ) : null}
        </>
    );
}
