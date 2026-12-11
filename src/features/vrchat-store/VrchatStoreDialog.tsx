import type { TFunction } from 'i18next';
import { ImageIcon, RefreshCwIcon, StoreIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import {
    economyImageUrl,
    formatCredits
} from '@/components/economy/economyDisplay';
import { EmptyState, LoadingState } from '@/components/layout/PageScaffold';
import { ToolbarSearch } from '@/components/layout/ToolbarControls';
import { FadeInImage } from '@/components/media/FadeInImage';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { useModalStore } from '@/state/modalStore';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Spinner } from '@/ui/shadcn/spinner';

import { useVrchatStore } from './useVrchatStore';
import { useVrchatStoreAccount } from './useVrchatStoreAccount';
import { STORE_I18N } from './vrchatStoreConstants';
import {
    canPurchaseListing,
    filterStoreShelves,
    isListingOwned,
    listingDaysLeft,
    type OwnedEconomyIds,
    type StoreListing,
    type StoreShelf,
    type VrcPlusStatus
} from './vrchatStoreModel';

/**
 * VRChat 商城（旧版 `views/Tools/VRChatStore.vue`）。
 *
 * 机制逐条保留：三家店货架合并、`active` 过滤、banner / logo 选择、
 * `replaceBioSymbols`、搜索过滤、listings 网格、剩余天数角标、点击图片全屏预览、
 * 已拥有判定、余额显示、购买前确认、成功 toast、购买后刷新余额 + 购买记录、
 * 刷新按钮、空态 / 失败态。
 *
 * 多账号：账号维度页面 —— 聚合态整窗禁用（`AccountBoundPageGate`），
 * 聚焦态以聚焦账号身份读写（`resolveActingUserId()`）。
 */
export function VrchatStoreDialog({
    open,
    onOpenChange
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-4xl">
                {open ? <VrchatStoreDialogBody /> : null}
            </DialogContent>
        </Dialog>
    );
}

function VrchatStoreDialogBody() {
    const { t } = useTranslation();

    return (
        <>
            <DialogHeader>
                <DialogTitle>
                    {t(`${STORE_I18N}.vrchat_store`, {
                        defaultValue: 'VRChat Store'
                    })}
                </DialogTitle>
                <DialogDescription>
                    {t(`${STORE_I18N}.vrchat_store_description`, {
                        defaultValue:
                            'Browse the official VRChat store and buy items with your VRC Credits.'
                    })}
                </DialogDescription>
            </DialogHeader>
            <AccountBoundPageGate className="min-h-72 flex-1">
                <VrchatStoreContent />
            </AccountBoundPageGate>
        </>
    );
}

function VrchatStoreContent() {
    const { t } = useTranslation();
    const account = useVrchatStoreAccount();
    const store = useVrchatStore(account);
    const { locked } = useAccountBoundActionLock();
    const [searchText, setSearchText] = useState('');
    // 剩余天数按打开时刻计算（渲染期间不读时钟）。
    const [nowMs] = useState(() => Date.now());
    const filteredShelves = useMemo(
        () => filterStoreShelves(store.shelves, searchText),
        [searchText, store.shelves]
    );

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex shrink-0 items-center justify-end gap-2">
                <ToolbarSearch
                    value={searchText}
                    onValueChange={setSearchText}
                    placeholder={t(`${STORE_I18N}.search_placeholder`, {
                        defaultValue: 'Search store'
                    })}
                    className="w-40 sm:w-56"
                />
                {store.balance !== null ? (
                    <span className="text-muted-foreground text-sm tabular-nums">
                        {t(`${STORE_I18N}.credits`, {
                            credits: store.balance.toLocaleString(),
                            defaultValue: '{credits}V'
                        })}
                    </span>
                ) : null}
                <HintTooltip
                    label={t(`${STORE_I18N}.refresh_tooltip`, {
                        defaultValue: 'Refresh store'
                    })}
                >
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="rounded-full"
                        disabled={store.isLoading}
                        onClick={store.refresh}
                    >
                        {store.isLoading ? <Spinner /> : <RefreshCwIcon />}
                    </Button>
                </HintTooltip>
            </div>
            {store.error && store.shelves.length > 0 ? (
                <p className="text-destructive shrink-0 text-xs">
                    {userFacingErrorMessage(store.error)}
                </p>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto">
                {store.isLoading && filteredShelves.length === 0 ? (
                    <LoadingState variant="panel" />
                ) : store.error && store.shelves.length === 0 ? (
                    <EmptyState
                        variant="panel"
                        icon={StoreIcon}
                        title={t(`${STORE_I18N}.failed_to_load`, {
                            defaultValue: "Couldn't load the store"
                        })}
                        description={userFacingErrorMessage(store.error)}
                    />
                ) : filteredShelves.length === 0 ? (
                    <EmptyState
                        variant="panel"
                        icon={StoreIcon}
                        title={t(`${STORE_I18N}.empty`, {
                            defaultValue: 'Nothing for sale here'
                        })}
                    />
                ) : (
                    filteredShelves.map((shelf, index) => (
                        <StoreShelfSection
                            key={`${shelf.id}-${index}`}
                            shelf={shelf}
                            nowMs={nowMs}
                            locked={locked}
                            owned={store.owned}
                            balance={store.balance}
                            vrcPlus={store.vrcPlus}
                            purchasingListingId={store.purchasingListingId}
                            onPurchase={store.purchase}
                        />
                    ))
                )}
            </div>
        </div>
    );
}

function StoreShelfSection({
    shelf,
    nowMs,
    locked,
    owned,
    balance,
    vrcPlus,
    purchasingListingId,
    onPurchase
}: {
    shelf: StoreShelf;
    nowMs: number;
    locked: boolean;
    owned: OwnedEconomyIds;
    balance: number | null;
    /** `null` = 未知（副号资料未返回）：`canPurchaseListing` 一律 false。 */
    vrcPlus: VrcPlusStatus;
    purchasingListingId: string;
    onPurchase: (listing: StoreListing) => void;
}) {
    const bannerUrl = economyImageUrl(undefined, shelf.bannerImageId, 1024);
    const logoUrl = economyImageUrl(undefined, shelf.logoImageId, 512);
    const iconUrl = economyImageUrl(undefined, shelf.iconImageId, 128);

    return (
        <section className="mb-6 last:mb-0">
            {shelf.bannerImageId ? (
                <div className="relative mb-3 overflow-hidden rounded-lg">
                    <FadeInImage
                        src={bannerUrl}
                        alt=""
                        loading="lazy"
                        className="max-h-60 w-full object-cover"
                    />
                    {shelf.logoImageId ? (
                        <img
                            src={logoUrl}
                            alt=""
                            loading="lazy"
                            className="absolute top-2 left-4 h-[calc(100%-4rem)] max-w-[50%] object-contain object-left drop-shadow-lg"
                        />
                    ) : null}
                    {shelf.shelfTitle ? (
                        <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-linear-to-t from-black/80 to-transparent p-4 pt-12 text-lg font-semibold text-white">
                            {shelf.iconImageId ? (
                                <img
                                    src={iconUrl}
                                    alt=""
                                    loading="lazy"
                                    className="size-10 rounded object-contain drop-shadow"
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
                            className="size-6 rounded object-contain"
                        />
                    ) : null}
                    <span>{shelf.shelfTitle}</span>
                </div>
            ) : null}
            {shelf.shelfDescription ? (
                <p className="text-muted-foreground mb-2 text-sm">
                    {shelf.shelfDescription}
                </p>
            ) : null}
            {shelf.listings.length > 0 ? (
                <div
                    className="grid gap-3"
                    style={{
                        gridTemplateColumns:
                            'repeat(auto-fill, minmax(180px, 1fr))'
                    }}
                >
                    {shelf.listings.map((listing) => (
                        <StoreListingCard
                            key={listing.id}
                            listing={listing}
                            nowMs={nowMs}
                            locked={locked}
                            owned={isListingOwned(listing, owned)}
                            canPurchase={canPurchaseListing({
                                listing,
                                purchasingListingId,
                                balance,
                                vrcPlus
                            })}
                            isPurchasing={purchasingListingId === listing.id}
                            onPurchase={onPurchase}
                        />
                    ))}
                </div>
            ) : null}
        </section>
    );
}

function StoreListingCard({
    listing,
    nowMs,
    locked,
    owned,
    canPurchase,
    isPurchasing,
    onPurchase
}: {
    listing: StoreListing;
    nowMs: number;
    locked: boolean;
    owned: boolean;
    canPurchase: boolean;
    isPurchasing: boolean;
    onPurchase: (listing: StoreListing) => void;
}) {
    const { t } = useTranslation();
    const openImagePreview = useModalStore((state) => state.openImagePreview);
    const imageUrl = economyImageUrl(listing.imageUrl, listing.imageId, 256);
    const daysLeft = listingDaysLeft(listing, nowMs);

    return (
        <div className="flex flex-col gap-2 overflow-hidden rounded-lg border p-3">
            <div className="relative">
                {daysLeft !== null ? (
                    <Badge
                        variant="outline"
                        className="absolute top-2 right-2 z-10 border-transparent bg-black/50 text-white/90 backdrop-blur-sm"
                    >
                        {t(`${STORE_I18N}.days_left`, {
                            days: daysLeft,
                            defaultValue: '{days}d left'
                        })}
                    </Badge>
                ) : null}
                {imageUrl ? (
                    <button
                        type="button"
                        className="block w-full cursor-pointer"
                        aria-label={listing.displayName}
                        onClick={() =>
                            openImagePreview({
                                url: imageUrl,
                                title: listing.displayName
                            })
                        }
                    >
                        <FadeInImage
                            src={imageUrl}
                            alt={listing.displayName}
                            loading="lazy"
                            className="aspect-square w-full rounded-lg object-cover"
                        />
                    </button>
                ) : (
                    <div className="bg-muted flex aspect-square w-full items-center justify-center rounded-lg">
                        <ImageIcon className="text-muted-foreground size-5" />
                    </div>
                )}
            </div>
            <div className="flex min-w-0 flex-col gap-0.5">
                <span
                    className="line-clamp-2 text-sm font-medium break-words"
                    title={listing.description || undefined}
                >
                    {listing.displayName}
                </span>
                <span className="text-muted-foreground line-clamp-1 text-xs">
                    {listing.subtitle}
                </span>
                <span className="text-muted-foreground line-clamp-1 text-xs">
                    {formatListingPrice(listing, t)}
                </span>
                <AccountBoundActionTooltip locked={locked}>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-1 w-full"
                        disabled={owned || !canPurchase}
                        onClick={() => onPurchase(listing)}
                    >
                        {isPurchasing ? <Spinner aria-hidden="true" /> : null}
                        {owned
                            ? t('economy.owned')
                            : t(`${STORE_I18N}.buy`, { defaultValue: 'Buy' })}
                    </Button>
                </AccountBoundActionTooltip>
            </div>
        </div>
    );
}

/** 展示价（旧版 `formatListingPrice`）：免费 / 原价 / 原价 · VRC+ 优惠价。 */
function formatListingPrice(listing: StoreListing, t: TFunction): string {
    if (!listing.priceTokens) {
        return t('economy.free');
    }
    const price = formatCredits(listing.priceTokens);
    const discount = listing.vrcPlusDiscountPrice;
    if (discount === null || discount === listing.priceTokens) {
        return price;
    }
    return `${price} · ${t('economy.vrc_plus_price', {
        price: formatCredits(discount)
    })}`;
}
