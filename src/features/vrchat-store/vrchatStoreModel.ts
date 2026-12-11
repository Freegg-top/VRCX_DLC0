import { isRecord } from '@/shared/utils/record';
import { replaceBioSymbols } from '@/shared/utils/string';

/**
 * VRChat 商城的纯逻辑（无 IO、无 store），逐条对应旧版 `useStoreShelves.js` /
 * `notification/index.js` 的口径，便于单测。
 */

/** 货架里的单条 listing（已按旧版做过 `active` 过滤与 `replaceBioSymbols`）。 */
export type StoreListing = {
    id: string;
    displayName: string;
    description: string;
    subtitle: string;
    imageId: string;
    imageUrl: string;
    priceTokens: number;
    /** 旧版 `vrcPlusDiscountPrice`：`null` = 无折扣价。 */
    vrcPlusDiscountPrice: number | null;
    productIds: string[];
    listingType: string;
    whenToExpire: string;
};

/** 货架（旧版 `storeShelves` 的一项）。 */
export type StoreShelf = {
    id: string;
    shelfTitle: string;
    shelfDescription: string;
    /** 旧版：`shelfClientBannerImageId || shelfBackgroundImageId`。 */
    bannerImageId: string;
    /** 旧版：有 client banner 时不叠 logo，否则 `shelfMobileLogoImageId || shelfMobileHeroBannerImageId`。 */
    logoImageId: string;
    iconImageId: string;
    listings: StoreListing[];
};

/** `economy/purchases` 的原始行（只取已拥有判定需要的字段）。 */
export type EconomyPurchaseRow = Record<string, unknown> & {
    purchaseId?: string;
    buyerId?: string;
    listingId?: string;
    purchaseActive?: boolean;
    products?: Array<{ id?: string }>;
};

/** 已拥有判定用的 id 集合（旧版 `ownedListingIds` / `ownedProductIds`）。 */
export type OwnedEconomyIds = {
    listingIds: Set<string>;
    productIds: Set<string>;
};

/** 免费商店提示里展示的 listing（旧版只对 `displayName` 做 `replaceBioSymbols`）。 */
export type FreeStoreListing = {
    id: string;
    displayName: string;
    subtitle: string;
    imageId: string;
    imageUrl: string;
};

/** `POST economy/purchase/listing` 入参（旧版 `{ listingId, totalPrice, quantity: 1 }`）。 */
export type PurchaseListingInput = {
    listingId: string;
    totalPrice: number;
    quantity: number;
};

export const NOTHING_OWNED: OwnedEconomyIds = Object.freeze({
    listingIds: new Set<string>(),
    productIds: new Set<string>()
});

function asText(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function asFiniteNumber(value: unknown): number | null {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function asIdList(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const ids: string[] = [];
    for (const entry of value) {
        if (typeof entry !== 'string') {
            continue;
        }
        const id = entry.trim();
        if (id) {
            ids.push(id);
        }
    }
    return ids;
}

/** 货架响应体（JSON 数组字符串解析后的值）→ 原始 shelf 对象数组。 */
export function parseShelfArray(json: unknown): Record<string, unknown>[] {
    return Array.isArray(json) ? json.filter(isRecord) : [];
}

/**
 * 单条 listing 规整。
 *
 * 旧版：`displayName` / `description` 过 `replaceBioSymbols`；没有 `id` 的条目
 * 旧版会带着 `listingId: undefined` 去购买，这里直接丢弃（买不了、也无法去重）。
 */
export function normalizeStoreListing(raw: unknown): StoreListing | null {
    if (!isRecord(raw)) {
        return null;
    }
    const id = asText(raw.id).trim();
    if (!id) {
        return null;
    }
    const discount = raw.vrcPlusDiscountPrice;
    return {
        id,
        displayName: replaceBioSymbols(raw.displayName),
        description: replaceBioSymbols(raw.description),
        subtitle: asText(raw.subtitle),
        imageId: asText(raw.imageId),
        imageUrl: asText(raw.imageUrl),
        priceTokens: asFiniteNumber(raw.priceTokens) ?? 0,
        vrcPlusDiscountPrice:
            discount === null || discount === undefined
                ? null
                : asFiniteNumber(discount),
        productIds: asIdList(raw.productIds),
        listingType: asText(raw.listingType),
        whenToExpire: asText(raw.whenToExpire)
    };
}

/**
 * 单个货架规整（旧版 `getStoreShelves` 的 map 主体）。
 *
 * - banner / logo 选择逐字照旧版；
 * - 只保留 `active` 的 listing。
 */
export function normalizeStoreShelf(raw: unknown): StoreShelf | null {
    if (!isRecord(raw)) {
        return null;
    }
    const clientBannerImageId = asText(raw.shelfClientBannerImageId);
    const rawListings = Array.isArray(raw.listings) ? raw.listings : [];
    const listings: StoreListing[] = [];
    for (const rawListing of rawListings) {
        if (!isRecord(rawListing) || !rawListing.active) {
            continue;
        }
        const listing = normalizeStoreListing(rawListing);
        if (listing) {
            listings.push(listing);
        }
    }
    return {
        id: asText(raw.id),
        shelfTitle: asText(raw.shelfTitle),
        shelfDescription: asText(raw.shelfDescription),
        bannerImageId:
            clientBannerImageId || asText(raw.shelfBackgroundImageId),
        logoImageId: clientBannerImageId
            ? ''
            : asText(raw.shelfMobileLogoImageId) ||
              asText(raw.shelfMobileHeroBannerImageId),
        iconImageId: asText(raw.shelfIconImageId),
        listings
    };
}

/** 三家店的原始货架按请求顺序合并（旧版 `flatMap`）。 */
export function mergeStoreShelves(
    rawShelves: readonly unknown[]
): StoreShelf[] {
    const shelves: StoreShelf[] = [];
    for (const rawShelf of rawShelves) {
        const shelf = normalizeStoreShelf(rawShelf);
        if (shelf) {
            shelves.push(shelf);
        }
    }
    return shelves;
}

/**
 * 搜索过滤（旧版 `filteredStoreShelves`）：
 * 命中 `displayName` 或 `subtitle`，没有命中 listing 的货架整条隐藏。
 */
export function filterStoreShelves(
    shelves: readonly StoreShelf[],
    searchText: string
): StoreShelf[] {
    const query = searchText.trim().toLowerCase();
    if (!query) {
        return [...shelves];
    }
    return shelves
        .map((shelf) => ({
            ...shelf,
            listings: shelf.listings.filter(
                (listing) =>
                    listing.displayName.toLowerCase().includes(query) ||
                    listing.subtitle.toLowerCase().includes(query)
            )
        }))
        .filter((shelf) => shelf.listings.length > 0);
}

/**
 * 购买记录按 `purchaseId` 去重（旧版 `cachedPurchases` 是 `Map<purchaseId, row>`，
 * 后写覆盖）。
 *
 * 没有 `purchaseId` 的行旧版会被 `undefined` 键折叠成一条；这里保留全部
 * （已拥有判定不需要去重，保留更接近接口原始数据）。
 */
export function dedupePurchasesById(
    rows: readonly EconomyPurchaseRow[]
): EconomyPurchaseRow[] {
    const byId = new Map<string, EconomyPurchaseRow>();
    const withoutId: EconomyPurchaseRow[] = [];
    for (const row of rows) {
        const purchaseId = asText(row.purchaseId).trim();
        if (!purchaseId) {
            withoutId.push(row);
            continue;
        }
        byId.set(purchaseId, row);
    }
    return [...byId.values(), ...withoutId];
}

/**
 * 已拥有 id 集合（旧版 `activePurchases` → `ownedListingIds` / `ownedProductIds`）：
 * 只看 `purchaseActive` 为真且 `buyerId` 是本人的记录。
 */
export function collectOwnedIds(
    purchases: readonly EconomyPurchaseRow[],
    userId: string
): OwnedEconomyIds {
    const listingIds = new Set<string>();
    const productIds = new Set<string>();
    for (const purchase of purchases) {
        if (!purchase.purchaseActive || purchase.buyerId !== userId) {
            continue;
        }
        const listingId = asText(purchase.listingId).trim();
        if (listingId) {
            listingIds.add(listingId);
        }
        const products = Array.isArray(purchase.products)
            ? purchase.products
            : [];
        for (const product of products) {
            if (!isRecord(product)) {
                continue;
            }
            const productId = asText(product.id).trim();
            if (productId) {
                productIds.add(productId);
            }
        }
    }
    return { listingIds, productIds };
}

/**
 * 已拥有判定（旧版 `isListingOwned`）：
 * listingId 命中，或 listing 的**全部** productIds 都已拥有。
 */
export function isListingOwned(
    listing: StoreListing,
    owned: OwnedEconomyIds
): boolean {
    if (owned.listingIds.has(listing.id)) {
        return true;
    }
    return (
        listing.productIds.length > 0 &&
        listing.productIds.every((productId) => owned.productIds.has(productId))
    );
}

/**
 * 视角账号的 VRC+ 状态。
 *
 * `null` = **未知**：聚焦副号时它自己的资料请求还没 settle（成功 / 失败都算
 * settle）。未知时没有可信成交价 —— 既不能开确认框也不能提交：应用后端
 * **不校验** `totalPrice`，提交什么价完全由前端决定，错了只能等 VRChat 服务端拒单。
 */
export type VrcPlusStatus = boolean | null;

/**
 * 实际成交价（旧版 `getListingPrice` / `getEffectiveListingPrice`）：
 * VRC+ 账号且 listing 带折扣价 → 折扣价（含 0），否则原价。
 *
 * VRC+ 未知 → `null`（没有可信成交价）。确认框文案与 `totalPrice` 都取这一个
 * 函数（展示价与提交价同源），未知时两边一起不放行。
 */
export function listingPurchasePrice(
    listing: StoreListing,
    vrcPlus: VrcPlusStatus
): number | null {
    if (vrcPlus === null) {
        return null;
    }
    if (vrcPlus && listing.vrcPlusDiscountPrice !== null) {
        return listing.vrcPlusDiscountPrice;
    }
    return listing.priceTokens;
}

/**
 * 购买入参（旧版 `purchaseListing`：`totalPrice` 用展示价，`quantity` 固定 1）。
 *
 * VRC+ 未知 → `null`（拿不到可信成交价，调用方必须放弃购买）。
 */
export function buildPurchaseInput(
    listing: StoreListing,
    vrcPlus: VrcPlusStatus
): PurchaseListingInput | null {
    const totalPrice = listingPurchasePrice(listing, vrcPlus);
    if (totalPrice === null) {
        return null;
    }
    return {
        listingId: listing.id,
        totalPrice,
        quantity: 1
    };
}

/**
 * 能否购买（旧版 `canPurchaseListing`）：没有正在购买、余额已知且够用。
 *
 * VRC+ 未知一律 false —— 资料回来之前不允许按任何价格下单。
 */
export function canPurchaseListing({
    listing,
    purchasingListingId,
    balance,
    vrcPlus
}: {
    listing: StoreListing;
    purchasingListingId: string;
    balance: number | null;
    vrcPlus: VrcPlusStatus;
}): boolean {
    const price = listingPurchasePrice(listing, vrcPlus);
    return (
        price !== null &&
        !purchasingListingId &&
        balance !== null &&
        balance >= price
    );
}

/** 剩余天数（旧版 `getListingDaysLeft`）：已过期 / 无法解析 → null。 */
export function listingDaysLeft(
    listing: StoreListing,
    now: number
): number | null {
    const expireTime = Date.parse(listing.whenToExpire);
    if (!Number.isFinite(expireTime) || expireTime <= now) {
        return null;
    }
    return Math.ceil((expireTime - now) / 86_400_000);
}

/** 免费商店提示的 listing 规整（旧版 `checkFreeStoreItems` 的 map）。 */
export function normalizeFreeStoreListing(
    raw: unknown
): FreeStoreListing | null {
    if (!isRecord(raw)) {
        return null;
    }
    const id = asText(raw.id).trim();
    if (!id) {
        return null;
    }
    return {
        id,
        displayName: replaceBioSymbols(raw.displayName),
        subtitle: asText(raw.subtitle),
        imageId: asText(raw.imageId),
        imageUrl: asText(raw.imageUrl)
    };
}

/**
 * 免费物品列表合并（旧版 `checkFreeStoreItems` 结尾）：
 * 对话框已开 → append；未开 → 替换。
 *
 * 后端已做会话内去重（`shownFreeListingIds`），这里的按 id 去重只是防御
 * 「同一批 listing 被重复 append」。
 */
export function mergeFreeStoreListings({
    current,
    incoming,
    dialogOpen
}: {
    current: readonly FreeStoreListing[];
    incoming: readonly FreeStoreListing[];
    dialogOpen: boolean;
}): FreeStoreListing[] {
    if (!dialogOpen) {
        return dedupeFreeStoreListings(incoming);
    }
    const seen = new Set(current.map((listing) => listing.id));
    const next = [...current];
    for (const listing of incoming) {
        if (seen.has(listing.id)) {
            continue;
        }
        seen.add(listing.id);
        next.push(listing);
    }
    return next;
}

function dedupeFreeStoreListings(
    listings: readonly FreeStoreListing[]
): FreeStoreListing[] {
    const seen = new Set<string>();
    const next: FreeStoreListing[] = [];
    for (const listing of listings) {
        if (seen.has(listing.id)) {
            continue;
        }
        seen.add(listing.id);
        next.push(listing);
    }
    return next;
}

/**
 * 账号是否 VRC+（后端 `profile_has_vrc_plus` 同口径）：
 * `tags` 含 `system_supporter`，或旧版字段 `$isVRCPlus`，或资料接口的 `hasVrcPlus`。
 *
 * 三种来源对应三种响应体，缺一不可：
 * - 实时快照 / `GET users/{id}`：带 `tags`（旧版 `$isVRCPlus` 由它派生）；
 * - `GET profile/{id}?asSelf=true`（聚焦副号读自身资料）：**没有 `tags`**，
 *   只有 `hasVrcPlus` 布尔 + `trustTags`（实测两账号分别 false / true）。
 */
export function profileHasVrcPlus(profile: unknown): boolean {
    if (!isRecord(profile)) {
        return false;
    }
    if (profile.$isVRCPlus === true) {
        return true;
    }
    if (profile.hasVrcPlus === true) {
        return true;
    }
    const tags = profile.tags;
    return (
        Array.isArray(tags) &&
        tags.some(
            (tag) => typeof tag === 'string' && tag === 'system_supporter'
        )
    );
}
