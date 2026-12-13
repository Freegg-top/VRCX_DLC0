import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { formatListingPrice, storeImageUrl } from './storeDisplay';
import { StoreImage } from './StoreImage';
import { listingDaysLeft, type MobileStoreListing } from './storeModel';

/**
 * 货架里的一件商品（桌面 `StoreListingCard` 的触屏版）。
 *
 * - 上半（图片 + 名称 / 副标题 / 价格）整块可点 → 打开商品详情抽屉
 *   （桌面点图片是全屏预览，手机端落到详情抽屉里的大图）；
 * - 下半是购买按钮：已拥有 / 不能购买时禁用（桌面同口径）。
 */
export function StoreListingCard({
    listing,
    nowMs,
    owned,
    canPurchase,
    isPurchasing,
    onOpen,
    onPurchase
}: {
    listing: MobileStoreListing;
    /** 剩余天数按打开时刻计算（渲染期间不读时钟）。 */
    nowMs: number;
    owned: boolean;
    canPurchase: boolean;
    isPurchasing: boolean;
    onOpen: (listing: MobileStoreListing) => void;
    onPurchase: (listing: MobileStoreListing) => void;
}) {
    const { t } = useTranslation('mobile');
    const imageUrl = storeImageUrl(listing.imageUrl, listing.imageId, 256);
    const daysLeft = listingDaysLeft(listing, nowMs);

    return (
        <div className="border-border flex flex-col gap-2 rounded-xl border p-2.5">
            <button
                type="button"
                onClick={() => onOpen(listing)}
                className="mobile-pressable flex flex-col gap-2 text-left"
            >
                <span className="relative block">
                    {daysLeft !== null ? (
                        <span className="absolute top-2 right-2 z-10 rounded-full bg-black/60 px-2 py-0.5 text-[11px] leading-none text-white backdrop-blur-sm">
                            {t('store.days_left', { days: daysLeft })}
                        </span>
                    ) : null}
                    {/* 图片是装饰性的：名称就在它下面，避免读屏重复三遍。 */}
                    <StoreImage
                        src={imageUrl}
                        alt=""
                        className="aspect-square w-full rounded-lg"
                    />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                    <span
                        className="line-clamp-2 text-sm font-medium break-words"
                        title={listing.description || undefined}
                    >
                        {listing.displayName}
                    </span>
                    <span className="text-muted-foreground line-clamp-1 text-xs">
                        {listing.subtitle}
                    </span>
                    <span className="text-muted-foreground line-clamp-1 text-xs tabular-nums">
                        {formatListingPrice(listing, t)}
                    </span>
                </span>
            </button>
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
    );
}
