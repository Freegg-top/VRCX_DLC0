import type { TFunction } from 'i18next';

import { formatDateFilter } from '@/lib/dateTime';
import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { MobileStoreListing } from './storeModel';

/**
 * 商城 / 免费物品提示的展示小工具。
 *
 * 桌面用的是 `src/components/economy/economyDisplay.ts`（`src/components/**` 移动端
 * 禁止 import），这里按同一口径重写：图片地址走共享的
 * `shared/utils/entityMedia`，端点域名取当前会话镜像。
 */

/** 金额展示（桌面 `formatCredits`）：`1234V`。 */
export function formatCredits(value: number): string {
    return `${value.toLocaleString()}V`;
}

/**
 * 经济类图片地址（桌面 `economyImageUrl`）：
 * 有 `imageUrl` 用它，否则按 `file/{imageId}/1` 拼。
 */
export function storeImageUrl(
    imageUrl: string | undefined,
    imageId: string | undefined,
    resolution = 256
): string {
    const endpoint =
        useRuntimeStore.getState().auth.currentUserEndpoint || null;
    if (imageUrl) {
        return convertFileUrlToImageUrl(imageUrl, resolution, endpoint);
    }
    return imageId
        ? convertFileUrlToImageUrl(`file/${imageId}/1`, resolution, endpoint)
        : '';
}

/** 日期展示（桌面购买记录 / 交易记录用 `formatDateFilter(value, 'long')`）。 */
export function formatStoreDate(value: unknown): string {
    return formatDateFilter(value, 'long');
}

/**
 * 展示价（桌面 `formatListingPrice`）：免费 / 原价 / 原价 · VRC+ 优惠价。
 *
 * 成交价（`listingPurchasePrice`）与展示价同源，但展示价永远显示原价 + 折扣价
 * 两个数字，不随视角账号的 VRC+ 状态变化。
 */
export function formatListingPrice(
    listing: MobileStoreListing,
    t: TFunction
): string {
    if (!listing.priceTokens) {
        return t('store.free');
    }
    const price = formatCredits(listing.priceTokens);
    const discount = listing.vrcPlusDiscountPrice;
    if (discount === null || discount === listing.priceTokens) {
        return price;
    }
    return `${price} · ${t('store.vrc_plus_price', {
        price: formatCredits(discount)
    })}`;
}
