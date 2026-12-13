import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { BottomSheet } from '../feed/BottomSheet';
import { formatListingPrice, storeImageUrl } from './storeDisplay';
import { StoreImage } from './StoreImage';
import { listingDaysLeft, type MobileStoreListing } from './storeModel';

/**
 * 商品详情抽屉（桌面点图片是全屏预览；手机端落到这张底部抽屉里的大图 + 全文描述）。
 *
 * 购买按钮与卡片同一套判定：已拥有 / 不能购买（余额不足、VRC+ 未知、正在购买）时禁用。
 */
export function StoreListingSheet({
    listing,
    nowMs,
    owned,
    canPurchase,
    isPurchasing,
    onClose,
    onPurchase
}: {
    listing: MobileStoreListing | null;
    nowMs: number;
    owned: boolean;
    canPurchase: boolean;
    isPurchasing: boolean;
    onClose: () => void;
    onPurchase: (listing: MobileStoreListing) => void;
}) {
    const { t } = useTranslation('mobile');

    if (!listing) {
        return null;
    }

    const imageUrl = storeImageUrl(listing.imageUrl, listing.imageId, 512);
    const daysLeft = listingDaysLeft(listing, nowMs);

    return (
        <BottomSheet
            open
            title={t('store.detail_title')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-3 px-2 pt-1">
                <StoreImage
                    src={imageUrl}
                    alt={listing.displayName}
                    className="aspect-square w-full rounded-xl"
                />
                <div className="flex flex-col gap-1">
                    <h3 className="text-base font-semibold break-words">
                        {listing.displayName}
                    </h3>
                    {listing.subtitle ? (
                        <p className="text-muted-foreground text-sm">
                            {listing.subtitle}
                        </p>
                    ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium tabular-nums">
                        {formatListingPrice(listing, t)}
                    </span>
                    {daysLeft !== null ? (
                        <span className="border-border text-muted-foreground rounded-full border px-2 py-0.5 text-xs">
                            {t('store.days_left', { days: daysLeft })}
                        </span>
                    ) : null}
                    {owned ? (
                        <span className="border-border text-muted-foreground rounded-full border px-2 py-0.5 text-xs">
                            {t('store.owned')}
                        </span>
                    ) : null}
                </div>
                {listing.description ? (
                    <p className="text-muted-foreground text-sm leading-relaxed break-words whitespace-pre-line">
                        {listing.description}
                    </p>
                ) : null}
                <Button
                    type="button"
                    variant="outline"
                    disabled={owned || !canPurchase}
                    onClick={() => onPurchase(listing)}
                    className="h-11 w-full rounded-xl"
                >
                    {isPurchasing ? (
                        <Spinner className="size-4" aria-hidden="true" />
                    ) : null}
                    {owned ? t('store.owned') : t('store.buy')}
                </Button>
            </div>
        </BottomSheet>
    );
}
