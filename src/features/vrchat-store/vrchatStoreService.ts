import { queryKeys, setCachedQueryData } from '@/lib/entityQueryCache';
import { commands } from '@/platform/tauri/bindings';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import { isRecord } from '@/shared/utils/record';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';

import {
    STORE_PURCHASE_MAX_PAGES,
    STORE_PURCHASE_PAGE_SIZE,
    VRCHAT_STORE_IDS
} from './vrchatStoreConstants';
import {
    dedupePurchasesById,
    mergeStoreShelves,
    normalizeFreeStoreListing,
    parseShelfArray,
    profileHasVrcPlus,
    type EconomyPurchaseRow,
    type FreeStoreListing,
    type PurchaseListingInput,
    type StoreShelf
} from './vrchatStoreModel';

/**
 * VRChat 商城 / 免费商店提示的命令调用层。
 *
 * 所有账号维度命令的 `actingUserId` 都是**命令级尾参**：
 * `null` = 活跃会话（主路径），聚焦非活跃账号 = 该账号的隔离客户端。
 * 一次拉取（多页 purchases、多店 shelves）期间锁定同一个身份，中途切聚焦不会串号。
 *
 * 写操作（购买 / 领取 / 写失败列表）先过 `throwIfAccountBoundActionLocked()`：
 * 聚合态下绝不允许以隐藏的会话账号执行。
 */

function purchaseRows(json: unknown): EconomyPurchaseRow[] {
    return Array.isArray(json)
        ? (json.filter(isRecord) as EconomyPurchaseRow[])
        : [];
}

/** 三家店货架合并（旧版 `getStoreShelves`：`Promise.all` + `flatMap`）。 */
export async function fetchStoreShelves(
    actingUserId: string | null
): Promise<StoreShelf[]> {
    const responses = await Promise.all(
        VRCHAT_STORE_IDS.map((storeId) =>
            commands.appVrchatEconomyStoreShelvesGet({ storeId }, actingUserId)
        )
    );
    const rawShelves = responses.flatMap((response) =>
        parseShelfArray(
            unwrapVrchatResponse<unknown>(response, 'economy/store/shelves')
                .json
        )
    );
    return mergeStoreShelves(rawShelves);
}

/**
 * 全量购买记录（旧版 `getAllProductPurchases` → `processBulk(N: 0)`）。
 *
 * - 每页 `n = 50`；
 * - `offset` 按**本页返回条数**递增（旧版 `params.offset += batchSize`）；
 * - 翻到不足一页（< 50，含空页）即停；
 * - 全部按 `purchaseId` 去重。
 */
export async function fetchAllPurchases(
    userId: string,
    actingUserId: string | null
): Promise<EconomyPurchaseRow[]> {
    const rows: EconomyPurchaseRow[] = [];
    let offset = 0;
    for (let page = 0; page < STORE_PURCHASE_MAX_PAGES; page += 1) {
        const batch = purchaseRows(
            unwrapVrchatResponse<unknown>(
                await commands.appVrchatEconomyPurchasesGet(
                    {
                        buyerId: userId,
                        n: STORE_PURCHASE_PAGE_SIZE,
                        offset
                    },
                    actingUserId
                ),
                'economy/purchases'
            ).json
        );
        rows.push(...batch);
        if (batch.length < STORE_PURCHASE_PAGE_SIZE) {
            break;
        }
        offset += batch.length;
    }
    return dedupePurchasesById(rows);
}

/**
 * 重新拉全量购买记录并写回仓储层的实体缓存。
 *
 * 旧版购买 / 领取后都会 `userStore.getAllProductPurchases()` 刷新全局缓存；
 * 新版没有全局 purchases store，走缓存的视图（购买历史 / 已拥有物品）读的是
 * `queryKeys.economyPurchases` 这份数据，这里拉完直接覆盖它（已挂载的观察者
 * 立刻拿到新数据，不会再发一次请求）。
 */
export async function refreshPurchasesCache(
    userId: string,
    actingUserId: string | null
): Promise<EconomyPurchaseRow[]> {
    const purchases = await fetchAllPurchases(userId, actingUserId);
    setCachedQueryData(
        queryKeys.economyPurchases(userId, DEFAULT_VRCHAT_API_ENDPOINT),
        purchases
    );
    return purchases;
}

/** 余额（旧版 `refreshCredits` 读 `args.json?.balance`）。 */
export async function fetchCreditBalance(
    userId: string,
    actingUserId: string | null
): Promise<number | null> {
    const json = unwrapVrchatResponse<unknown>(
        await commands.appVrchatEconomyBalanceGet({ userId }, actingUserId),
        `user/${encodeURIComponent(userId)}/economy/balance`
    ).json;
    const balance = isRecord(json) ? Number(json.balance) : Number.NaN;
    return Number.isFinite(balance) ? balance : null;
}

/**
 * 视角账号的 VRC+ 状态。
 *
 * 会话账号直接读实时快照（见 `useVrchatStore`）；聚焦**非会话**账号时用
 * `app__vrchat_user_profile_self_get`（`GET profile/{acting 账号}?asSelf=true`，
 * 与后端 `free_store_vrc_plus` 同一个接口），按该账号自己的凭据读取。
 *
 * 它决定展示价 / `totalPrice` 的取值。应用后端**不校验**成交价
 * （`crates/application/src/remote/vrchat_facade/economy.rs` 把 `totalPrice`
 * 原样透传给 VRChat），价格对不对只由 VRChat 服务端说了算 —— 所以前端必须
 * 自己在未知时拦住购买（见 `useVrchatStore` 的 VRC+ 三态）。
 */
export async function fetchVrcPlusStatus(
    actingUserId: string | null
): Promise<boolean> {
    const json = unwrapVrchatResponse<unknown>(
        await commands.appVrchatUserProfileSelfGet(actingUserId),
        'profile/self'
    ).json;
    return profileHasVrcPlus(json);
}

async function postPurchaseListing(
    input: PurchaseListingInput,
    actingUserId: string | null
): Promise<void> {
    unwrapVrchatResponse(
        await commands.appVrchatEconomyPurchaseListingPost(input, actingUserId),
        'economy/purchase/listing'
    );
}

/** 购买一条 listing（旧版 `purchaseListing` 的写操作）。 */
export async function purchaseStoreListing(
    input: PurchaseListingInput,
    actingUserId: string | null
): Promise<void> {
    throwIfAccountBoundActionLocked();
    await postPurchaseListing(input, actingUserId);
}

export type FreeStoreCheckResult = {
    ownerUserId: string;
    vrcPlus: boolean;
    listings: FreeStoreListing[];
};

/**
 * 免费商店物品检查（旧版 `checkFreeStoreItems` 的后端口径）。
 *
 * 过滤（非 active / 非免费 / 已拥有 / 本会话已提示 / 失败列表 / 更大 bundle 的子项）
 * 全在后端；前端只负责触发节奏与展示。命令 reject 时由调用方静默处理。
 */
export async function checkFreeStoreListings(
    actingUserId: string | null
): Promise<FreeStoreCheckResult> {
    const result =
        await commands.appVrchatEconomyFreeStoreListingsCheck(actingUserId);
    const listings: FreeStoreListing[] = [];
    for (const rawListing of result.listings ?? []) {
        const listing = normalizeFreeStoreListing(rawListing);
        if (listing) {
            listings.push(listing);
        }
    }
    return {
        ownerUserId: result.ownerUserId,
        vrcPlus: result.vrcPlus,
        listings
    };
}

/** 领取结果：成功条数 + 失败 listing id（失败 id 之后永不提示）。 */
export type FreeStoreClaimResult = {
    claimed: number;
    failedListingIds: string[];
};

/**
 * 逐条领取免费物品（旧版 `FreeStoreItemDialog.claimListings`）：
 * 每条 `purchaseListing({ listingId, totalPrice: 0, quantity: 1 })`，
 * 单条失败只记录 id，不中断整批。
 */
export async function claimFreeStoreListings(
    listings: readonly FreeStoreListing[],
    actingUserId: string | null
): Promise<FreeStoreClaimResult> {
    throwIfAccountBoundActionLocked();
    let claimed = 0;
    const failedListingIds: string[] = [];
    for (const listing of listings) {
        try {
            await postPurchaseListing(
                { listingId: listing.id, totalPrice: 0, quantity: 1 },
                actingUserId
            );
            claimed += 1;
        } catch (error) {
            console.error('Error claiming free store item:', error);
            failedListingIds.push(listing.id);
        }
    }
    return { claimed, failedListingIds };
}

/**
 * 追加领取失败的 listing id（旧版 `addFailedFreeListingIds`）。
 *
 * 写入 `VRCX_failedFreeListingIds_<owner>`，只增不减；空数组直接返回 0
 * （旧版空数组直接 return，不写配置）。
 */
export async function addFreeStoreListingFailures(
    listingIds: readonly string[],
    actingUserId: string | null
): Promise<number> {
    if (listingIds.length === 0) {
        return 0;
    }
    throwIfAccountBoundActionLocked();
    return commands.appVrchatEconomyFreeStoreListingFailuresAdd(
        { listingIds: [...listingIds] },
        actingUserId
    );
}
