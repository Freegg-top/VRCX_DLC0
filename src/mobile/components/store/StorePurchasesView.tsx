import { ReceiptIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { MobileStoreListSlice } from '../../state/mobileStoreStore';
import { SettingsChipGroup } from '../settings/SettingsPrimitives';
import { formatCredits, formatStoreDate, storeImageUrl } from './storeDisplay';
import { StoreImage } from './StoreImage';
import { StoreListShell } from './StoreListShell';
import {
    collectPurchaseTypes,
    selectPurchaseRows,
    type MobileStorePurchaseRow
} from './storeModel';

const ALL_TYPES = 'all';

/**
 * 购买记录（桌面 `PurchaseHistoryDialog` 的「购买记录」页签）。
 *
 * 只列本人的记录、按购买时间倒序；类型筛选（桌面是下拉，手机端是胶囊）只在出现
 * 两种以上类型时出现。
 */
export function StorePurchasesView({
    slice,
    ownerUserId,
    onRetry,
    onShowMore
}: {
    slice: MobileStoreListSlice<MobileStorePurchaseRow>;
    ownerUserId: string;
    onRetry: () => void;
    onShowMore: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [typeFilter, setTypeFilter] = useState(ALL_TYPES);

    const rows = useMemo(
        () => selectPurchaseRows(slice.rows, ownerUserId),
        [ownerUserId, slice.rows]
    );
    const types = useMemo(() => collectPurchaseTypes(rows), [rows]);
    const filtered =
        typeFilter === ALL_TYPES
            ? rows
            : rows.filter((purchase) => purchase.listingType === typeFilter);
    const visible = filtered.slice(0, slice.visibleCount);
    const typeOptions = useMemo(
        () => [
            { value: ALL_TYPES, label: t('store.all_types') },
            ...types.map((type) => ({ value: type, label: type }))
        ],
        [t, types]
    );

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            {types.length > 1 ? (
                <div className="border-border shrink-0 border-b px-3 py-2">
                    <SettingsChipGroup
                        options={typeOptions}
                        value={typeFilter}
                        onChange={setTypeFilter}
                    />
                </div>
            ) : null}
            <StoreListShell
                status={slice.status}
                error={slice.error}
                rowCount={filtered.length}
                emptyIcon={ReceiptIcon}
                emptyTitle={t('store.empty_purchases')}
                errorTitle={t('store.failed_to_load_purchases')}
                onRetry={onRetry}
                hasMore={filtered.length > visible.length}
                onShowMore={onShowMore}
            >
                {visible.map((purchase, index) => (
                    <PurchaseRow
                        key={purchase.purchaseId || `purchase-${index}`}
                        purchase={purchase}
                    />
                ))}
            </StoreListShell>
        </div>
    );
}

function PurchaseRow({ purchase }: { purchase: MobileStorePurchaseRow }) {
    const { t } = useTranslation('mobile');
    const imageUrl = storeImageUrl(undefined, purchase.listingImageId, 128);
    const price = Number(purchase.purchasePrice) || 0;
    const showEndDate =
        Boolean(purchase.purchaseEndDate) &&
        purchase.listingType !== 'permanent';
    const inactive = purchase.purchaseActive === false;

    return (
        <li className="flex items-center gap-3 px-3 py-2.5">
            <StoreImage
                src={imageUrl}
                alt=""
                className="size-12 shrink-0 rounded-md"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-1.5">
                    <span
                        className={cn(
                            'min-w-0 truncate text-sm font-medium',
                            inactive && 'text-muted-foreground'
                        )}
                    >
                        {purchase.listingDisplayName || purchase.listingId}
                    </span>
                    {purchase.isGift ? (
                        <span className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                            {t('store.gift')}
                        </span>
                    ) : null}
                    {inactive ? (
                        <span className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                            {t('store.inactive')}
                        </span>
                    ) : null}
                </div>
                <span className="text-muted-foreground truncate text-xs">
                    {[
                        purchase.listingType,
                        purchase.sellerDisplayName
                            ? t('store.seller', {
                                  name: purchase.sellerDisplayName
                              })
                            : ''
                    ]
                        .filter(Boolean)
                        .join(' · ')}
                </span>
                <span className="text-muted-foreground/80 truncate text-xs tabular-nums">
                    {formatStoreDate(purchase.purchaseDate)}
                    {showEndDate
                        ? ` · ${t('store.ends', {
                              date: formatStoreDate(purchase.purchaseEndDate)
                          })}`
                        : ''}
                </span>
            </div>
            <span className="shrink-0 text-sm font-medium tabular-nums">
                {price > 0 ? formatCredits(price) : t('store.free')}
            </span>
        </li>
    );
}
