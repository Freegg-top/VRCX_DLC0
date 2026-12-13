import { storeImageUrl } from './storeDisplay';
import { StoreImage } from './StoreImage';
import { StoreListingCard } from './StoreListingCard';
import {
    canPurchaseListing,
    isListingOwned,
    type MobileOwnedEconomyIds,
    type MobileStoreListing,
    type MobileStoreShelf,
    type MobileVrcPlusStatus
} from './storeModel';

/**
 * 一个货架（桌面 `StoreShelfSection` 的触屏版）。
 *
 * banner / logo / 图标的选择逐字照桌面：
 * - 有 `shelfClientBannerImageId`（或 `shelfBackgroundImageId`）→ banner，叠 logo（仅在没有
 *   client banner 时才有 logo）；
 * - 没有 banner → 标题行 + 图标；
 * - 描述单独一行；listing 两列卡片。
 */
export function StoreShelfSection({
    shelf,
    nowMs,
    owned,
    balance,
    vrcPlus,
    purchasingListingId,
    onOpenListing,
    onPurchase
}: {
    shelf: MobileStoreShelf;
    nowMs: number;
    owned: MobileOwnedEconomyIds;
    balance: number | null;
    /** `null` = 未知（副号资料未返回）：`canPurchaseListing` 一律 false。 */
    vrcPlus: MobileVrcPlusStatus;
    purchasingListingId: string;
    onOpenListing: (listing: MobileStoreListing) => void;
    onPurchase: (listing: MobileStoreListing) => void;
}) {
    const bannerUrl = storeImageUrl(undefined, shelf.bannerImageId, 1024);
    const logoUrl = storeImageUrl(undefined, shelf.logoImageId, 512);
    const iconUrl = storeImageUrl(undefined, shelf.iconImageId, 128);

    return (
        <section className="mb-6 last:mb-0">
            {shelf.bannerImageId ? (
                <div className="border-border relative mb-3 overflow-hidden rounded-xl border">
                    <StoreImage
                        src={bannerUrl}
                        alt=""
                        className="h-40 w-full"
                        imageClassName="object-cover"
                    />
                    {shelf.logoImageId ? (
                        <img
                            src={logoUrl}
                            alt=""
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="pointer-events-none absolute top-2 left-3 h-[calc(100%-4rem)] max-w-[50%] object-contain object-left drop-shadow-lg"
                        />
                    ) : null}
                    {shelf.shelfTitle ? (
                        <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-linear-to-t from-black/80 to-transparent p-3 pt-10 text-base font-semibold text-white">
                            {shelf.iconImageId ? (
                                <img
                                    src={iconUrl}
                                    alt=""
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="size-8 rounded object-contain drop-shadow"
                                />
                            ) : null}
                            <span className="drop-shadow">
                                {shelf.shelfTitle}
                            </span>
                        </div>
                    ) : null}
                </div>
            ) : shelf.shelfTitle ? (
                <div className="mb-2 flex items-center gap-2 font-medium">
                    {shelf.iconImageId ? (
                        <img
                            src={iconUrl}
                            alt=""
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="size-6 rounded object-contain"
                        />
                    ) : null}
                    <span>{shelf.shelfTitle}</span>
                </div>
            ) : null}
            {shelf.shelfDescription ? (
                <p className="text-muted-foreground mb-2 text-sm leading-relaxed">
                    {shelf.shelfDescription}
                </p>
            ) : null}
            {shelf.listings.length > 0 ? (
                <div className="grid grid-cols-2 gap-2.5">
                    {shelf.listings.map((listing) => (
                        <StoreListingCard
                            key={listing.id}
                            listing={listing}
                            nowMs={nowMs}
                            owned={isListingOwned(listing, owned)}
                            canPurchase={canPurchaseListing({
                                listing,
                                purchasingListingId,
                                balance,
                                vrcPlus
                            })}
                            isPurchasing={purchasingListingId === listing.id}
                            onOpen={onOpenListing}
                            onPurchase={onPurchase}
                        />
                    ))}
                </div>
            ) : null}
        </section>
    );
}
