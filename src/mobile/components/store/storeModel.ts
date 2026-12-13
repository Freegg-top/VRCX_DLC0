import { isRecord } from '@/shared/utils/record';
import { replaceBioSymbols } from '@/shared/utils/string';

/**
 * VRChat 商城 / 免费物品提示的纯逻辑（无 IO、无 store）。
 *
 * 逐条对应桌面 `src/features/vrchat-store/vrchatStoreModel.ts` +
 * `vrchatStoreConstants.ts`（移动端不能 import `src/features/**`，所以在这里按同一口径
 * 重写一份，**不自创语义**）。
 *
 * 与桌面唯一的有意差异：`paginateStoreShelves`（客户端分页：桌面是整页网格 +
 * 滚动，手机端按「加载更多」分批渲染）。
 */

/**
 * 三家 VRChat 官方店铺（桌面 `VRCHAT_STORE_IDS` 同值）。
 *
 * 逐店铺请求 `economy/store/shelves` 后按请求顺序 `flatMap` 合并。
 */
export const MOBILE_VRCHAT_STORE_IDS = [
    'esto_00000000-0000-0000-0000-000000000000',
    'esto_00000000-0000-0000-0000-000000000001',
    'esto_00000000-0000-0000-0000-000000000002'
] as const;

/** 购买记录分页大小（桌面 `STORE_PURCHASE_PAGE_SIZE`）。 */
export const MOBILE_STORE_PURCHASE_PAGE_SIZE = 50;

/** 购买记录翻页安全上限（桌面 `STORE_PURCHASE_MAX_PAGES`，2000 条）。 */
export const MOBILE_STORE_PURCHASE_MAX_PAGES = 40;

/** 已授权模型分页大小（桌面 `vrchatEconomyRepository` 的 `LICENSED_PAGE_SIZE`）。 */
export const MOBILE_STORE_LICENSED_PAGE_SIZE = 100;

/** 已授权模型翻页安全上限（桌面仓储层 `MAX_PAGES`）。 */
export const MOBILE_STORE_LICENSED_MAX_PAGES = 40;

/** 交易记录条数（桌面仓储层 `TRANSACTION_LIMIT`）。 */
export const MOBILE_STORE_TRANSACTION_LIMIT = 100;

/** 免费物品提示：登录后首次检查延迟（桌面 `FREE_STORE_FIRST_CHECK_DELAY_MS`）。 */
export const MOBILE_FREE_STORE_FIRST_CHECK_DELAY_MS = 60_000;

/** 免费物品提示：后续检查间隔（桌面 `FREE_STORE_CHECK_INTERVAL_MS` = 3 小时）。 */
export const MOBILE_FREE_STORE_CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000;

/**
 * 免费物品提示开关（桌面 `FREE_STORE_NOTIFICATIONS_CONFIG_KEY`，默认 true）。
 *
 * 键名带不带 `VRCX_` 前缀都指向同一行配置（写库时按 `config:vrcx_<小写>` 归一）。
 */
export const MOBILE_FREE_STORE_NOTIFICATIONS_CONFIG_KEY =
    'VRCX_freeStoreItemNotifications';

/** 货架里的单条 listing（已按旧版做过 `active` 过滤与 `replaceBioSymbols`）。 */
export type MobileStoreListing = {
    id: string;
    displayName: string;
    description: string;
    subtitle: string;
    imageId: string;
    imageUrl: string;
    priceTokens: number;
    /** `null` = 无折扣价。 */
    vrcPlusDiscountPrice: number | null;
    productIds: string[];
    listingType: string;
    whenToExpire: string;
};

/** 货架（桌面 `StoreShelf`）。 */
export type MobileStoreShelf = {
    id: string;
    shelfTitle: string;
    shelfDescription: string;
    /** `shelfClientBannerImageId || shelfBackgroundImageId`。 */
    bannerImageId: string;
    /** 有 client banner 时不叠 logo，否则 `shelfMobileLogoImageId || shelfMobileHeroBannerImageId`。 */
    logoImageId: string;
    iconImageId: string;
    listings: MobileStoreListing[];
};

/** 已拥有判定用的 id 集合（桌面 `OwnedEconomyIds`）。 */
export type MobileOwnedEconomyIds = {
    listingIds: Set<string>;
    productIds: Set<string>;
};

/** 免费商店提示里展示的 listing（桌面 `FreeStoreListing`）。 */
export type MobileFreeStoreListing = {
    id: string;
    displayName: string;
    subtitle: string;
    imageId: string;
    imageUrl: string;
};

/** `POST economy/purchase/listing` 入参（桌面 `PurchaseListingInput`）。 */
export type MobilePurchaseListingInput = {
    listingId: string;
    totalPrice: number;
    quantity: number;
};

/** 购买记录行（界面展示用；字段口径照桌面 `EconomyPurchaseRecord`）。 */
export type MobileStorePurchaseRow = {
    purchaseId: string;
    buyerId: string;
    listingId: string;
    listingDisplayName: string;
    listingSubtitle: string;
    listingImageId: string;
    listingType: string;
    sellerDisplayName: string;
    purchasePrice: number;
    purchaseDate: string;
    purchaseEndDate: string;
    /** `null` = 接口没给这个字段（桌面只在明确 `false` 时打「已失效」角标）。 */
    purchaseActive: boolean | null;
    isGift: boolean;
    productIds: string[];
};

/** 交易记录行（字段口径照桌面 `EconomyTransactionRecord`）。 */
export type MobileStoreTransactionRow = {
    transactionLineId: string;
    listingDisplayName: string;
    listingType: string;
    reasonLabel: string;
    fromUserId: string;
    fromUserDisplayName: string;
    toUserId: string;
    toUserDisplayName: string;
    date: string;
    platform: string;
    amount: number;
    /** `null` = 不可解析（桌面不显示余额行）。 */
    balance: number | null;
};

/** 已授权模型行（字段口径照桌面 `avatarProfileRepository.normalize` 的展示字段）。 */
export type MobileStoreLicensedAvatarRow = {
    id: string;
    name: string;
    authorId: string;
    authorName: string;
    thumbnailImageUrl: string;
    imageUrl: string;
    releaseStatus: string;
};

/**
 * 视角账号的 VRC+ 状态。
 *
 * `null` = **未知**：聚焦副号时它自己的资料请求还没 settle（成功 / 失败都算 settle），
 * 或会话快照与会话账号对不上。未知时没有可信成交价 —— 既不能开确认框也不能提交：
 * 应用后端**不校验** `totalPrice`，提交什么价完全由前端决定。
 */
export type MobileVrcPlusStatus = boolean | null;

export const MOBILE_NOTHING_OWNED: MobileOwnedEconomyIds = Object.freeze({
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

/** 货架响应体（JSON 数组解析后的值）→ 原始 shelf 对象数组。 */
export function parseShelfArray(json: unknown): Record<string, unknown>[] {
    return Array.isArray(json) ? json.filter(isRecord) : [];
}

/**
 * 单条 listing 规整。
 *
 * 没有 `id` 的条目直接丢弃（买不了、也无法去重）。
 */
export function normalizeStoreListing(raw: unknown): MobileStoreListing | null {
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
 * 单个货架规整。
 *
 * - banner / logo 选择逐字照桌面；
 * - 只保留 `active` 的 listing。
 */
export function normalizeStoreShelf(raw: unknown): MobileStoreShelf | null {
    if (!isRecord(raw)) {
        return null;
    }
    const clientBannerImageId = asText(raw.shelfClientBannerImageId);
    const rawListings = Array.isArray(raw.listings) ? raw.listings : [];
    const listings: MobileStoreListing[] = [];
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

/** 三家店的原始货架按请求顺序合并（桌面 `mergeStoreShelves`）。 */
export function mergeStoreShelves(
    rawShelves: readonly unknown[]
): MobileStoreShelf[] {
    const shelves: MobileStoreShelf[] = [];
    for (const rawShelf of rawShelves) {
        const shelf = normalizeStoreShelf(rawShelf);
        if (shelf) {
            shelves.push(shelf);
        }
    }
    return shelves;
}

/**
 * 搜索过滤：命中 `displayName` 或 `subtitle`，没有命中 listing 的货架整条隐藏。
 */
export function filterStoreShelves(
    shelves: readonly MobileStoreShelf[],
    searchText: string
): MobileStoreShelf[] {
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
 * 客户端分页：按货架顺序累计渲染前 `visibleCount` 条 listing。
 *
 * 被截断到 0 条的货架整条隐藏（还没轮到它）；本来就空的货架保留（桌面也渲染
 * 只有标题 / banner 的空货架）。
 */
export function paginateStoreShelves(
    shelves: readonly MobileStoreShelf[],
    visibleCount: number
): MobileStoreShelf[] {
    let budget = Math.max(0, Math.trunc(visibleCount));
    const next: MobileStoreShelf[] = [];
    for (const shelf of shelves) {
        if (shelf.listings.length === 0) {
            next.push(shelf);
            continue;
        }
        if (budget <= 0) {
            continue;
        }
        const listings = shelf.listings.slice(0, budget);
        budget -= listings.length;
        next.push({ ...shelf, listings });
    }
    return next;
}

/** 货架里 listing 的总数（分页「加载更多」的判断依据）。 */
export function countStoreListings(
    shelves: readonly MobileStoreShelf[]
): number {
    let total = 0;
    for (const shelf of shelves) {
        total += shelf.listings.length;
    }
    return total;
}

/** 购买记录行规整（展示字段；缺失一律空串 / 0 / null）。 */
export function normalizePurchaseRow(
    raw: unknown
): MobileStorePurchaseRow | null {
    if (!isRecord(raw)) {
        return null;
    }
    const products = Array.isArray(raw.products) ? raw.products : [];
    const productIds: string[] = [];
    for (const product of products) {
        if (!isRecord(product)) {
            continue;
        }
        const productId = asText(product.id).trim();
        if (productId) {
            productIds.push(productId);
        }
    }
    return {
        purchaseId: asText(raw.purchaseId).trim(),
        buyerId: asText(raw.buyerId).trim(),
        listingId: asText(raw.listingId).trim(),
        listingDisplayName: replaceBioSymbols(raw.listingDisplayName),
        listingSubtitle: asText(raw.listingSubtitle),
        listingImageId: asText(raw.listingImageId),
        listingType: asText(raw.listingType),
        sellerDisplayName: asText(raw.sellerDisplayName),
        purchasePrice: asFiniteNumber(raw.purchasePrice) ?? 0,
        purchaseDate: asText(raw.purchaseDate),
        purchaseEndDate: asText(raw.purchaseEndDate),
        purchaseActive:
            typeof raw.purchaseActive === 'boolean' ? raw.purchaseActive : null,
        isGift: raw.isGift === true,
        productIds
    };
}

/**
 * 购买记录按 `purchaseId` 去重（后写覆盖）。
 *
 * 没有 `purchaseId` 的行全部保留（桌面同口径：已拥有判定不需要去重，保留更接近
 * 接口原始数据）。
 */
export function dedupePurchasesById(
    rows: readonly MobileStorePurchaseRow[]
): MobileStorePurchaseRow[] {
    const byId = new Map<string, MobileStorePurchaseRow>();
    const withoutId: MobileStorePurchaseRow[] = [];
    for (const row of rows) {
        if (!row.purchaseId) {
            withoutId.push(row);
            continue;
        }
        byId.set(row.purchaseId, row);
    }
    return [...byId.values(), ...withoutId];
}

/**
 * 已拥有 id 集合：只看 `purchaseActive` 为真且 `buyerId` 是本人的记录。
 */
export function collectOwnedIds(
    purchases: readonly MobileStorePurchaseRow[],
    userId: string
): MobileOwnedEconomyIds {
    const listingIds = new Set<string>();
    const productIds = new Set<string>();
    for (const purchase of purchases) {
        if (purchase.purchaseActive !== true || purchase.buyerId !== userId) {
            continue;
        }
        if (purchase.listingId) {
            listingIds.add(purchase.listingId);
        }
        for (const productId of purchase.productIds) {
            productIds.add(productId);
        }
    }
    return { listingIds, productIds };
}

/**
 * 已拥有判定：listingId 命中，或 listing 的**全部** productIds 都已拥有。
 */
export function isListingOwned(
    listing: MobileStoreListing,
    owned: MobileOwnedEconomyIds
): boolean {
    if (owned.listingIds.has(listing.id)) {
        return true;
    }
    return (
        listing.productIds.length > 0 &&
        listing.productIds.every((productId) => owned.productIds.has(productId))
    );
}

/** 购买记录视图的行：只留本人的，按购买时间倒序（桌面 `PurchaseHistoryDialog`）。 */
export function selectPurchaseRows(
    purchases: readonly MobileStorePurchaseRow[],
    userId: string
): MobileStorePurchaseRow[] {
    return purchases
        .filter((purchase) => purchase.buyerId === userId)
        .sort(
            (a, b) =>
                Date.parse(b.purchaseDate || '') -
                Date.parse(a.purchaseDate || '')
        );
}

/** 购买记录里出现过的 listing 类型（桌面「类型筛选」下拉的数据源）。 */
export function collectPurchaseTypes(
    purchases: readonly MobileStorePurchaseRow[]
): string[] {
    return [
        ...new Set(
            purchases
                .map((purchase) => purchase.listingType)
                .filter((type) => Boolean(type))
        )
    ];
}

/** 交易记录行规整。 */
export function normalizeTransactionRow(
    raw: unknown
): MobileStoreTransactionRow | null {
    if (!isRecord(raw)) {
        return null;
    }
    const balance = asFiniteNumber(raw.balance);
    return {
        transactionLineId: asText(raw.transactionLineId).trim(),
        listingDisplayName: replaceBioSymbols(raw.listingDisplayName),
        listingType: asText(raw.listingType),
        reasonLabel: asText(raw.reasonLabel),
        fromUserId: asText(raw.fromUserId).trim(),
        fromUserDisplayName: asText(raw.fromUserDisplayName),
        toUserId: asText(raw.toUserId).trim(),
        toUserDisplayName: asText(raw.toUserDisplayName),
        date: asText(raw.date),
        platform: asText(raw.platform),
        amount: asFiniteNumber(raw.amount) ?? 0,
        balance
    };
}

/** 已授权模型行规整（只取展示字段；口径照 `avatarProfileRepository.normalize`）。 */
export function normalizeLicensedAvatarRow(
    raw: unknown
): MobileStoreLicensedAvatarRow | null {
    if (!isRecord(raw)) {
        return null;
    }
    const id = asText(raw.id).trim();
    if (!id) {
        return null;
    }
    const authorId = asText(raw.authorId ?? raw.author_id).trim();
    return {
        id,
        name: asText(raw.name).trim(),
        authorId,
        authorName:
            asText(raw.authorName ?? raw.author_name).trim() ||
            authorId ||
            'Unknown author',
        thumbnailImageUrl: asText(
            raw.thumbnailImageUrl ?? raw.thumbnail_image_url
        ).trim(),
        imageUrl: asText(raw.imageUrl ?? raw.image_url).trim(),
        releaseStatus:
            asText(raw.releaseStatus ?? raw.release_status).trim() || 'unknown'
    };
}

/**
 * 实际成交价：VRC+ 账号且 listing 带折扣价 → 折扣价（含 0），否则原价。
 *
 * VRC+ 未知 → `null`（没有可信成交价）。确认文案与 `totalPrice` 都取这一个函数。
 */
export function listingPurchasePrice(
    listing: MobileStoreListing,
    vrcPlus: MobileVrcPlusStatus
): number | null {
    if (vrcPlus === null) {
        return null;
    }
    if (vrcPlus && listing.vrcPlusDiscountPrice !== null) {
        return listing.vrcPlusDiscountPrice;
    }
    return listing.priceTokens;
}

/** 购买入参（`totalPrice` 用展示价，`quantity` 固定 1）；VRC+ 未知 → `null`。 */
export function buildPurchaseInput(
    listing: MobileStoreListing,
    vrcPlus: MobileVrcPlusStatus
): MobilePurchaseListingInput | null {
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

/** 能否购买：没有正在购买、余额已知且够用；VRC+ 未知一律 false。 */
export function canPurchaseListing({
    listing,
    purchasingListingId,
    balance,
    vrcPlus
}: {
    listing: MobileStoreListing;
    purchasingListingId: string;
    balance: number | null;
    vrcPlus: MobileVrcPlusStatus;
}): boolean {
    const price = listingPurchasePrice(listing, vrcPlus);
    return (
        price !== null &&
        !purchasingListingId &&
        balance !== null &&
        balance >= price
    );
}

/** 剩余天数：已过期 / 无法解析 → null。 */
export function listingDaysLeft(
    listing: MobileStoreListing,
    now: number
): number | null {
    const expireTime = Date.parse(listing.whenToExpire);
    if (!Number.isFinite(expireTime) || expireTime <= now) {
        return null;
    }
    return Math.ceil((expireTime - now) / 86_400_000);
}

/** 免费商店提示的 listing 规整。 */
export function normalizeFreeStoreListing(
    raw: unknown
): MobileFreeStoreListing | null {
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
 * 免费物品列表合并：对话框已开 → append；未开 → 替换。
 *
 * 后端已做会话内去重（`shownFreeListingIds`），这里的按 id 去重只是防御
 * 「同一批 listing 被重复 append」。
 */
export function mergeFreeStoreListings({
    current,
    incoming,
    dialogOpen
}: {
    current: readonly MobileFreeStoreListing[];
    incoming: readonly MobileFreeStoreListing[];
    dialogOpen: boolean;
}): MobileFreeStoreListing[] {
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
    listings: readonly MobileFreeStoreListing[]
): MobileFreeStoreListing[] {
    const seen = new Set<string>();
    const next: MobileFreeStoreListing[] = [];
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
 * - 实时快照 / `GET users/{id}`：带 `tags`；
 * - `GET profile/{id}?asSelf=true`（聚焦副号读自身资料）：**没有 `tags`**，
 *   只有 `hasVrcPlus` 布尔 + `trustTags`。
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
