/**
 * VRChat 商城（旧版 `src/views/Tools/VRChatStore.vue` + `composables/useStoreShelves.js`）。
 *
 * 这里只放常量；纯逻辑在 `vrchatStoreModel.ts`，命令调用在 `vrchatStoreService.ts`。
 */

/**
 * 三家 VRChat 官方店铺（旧版 `VRCHAT_STORE_IDS`）。
 *
 * 旧版逐店铺请求 `economy/store/shelves`（`fetch=public` + `hydrateListings=true`，
 * 新版后端已固定这两个参数）后 `flatMap` 合并，前端保留同样的顺序。
 */
export const VRCHAT_STORE_IDS = [
    'esto_00000000-0000-0000-0000-000000000000',
    'esto_00000000-0000-0000-0000-000000000001',
    'esto_00000000-0000-0000-0000-000000000002'
] as const;

/** 购买记录分页大小（旧版 `getAllProductPurchases` 固定 `n: 50`）。 */
export const STORE_PURCHASE_PAGE_SIZE = 50;

/**
 * 翻页安全上限（2000 条）。
 *
 * 旧版 `processBulk(N: 0)` 没有上限；这里只防接口异常（每页都恰好满页）时无限翻页，
 * 正常账号的购买记录远小于该页数。
 */
export const STORE_PURCHASE_MAX_PAGES = 40;

/** 免费物品提示：登录后首次检查延迟（旧版 `nextBundleCheck: 60` 秒）。 */
export const FREE_STORE_FIRST_CHECK_DELAY_MS = 60_000;

/** 免费物品提示：后续检查间隔（旧版 `nextBundleCheck = 10800` 秒 = 3 小时）。 */
export const FREE_STORE_CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000;

/**
 * 免费物品提示开关（旧版 `VRCX_freeStoreItemNotifications`，默认 true）。
 *
 * 键名带不带 `VRCX_` 前缀都指向同一行配置（configRepository 会归一化）。
 */
export const FREE_STORE_NOTIFICATIONS_CONFIG_KEY =
    'VRCX_freeStoreItemNotifications';

/** i18n 命名空间（沿用旧版键名，主会话补进 `src/localization/**`）。 */
export const STORE_I18N = 'view.tools.marketplace';
export const FREE_STORE_I18N = 'dialog.free_store_item_dialog';
