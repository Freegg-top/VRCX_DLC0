use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock, Weak};

use serde_json::{json, Value};
use vrcx_0_application_core::{ConfigStore, Error, Result, RuntimeAuthScopeSnapshot};
use vrcx_0_contracts::vrchat_api::{VrchatJsonResponse, VrchatResponse, VrchatScope};
use vrcx_0_contracts::vrchat_requests::FreeStoreListingsCheckOutput;
use vrcx_0_core::json::{scalar_text_array, JsonExt, RawJson};
use vrcx_0_core::vrchat_endpoints::VRCHAT_API_DEFAULT_ENDPOINT;
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_protocol::economy::{
    balance_get_input, licensed_avatars_get_input, purchase_listing_input, purchases_get_input,
    store_get_input, store_shelves_get_input, transactions_get_input, STORE_SHELVES_PUBLIC_FETCH,
    VRCHAT_STORE_IDS,
};
use vrcx_0_vrchat_protocol::users::profile_get_input;

use crate::accounts::acting_target;
use crate::scope_gate::ScopeGate;

use super::VrchatRemoteFacade;

const FREE_STORE_PURCHASE_PAGE_SIZE: i32 = 50;
/// 旧版 `processBulk(N = 0)` 会一直翻页到不足一页；这里保留同样的停止条件，
/// 只加一个防御性上限（5000 条 purchases），避免异常服务端无限翻页。
const FREE_STORE_MAX_PURCHASE_PAGES: usize = 100;
const FREE_STORE_GATE: ScopeGate = ScopeGate::new("VRChat free store listings");
const FREE_STORE_FAILURES_KEY_PREFIX: &str = "VRCX_failedFreeListingIds_";

impl VrchatRemoteFacade {
    /// licensed（已授权）模型列表；`acting_user_id` 为 Some(其他已保存账号)
    /// 时用该账号的隔离客户端取数（缺省 = 主会话，零回归）。
    pub async fn licensed_avatars(
        &self,
        n: i32,
        offset: i32,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        self.execute_as(
            "app__vrchat_economy_licensed_avatars_get",
            "Getting licensed avatars.",
            licensed_avatars_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), n, offset),
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    /// 指定店铺的货架列表（`GET economy/store/shelves`）。
    ///
    /// 旧版商城页固定用 `fetch=public` + `hydrateListings=true`；这里沿用，
    /// 由前端逐个传入三家官方店铺 id（见 [`VRCHAT_STORE_IDS`]）。
    pub async fn store_shelves(
        &self,
        store_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let (store_id, request) = store_shelves_get_input(
            VRCHAT_API_DEFAULT_ENDPOINT.into(),
            store_id,
            STORE_SHELVES_PUBLIC_FETCH.to_string(),
            true,
        )?;
        self.execute_as(
            "app__vrchat_economy_store_shelves_get",
            format!("Getting shelves for store {store_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    /// 购买 listing（`POST economy/purchase/listing`，写操作）。
    ///
    /// `total_price` 由前端按展示价传入（免费领取为 0）；`quantity` 旧版固定 1。
    pub async fn purchase_listing(
        &self,
        listing_id: String,
        total_price: i32,
        quantity: i32,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let (listing_id, request) = purchase_listing_input(
            VRCHAT_API_DEFAULT_ENDPOINT.into(),
            listing_id,
            total_price,
            quantity,
        )?;
        self.execute_as(
            "app__vrchat_economy_purchase_listing_post",
            format!("Purchasing listing {listing_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    /// 账号维度的购买记录（`GET economy/purchases`，旧版 `getAllProductPurchases`）。
    ///
    /// `acting_user_id` 为 Some(其他账号) 时，buyerId 会被锁定为该账号，
    /// 防止前端传入别的 id；缺省 / 同会话账号保持原有行为（买家 id 由调用方传入）。
    pub async fn economy_purchases(
        &self,
        buyer_id: String,
        n: i32,
        offset: i32,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let buyer_id =
            match acting_target(acting_user_id, &self.auth_scope.snapshot().current_user_id) {
                Some(owner) => owner.as_str().trim().to_string(),
                None => buyer_id,
            };
        let (buyer_id, request) =
            purchases_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), buyer_id, n, offset)?;
        self.execute_as(
            "app__vrchat_economy_purchases_get",
            format!("Getting purchases for {buyer_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn economy_transactions(&self, user_id: String, n: i32) -> Result<VrchatResponse> {
        let (user_id, request) =
            transactions_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), user_id, n)?;
        self.execute(
            "app__vrchat_economy_transactions_get",
            format!("Getting credit transactions for {user_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    /// 账号维度的 VRChat Credits 余额（`GET user/{id}/economy/balance`）。
    ///
    /// `acting_user_id` 为 Some(其他账号) 时路径里的 user id 会被锁定为该账号。
    pub async fn economy_balance(
        &self,
        user_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let user_id =
            match acting_target(acting_user_id, &self.auth_scope.snapshot().current_user_id) {
                Some(owner) => owner.as_str().trim().to_string(),
                None => user_id,
            };
        let (user_id, request) = balance_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), user_id)?;
        self.execute_as(
            "app__vrchat_economy_balance_get",
            format!("Getting credit balance for {user_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn economy_store(&self, store_id: String) -> Result<VrchatResponse> {
        let (store_id, request) = store_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), store_id)?;
        self.execute(
            "app__vrchat_economy_store_get",
            format!("Getting store {store_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    /// 免费商店物品检查（旧版 `checkFreeStoreItems` 的后端口径）。
    ///
    /// 触发仍由前端按旧版节奏调用（登录后、开关打开、每 3 小时一次）；
    /// 这里负责旧版全部过滤语义 + 会话内去重 + 失败列表持久化过滤。
    ///
    /// 返回的 listing 是**本次新发现**的免费物品；同一进程内已返回过的
    /// listing 不会再次出现（对应旧版 `shownFreeListingIds`），进程重启后重置。
    pub async fn free_store_listings_check(
        &self,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<FreeStoreListingsCheckOutput> {
        let expected_scope = self.auth_scope.snapshot();
        let acting_owner = acting_target(acting_user_id, &expected_scope.current_user_id).cloned();
        let is_acting = acting_owner.is_some();
        let owner = acting_owner
            .unwrap_or_else(|| OwnerId::new(expected_scope.current_user_id.trim().to_string()));
        if owner.is_empty() {
            return Err(Error::Custom(
                "VRChat free store check requires an authenticated user.".into(),
            ));
        }
        if !is_acting && !expected_scope.active {
            return Err(Error::Custom(
                "VRChat free store check requires an authenticated session.".into(),
            ));
        }

        let vrc_plus = self
            .free_store_vrc_plus(&owner, acting_user_id, &expected_scope, is_acting)
            .await?;
        let shelves = self
            .free_store_shelves(acting_user_id, &expected_scope, is_acting)
            .await?;
        let purchases = self
            .free_store_purchases(&owner, acting_user_id, &expected_scope, is_acting)
            .await?;
        let failed_listing_ids = self.failed_free_listing_ids(&owner)?;

        // 会话内去重（旧版 shownFreeListingIds）：锁内「筛选 + 标记」原子完成，
        // 两个并发检查不会把同一 listing 各返回一次。
        let mut shown = self
            .shown_free_listing_ids
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let shown_for_owner = shown.entry(owner.as_str().to_string()).or_default();
        let listings = select_new_free_listings(
            &shelves,
            &purchases,
            owner.as_str(),
            vrc_plus,
            shown_for_owner,
            &failed_listing_ids,
        );
        drop(shown);

        Ok(FreeStoreListingsCheckOutput {
            owner_user_id: owner,
            vrc_plus,
            listings: listings.into_iter().map(RawJson::from).collect(),
        })
    }

    /// 记录免费商店领取失败的 listing id（旧版 `addFailedFreeListingIds`）。
    ///
    /// 配置键 `VRCX_failedFreeListingIds_<userId>`，值为 JSON 字符串数组；
    /// 与旧版一样只增不减（失败过的 listing 不会再提示）。
    /// 「读配置 → 合并 → 写配置」这一段由 [`merge_free_listing_failures`]
    /// 进程内按账号加锁串行，并发调用不会互相覆盖丢 id。
    /// 返回本次真正新增的 id 数量。
    pub fn add_free_store_listing_failures(
        &self,
        listing_ids: Vec<String>,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<u32> {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        let owner = acting_target(acting_user_id, &active_user_id)
            .map(|owner| OwnerId::new(owner.as_str().trim().to_string()))
            .unwrap_or_else(|| OwnerId::new(active_user_id.trim().to_string()));
        if owner.is_empty() {
            return Err(Error::Custom(
                "VRChat free store failures require an authenticated user.".into(),
            ));
        }
        let ids = normalize_failure_listing_ids(listing_ids);
        if ids.is_empty() {
            return Ok(0);
        }

        let config = self.free_store_config()?;
        let key = free_listing_failures_key(&owner);
        merge_free_listing_failures(config.as_ref(), &key, ids)
    }

    fn free_store_config(&self) -> Result<&Arc<dyn ConfigStore>> {
        self.config.as_ref().ok_or_else(|| {
            Error::Custom(
                "VRChat free store listings are unavailable on this host (config store is not assembled)."
                    .into(),
            )
        })
    }

    fn failed_free_listing_ids(&self, owner: &OwnerId) -> Result<HashSet<String>> {
        let config = self.free_store_config()?;
        let key = free_listing_failures_key(owner);
        Ok(scalar_text_array(Some(&config.get_json(&key, json!([]))?))
            .into_iter()
            .collect())
    }

    /// 旧版 `currentUser.$isVRCPlus`：当前账号 tags 是否包含 `system_supporter`。
    ///
    /// 主会话优先读实时快照（等价旧版缓存的 currentUser）；读不到时回退到
    /// `GET profile/{id}?asSelf=true`。副账号没有本地快照，直接请求该账号。
    async fn free_store_vrc_plus(
        &self,
        owner: &OwnerId,
        acting_user_id: Option<&OwnerId>,
        expected_scope: &RuntimeAuthScopeSnapshot,
        is_acting: bool,
    ) -> Result<bool> {
        if !is_acting {
            if let Some(snapshot) = self.realtime.current_user_snapshot() {
                let snapshot_user_id = snapshot
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .trim();
                if snapshot_user_id == owner.as_str() {
                    return Ok(profile_has_vrc_plus(&snapshot));
                }
            }
        }

        let (_, request) = profile_get_input(
            VRCHAT_API_DEFAULT_ENDPOINT.into(),
            owner.as_str().to_string(),
            true,
        )?;
        let response = self
            .execute_as(
                "app__vrchat_economy_free_store_listings_check",
                format!("Checking VRC+ status for {owner}."),
                request,
                VrchatScope::Vrchat,
                acting_user_id,
            )
            .await?;
        if !is_acting {
            FREE_STORE_GATE.ensure_matches(&self.auth_scope, expected_scope)?;
        }
        let profile = parse_response_json(response, "VRChat free store profile request failed")?;
        Ok(profile_has_vrc_plus(&profile))
    }

    async fn free_store_shelves(
        &self,
        acting_user_id: Option<&OwnerId>,
        expected_scope: &RuntimeAuthScopeSnapshot,
        is_acting: bool,
    ) -> Result<Vec<Value>> {
        let mut shelves = Vec::new();
        for store_id in VRCHAT_STORE_IDS {
            if !is_acting {
                FREE_STORE_GATE.ensure_matches(&self.auth_scope, expected_scope)?;
            }
            let (store_id, request) = store_shelves_get_input(
                VRCHAT_API_DEFAULT_ENDPOINT.into(),
                store_id.to_string(),
                STORE_SHELVES_PUBLIC_FETCH.to_string(),
                true,
            )?;
            let response = self
                .execute_as(
                    "app__vrchat_economy_free_store_listings_check",
                    format!("Checking free listings for store {store_id}."),
                    request,
                    VrchatScope::Vrchat,
                    acting_user_id,
                )
                .await?;
            if !is_acting {
                FREE_STORE_GATE.ensure_matches(&self.auth_scope, expected_scope)?;
            }
            shelves.extend(parse_response_array(
                response,
                "VRChat store shelves request failed",
            )?);
        }
        Ok(shelves)
    }

    async fn free_store_purchases(
        &self,
        owner: &OwnerId,
        acting_user_id: Option<&OwnerId>,
        expected_scope: &RuntimeAuthScopeSnapshot,
        is_acting: bool,
    ) -> Result<Vec<Value>> {
        collect_paged_json_arrays(
            FREE_STORE_PURCHASE_PAGE_SIZE,
            FREE_STORE_MAX_PURCHASE_PAGES,
            |offset| async move {
                if !is_acting {
                    FREE_STORE_GATE.ensure_matches(&self.auth_scope, expected_scope)?;
                }
                let (_, request) = purchases_get_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    owner.as_str().to_string(),
                    FREE_STORE_PURCHASE_PAGE_SIZE,
                    offset,
                )?;
                let response = self
                    .execute_as(
                        "app__vrchat_economy_free_store_listings_check",
                        format!("Checking purchases for {owner}."),
                        request,
                        VrchatScope::Vrchat,
                        acting_user_id,
                    )
                    .await?;
                if !is_acting {
                    FREE_STORE_GATE.ensure_matches(&self.auth_scope, expected_scope)?;
                }
                parse_response_array(response, "VRChat purchases request failed")
            },
        )
        .await
    }
}

fn free_listing_failures_key(owner: &OwnerId) -> String {
    format!("{FREE_STORE_FAILURES_KEY_PREFIX}{}", owner.as_str())
}

/// 失败 id 归一化：trim + 丢空串（与旧版写配置前一致）。
fn normalize_failure_listing_ids(listing_ids: Vec<String>) -> Vec<String> {
    listing_ids
        .into_iter()
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty())
        .collect()
}

/// 失败列表的「读配置 → 合并 → 写配置」临界区。
///
/// 并发调用（例如两个账号 / 两次领取失败同时落盘）若不加锁会读到同一份旧值、
/// 各自写回自己的快照，后写的覆盖先写的 → 丢掉 listing id，被丢的 id 之后
/// 会被当成「新物品」反复提示且永远写不进失败列表（领取失败永久重试）。
/// 这里按配置键（= 账号）加锁串行；锁只覆盖同步的配置读写，不含 await。
///
/// 注意：与 `shown_free_listing_ids` 是**两把不同的锁**。`free_store_listings_check`
/// 先读失败列表、后拿 shown 锁，本函数也不会去碰 shown 集合，不存在嵌套加锁。
fn merge_free_listing_failures(
    config: &dyn ConfigStore,
    key: &str,
    ids: Vec<String>,
) -> Result<u32> {
    if ids.is_empty() {
        return Ok(0);
    }
    with_free_listing_failures_lock(key, || {
        let mut existing = scalar_text_array(Some(&config.get_json(key, json!([]))?));
        let mut seen = existing.iter().cloned().collect::<HashSet<_>>();
        let mut added = 0_u32;
        for id in ids {
            if seen.insert(id.clone()) {
                existing.push(id);
                added = added.saturating_add(1);
            }
        }
        if added > 0 {
            config.set_json(key, &json!(existing))?;
        }
        Ok(added)
    })
}

type FreeListingFailuresLockMap = HashMap<String, Weak<Mutex<()>>>;

/// 进程内按配置键复用的互斥锁（同一套「Weak 复用 + 清理」写法见
/// `persistence/src/activity_page/lock.rs`）。
fn with_free_listing_failures_lock<T>(key: &str, operation: impl FnOnce() -> T) -> T {
    static LOCKS: OnceLock<Mutex<FreeListingFailuresLockMap>> = OnceLock::new();
    let lock = {
        let mut locks = LOCKS
            .get_or_init(|| Mutex::new(FreeListingFailuresLockMap::new()))
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        locks.retain(|_, lock| lock.strong_count() > 0);
        locks.get(key).and_then(Weak::upgrade).unwrap_or_else(|| {
            let lock = Arc::new(Mutex::new(()));
            locks.insert(key.to_string(), Arc::downgrade(&lock));
            lock
        })
    };
    let _guard = lock.lock().unwrap_or_else(|error| error.into_inner());
    operation()
}

/// 旧版 `processBulk({ N: 0 })` / 前端 `fetchAllPurchases` 的翻页骨架。
///
/// - `offset` 从 0 开始，每页按**本页实际返回条数**递增（旧版 `params.offset += batchSize`），
///   不能用 `页序号 * 页大小`：服务端返回条数与请求页大小不一致时固定步长会跳记录；
/// - 本页条数 < `page_size`（含空页）即停——不足一页说明已经到尾页；
/// - 最多请求 `max_pages` 页：旧版没有这个上限，这里保留既有的防御性上限，
///   避免异常服务端一直返回满页导致无限翻页。
async fn collect_paged_json_arrays<F, Fut>(
    page_size: i32,
    max_pages: usize,
    mut fetch_page: F,
) -> Result<Vec<Value>>
where
    F: FnMut(i32) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>>>,
{
    let page_size = page_size.max(1);
    let mut rows = Vec::new();
    let mut offset = 0_i32;
    for _ in 0..max_pages {
        let batch = fetch_page(offset).await?;
        let batch_len = batch.len();
        rows.extend(batch);
        if batch_len < page_size as usize {
            break;
        }
        offset = offset.saturating_add(i32::try_from(batch_len).unwrap_or(i32::MAX));
    }
    Ok(rows)
}

fn parse_response_json(response: VrchatResponse, action: &str) -> Result<Value> {
    let parsed = VrchatJsonResponse::parse(response.status, &response.data);
    if parsed.is_failure() {
        return Err(Error::Custom(parsed.error_message_or(action)));
    }
    Ok(parsed.json)
}

fn parse_response_array(response: VrchatResponse, action: &str) -> Result<Vec<Value>> {
    let json = parse_response_json(response, action)?;
    json.as_array()
        .cloned()
        .ok_or_else(|| Error::Custom(format!("{action}: expected a JSON array response.")))
}

/// 账号是否 VRC+（前端 `profileHasVrcPlus` 同口径）。
///
/// 三种响应体都要认：
/// - 实时快照 / `GET users/{id}`：带 `tags`（旧版 `$isVRCPlus` 由它派生）；
/// - `GET profile/{id}?asSelf=true`（副账号读自身资料）：**没有 `tags`**，
///   只有 `hasVrcPlus` 布尔 + `trustTags` —— 只看 `tags` 会把 VRC+ 会员判成非会员，
///   导致免费商店漏掉 VRC+ 专属物品、商城按原价扣费。
fn profile_has_vrc_plus(profile: &Value) -> bool {
    if profile.get("hasVrcPlus").and_then(Value::as_bool) == Some(true) {
        return true;
    }
    if profile.get("$isVRCPlus").and_then(Value::as_bool) == Some(true) {
        return true;
    }
    profile
        .get("tags")
        .and_then(Value::as_array)
        .is_some_and(|tags| {
            tags.iter()
                .any(|tag| tag.as_str() == Some("system_supporter"))
        })
}

/// 旧版 `checkFreeStoreItems` 的筛选主体（纯函数，便于逐条对齐口径）。
fn select_new_free_listings(
    shelves: &[Value],
    purchases: &[Value],
    owner_user_id: &str,
    vrc_plus: bool,
    shown: &mut HashSet<String>,
    failed_listing_ids: &HashSet<String>,
) -> Vec<Value> {
    let (owned_listing_ids, owned_product_ids) = owned_ids_from_purchases(purchases, owner_user_id);
    let mut free_listings = Vec::new();
    let mut batch_listing_ids = HashSet::new();
    for shelf in shelves {
        let Some(listings) = shelf.get("listings").and_then(Value::as_array) else {
            continue;
        };
        for listing in listings {
            let Some(listing_id) = listing_id_of(listing) else {
                continue;
            };
            if !listing
                .get("active")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                continue;
            }
            if effective_listing_price(listing, vrc_plus) != 0 {
                continue;
            }
            if is_listing_owned(listing, &owned_listing_ids, &owned_product_ids) {
                continue;
            }
            if shown.contains(listing_id) || failed_listing_ids.contains(listing_id) {
                continue;
            }
            if !batch_listing_ids.insert(listing_id.to_string()) {
                continue;
            }
            free_listings.push(listing.clone());
        }
    }
    // 旧版在 bundle 过滤之前就把所有免费 listing 标记为「已展示」。
    for listing in &free_listings {
        if let Some(listing_id) = listing_id_of(listing) {
            shown.insert(listing_id.to_string());
        }
    }
    free_listings
        .iter()
        .filter(|listing| !listing_is_in_bundle(listing, &free_listings))
        .cloned()
        .collect()
}

/// 旧版 `userStore.activePurchases` + `ownedListingIds` / `ownedProductIds`。
fn owned_ids_from_purchases(
    purchases: &[Value],
    owner_user_id: &str,
) -> (HashSet<String>, HashSet<String>) {
    let mut owned_listing_ids = HashSet::new();
    let mut owned_product_ids = HashSet::new();
    for purchase in purchases {
        if purchase.get("purchaseActive").and_then(Value::as_bool) != Some(true) {
            continue;
        }
        if purchase
            .get("buyerId")
            .and_then(Value::as_str)
            .map(str::trim)
            != Some(owner_user_id.trim())
        {
            continue;
        }
        if let Some(listing_id) = purchase
            .get("listingId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
        {
            owned_listing_ids.insert(listing_id.to_string());
        }
        for product in purchase
            .get("products")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if let Some(product_id) = product
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|id| !id.is_empty())
            {
                owned_product_ids.insert(product_id.to_string());
            }
        }
    }
    (owned_listing_ids, owned_product_ids)
}

/// 旧版 `getEffectiveListingPrice`：VRC+ 用折扣价（含 0），否则用原价。
fn effective_listing_price(listing: &Value, vrc_plus: bool) -> i64 {
    let regular_price = listing.i64_field("priceTokens").unwrap_or(0);
    if vrc_plus {
        if let Some(discount_price) = listing.i64_field("vrcPlusDiscountPrice") {
            return discount_price;
        }
    }
    regular_price
}

/// 旧版 `isListingOwned`：listingId 命中，或全部 productIds 都已拥有。
fn is_listing_owned(
    listing: &Value,
    owned_listing_ids: &HashSet<String>,
    owned_product_ids: &HashSet<String>,
) -> bool {
    if listing_id_of(listing).is_some_and(|id| owned_listing_ids.contains(id)) {
        return true;
    }
    let product_ids = listing_product_ids(listing);
    !product_ids.is_empty() && product_ids.iter().all(|id| owned_product_ids.contains(id))
}

/// 旧版 `isListingInBundle`：同批免费 listing 里存在一个更大的 bundle
/// （productIds 严格更多且完整包含当前 listing 的 productIds）时视为子项。
fn listing_is_in_bundle(listing: &Value, free_listings: &[Value]) -> bool {
    let product_ids = listing_product_ids(listing);
    if product_ids.is_empty() {
        return false;
    }
    let listing_id = listing_id_of(listing);
    free_listings.iter().any(|other| {
        if listing_id_of(other) == listing_id {
            return false;
        }
        let other_product_ids = listing_product_ids(other);
        other_product_ids.len() > product_ids.len()
            && product_ids.iter().all(|id| other_product_ids.contains(id))
    })
}

fn listing_product_ids(listing: &Value) -> Vec<String> {
    scalar_text_array(listing.get("productIds"))
        .into_iter()
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty())
        .collect()
}

fn listing_id_of(listing: &Value) -> Option<&str> {
    listing
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Barrier;
    use std::time::Duration;

    use super::*;

    fn shelf(listings: Vec<Value>) -> Value {
        json!({ "id": "shl_1", "listings": listings })
    }

    fn listing(id: &str, active: bool, price: i64, product_ids: &[&str]) -> Value {
        json!({
            "id": id,
            "active": active,
            "priceTokens": price,
            "vrcPlusDiscountPrice": null,
            "productIds": product_ids,
        })
    }

    #[test]
    fn free_check_matches_the_legacy_filter_and_marks_listings_as_shown() {
        let shelves = vec![shelf(vec![
            listing("prod_free", true, 0, &["prd_a"]),
            listing("prod_paid", true, 100, &["prd_b"]),
            listing("prod_inactive", false, 0, &["prd_c"]),
        ])];
        let purchases = vec![json!({
            "purchaseActive": true,
            "buyerId": "usr_owner",
            "listingId": "prod_owned_listing",
            "products": [{"id": "prd_d"}],
        })];
        let mut shown = HashSet::new();
        let failed = HashSet::new();

        let listings = select_new_free_listings(
            &shelves,
            &purchases,
            "usr_owner",
            false,
            &mut shown,
            &failed,
        );

        assert_eq!(listings.len(), 1);
        assert_eq!(
            listings[0].get("id").and_then(Value::as_str),
            Some("prod_free")
        );
        assert!(shown.contains("prod_free"));
        assert!(!shown.contains("prod_paid"));
        assert!(!shown.contains("prod_inactive"));
    }

    #[test]
    fn vrc_plus_discount_price_participates_in_the_free_check() {
        let mut discounted = listing("prod_discounted", true, 100, &[]);
        discounted["vrcPlusDiscountPrice"] = json!(0);

        let mut shown = HashSet::new();
        let failed = HashSet::new();
        let non_supporter = select_new_free_listings(
            &[shelf(vec![discounted.clone()])],
            &[],
            "usr_owner",
            false,
            &mut shown,
            &failed,
        );
        assert!(non_supporter.is_empty());
        assert!(!shown.contains("prod_discounted"));

        let supporter = select_new_free_listings(
            &[shelf(vec![discounted])],
            &[],
            "usr_owner",
            true,
            &mut shown,
            &failed,
        );
        assert_eq!(supporter.len(), 1);
        assert_eq!(
            supporter[0].get("id").and_then(Value::as_str),
            Some("prod_discounted")
        );
    }

    #[test]
    fn owned_listing_or_fully_owned_products_are_skipped() {
        let shelves = vec![shelf(vec![
            json!({
                "id": "prod_same_listing",
                "active": true,
                "priceTokens": 0,
                "productIds": [],
            }),
            json!({
                "id": "prod_all_products",
                "active": true,
                "priceTokens": 0,
                "productIds": ["prd_1", "prd_2"],
            }),
            json!({
                "id": "prod_some_products",
                "active": true,
                "priceTokens": 0,
                "productIds": ["prd_1", "prd_3"],
            }),
        ])];
        let purchases = vec![
            json!({
                "purchaseActive": true,
                "buyerId": "usr_owner",
                "listingId": "prod_same_listing",
                "products": [{"id": "prd_1"}, {"id": "prd_2"}],
            }),
            // 非 active / 其他买家不能计入已拥有。
            json!({
                "purchaseActive": false,
                "buyerId": "usr_owner",
                "listingId": "prod_some_products",
                "products": [{"id": "prd_3"}],
            }),
            json!({
                "purchaseActive": true,
                "buyerId": "usr_other",
                "listingId": "prod_some_products",
                "products": [{"id": "prd_3"}],
            }),
        ];
        let mut shown = HashSet::new();
        let failed = HashSet::new();

        let listings = select_new_free_listings(
            &shelves,
            &purchases,
            "usr_owner",
            false,
            &mut shown,
            &failed,
        );

        assert_eq!(listings.len(), 1);
        assert_eq!(
            listings[0].get("id").and_then(Value::as_str),
            Some("prod_some_products")
        );
    }

    #[test]
    fn failed_and_previously_shown_listings_are_skipped() {
        let shelves = vec![shelf(vec![
            listing("prod_shown", true, 0, &[]),
            listing("prod_failed", true, 0, &[]),
            listing("prod_new", true, 0, &[]),
        ])];
        let mut shown = HashSet::from(["prod_shown".to_string()]);
        let failed = HashSet::from(["prod_failed".to_string()]);

        let listings =
            select_new_free_listings(&shelves, &[], "usr_owner", false, &mut shown, &failed);

        assert_eq!(listings.len(), 1);
        assert_eq!(
            listings[0].get("id").and_then(Value::as_str),
            Some("prod_new")
        );
        // 之前展示过 / 失败过的 id 仍然保留在去重集合里。
        assert!(shown.contains("prod_shown"));
    }

    #[test]
    fn free_items_contained_in_a_larger_free_bundle_are_not_prompted() {
        let shelves = vec![shelf(vec![
            json!({
                "id": "prod_item_a",
                "active": true,
                "priceTokens": 0,
                "productIds": ["prd_a"],
            }),
            json!({
                "id": "prod_item_b",
                "active": true,
                "priceTokens": 0,
                "productIds": ["prd_b"],
            }),
            json!({
                "id": "prod_free_bundle",
                "active": true,
                "priceTokens": 0,
                "productIds": ["prd_a", "prd_b"],
            }),
        ])];
        let mut shown = HashSet::new();
        let failed = HashSet::new();

        let listings =
            select_new_free_listings(&shelves, &[], "usr_owner", false, &mut shown, &failed);

        assert_eq!(listings.len(), 1);
        assert_eq!(
            listings[0].get("id").and_then(Value::as_str),
            Some("prod_free_bundle")
        );
        // 旧版在 bundle 过滤前就标记 shown：子项也不会在下一轮冒出来。
        assert!(shown.contains("prod_item_a"));
        assert!(shown.contains("prod_item_b"));
        assert!(shown.contains("prod_free_bundle"));
    }

    #[test]
    fn a_paid_bundle_does_not_hide_its_free_child_from_the_check() {
        let shelves = vec![shelf(vec![
            json!({
                "id": "prod_item_a",
                "active": true,
                "priceTokens": 0,
                "productIds": ["prd_a"],
            }),
            json!({
                "id": "prod_paid_bundle",
                "active": true,
                "priceTokens": 500,
                "productIds": ["prd_a", "prd_b"],
            }),
        ])];
        let mut shown = HashSet::new();
        let failed = HashSet::new();

        let listings =
            select_new_free_listings(&shelves, &[], "usr_owner", false, &mut shown, &failed);

        assert_eq!(listings.len(), 1);
        assert_eq!(
            listings[0].get("id").and_then(Value::as_str),
            Some("prod_item_a")
        );
    }

    #[test]
    fn duplicate_listing_ids_across_shelves_are_reported_once() {
        let listing = listing("prod_duplicate", true, 0, &[]);
        let shelves = vec![shelf(vec![listing.clone()]), shelf(vec![listing])];
        let mut shown = HashSet::new();
        let failed = HashSet::new();

        let listings =
            select_new_free_listings(&shelves, &[], "usr_owner", false, &mut shown, &failed);

        assert_eq!(listings.len(), 1);
    }

    #[test]
    fn vrc_plus_status_reads_the_system_supporter_tag() {
        assert!(profile_has_vrc_plus(&json!({
            "tags": ["system_trust_known", "system_supporter"],
        })));
        assert!(!profile_has_vrc_plus(&json!({
            "tags": ["system_trust_known"],
        })));
        assert!(!profile_has_vrc_plus(&json!({})));
    }

    #[test]
    fn vrc_plus_status_reads_has_vrc_plus_from_the_self_profile() {
        // 实测 `GET profile/{id}?asSelf=true` 的响应没有 `tags`，只有 `hasVrcPlus`。
        assert!(profile_has_vrc_plus(&json!({
            "id": "usr_supporter",
            "hasVrcPlus": true,
            "trustTags": ["system_trust_basic", "system_trust_legend"],
        })));
        assert!(!profile_has_vrc_plus(&json!({
            "id": "usr_plain",
            "hasVrcPlus": false,
            "trustTags": ["system_trust_basic", "system_trust_known"],
        })));
        // trustTags 里的 system_supporter 不算（旧版口径只看 tags）。
        assert!(!profile_has_vrc_plus(&json!({
            "trustTags": ["system_supporter"],
        })));
        assert!(profile_has_vrc_plus(&json!({ "$isVRCPlus": true })));
    }

    #[test]
    fn failed_listing_config_key_matches_the_legacy_per_user_key() {
        assert_eq!(
            free_listing_failures_key(&OwnerId::new("usr_123")),
            "VRCX_failedFreeListingIds_usr_123"
        );
    }

    fn purchase_page(range: std::ops::Range<usize>) -> Vec<Value> {
        range
            .map(|index| {
                json!({
                    "purchaseId": format!("pch_{index:04}"),
                    "purchaseActive": true,
                    "buyerId": "usr_owner",
                    "listingId": format!("prod_{index:04}"),
                    "products": [],
                })
            })
            .collect()
    }

    fn purchase_ids(rows: &[Value]) -> Vec<String> {
        rows.iter()
            .filter_map(|row| row.get("purchaseId").and_then(Value::as_str))
            .map(str::to_string)
            .collect()
    }

    fn expected_purchase_ids(range: std::ops::Range<usize>) -> Vec<String> {
        range.map(|index| format!("pch_{index:04}")).collect()
    }

    #[tokio::test]
    async fn purchase_paging_advances_the_offset_by_the_actual_page_length() {
        let dataset = Arc::new(purchase_page(0..200));
        let offsets = Arc::new(Mutex::new(Vec::new()));
        // 前两页满页、第三页只有 40 条：offset 必须是 0 → 50 → 100（累计实际条数）。
        let page_lengths = [50_usize, 50, 40];
        let rows = collect_paged_json_arrays(FREE_STORE_PURCHASE_PAGE_SIZE, 100, |offset| {
            let dataset = Arc::clone(&dataset);
            let offsets = Arc::clone(&offsets);
            async move {
                offsets
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .push(offset);
                let start = offset as usize;
                let page_index = start / FREE_STORE_PURCHASE_PAGE_SIZE as usize;
                let len = page_lengths.get(page_index).copied().unwrap_or(0);
                let end = (start + len).min(dataset.len());
                Ok(dataset[start..end].to_vec())
            }
        })
        .await
        .expect("paged purchases");

        assert_eq!(
            *offsets.lock().unwrap_or_else(|error| error.into_inner()),
            vec![0, 50, 100]
        );
        assert_eq!(rows.len(), 140);
        assert_eq!(purchase_ids(&rows), expected_purchase_ids(0..140));
    }

    #[tokio::test]
    async fn purchase_paging_stops_on_a_short_or_empty_page() {
        // 第一页只有 30 条（服务端其实还有数据）也要停：与旧版 / 前端同口径。
        let dataset = Arc::new(purchase_page(0..200));
        let offsets = Arc::new(Mutex::new(Vec::new()));
        let rows = collect_paged_json_arrays(FREE_STORE_PURCHASE_PAGE_SIZE, 100, |offset| {
            let dataset = Arc::clone(&dataset);
            let offsets = Arc::clone(&offsets);
            async move {
                offsets
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .push(offset);
                let start = offset as usize;
                let end = (start + 30).min(dataset.len());
                Ok(dataset[start..end].to_vec())
            }
        })
        .await
        .expect("short page");
        assert_eq!(
            *offsets.lock().unwrap_or_else(|error| error.into_inner()),
            vec![0]
        );
        assert_eq!(rows.len(), 30);

        // 空页第一页就停，不会继续发请求。
        let offsets = Arc::new(Mutex::new(Vec::new()));
        let rows = collect_paged_json_arrays(FREE_STORE_PURCHASE_PAGE_SIZE, 100, |offset| {
            let offsets = Arc::clone(&offsets);
            async move {
                offsets
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .push(offset);
                Ok(Vec::new())
            }
        })
        .await
        .expect("empty page");
        assert!(rows.is_empty());
        assert_eq!(
            *offsets.lock().unwrap_or_else(|error| error.into_inner()),
            vec![0]
        );
    }

    #[tokio::test]
    async fn purchase_paging_keeps_the_defensive_page_cap() {
        let offsets = Arc::new(Mutex::new(Vec::new()));
        let rows = collect_paged_json_arrays(
            FREE_STORE_PURCHASE_PAGE_SIZE,
            FREE_STORE_MAX_PURCHASE_PAGES,
            |offset| {
                let offsets = Arc::clone(&offsets);
                async move {
                    offsets
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .push(offset);
                    let start = offset as usize;
                    Ok(purchase_page(
                        start..start + FREE_STORE_PURCHASE_PAGE_SIZE as usize,
                    ))
                }
            },
        )
        .await
        .expect("capped purchases");

        assert_eq!(
            rows.len(),
            FREE_STORE_PURCHASE_PAGE_SIZE as usize * FREE_STORE_MAX_PURCHASE_PAGES
        );
        let offsets = offsets.lock().unwrap_or_else(|error| error.into_inner());
        assert_eq!(offsets.len(), FREE_STORE_MAX_PURCHASE_PAGES);
        assert_eq!(
            offsets.last().copied(),
            Some(
                (FREE_STORE_MAX_PURCHASE_PAGES as i32 - 1)
                    .saturating_mul(FREE_STORE_PURCHASE_PAGE_SIZE)
            )
        );
    }

    #[tokio::test]
    async fn purchase_paging_offsets_follow_the_served_row_count() {
        // 服务端每页返回 60 条（多于请求的 50 条）时下一页 offset 必须是 60；
        // 若按「页序号 * 页大小」会重复抓 50..60 并漏掉 110..120。
        let offsets = Arc::new(Mutex::new(Vec::new()));
        let rows = collect_paged_json_arrays(FREE_STORE_PURCHASE_PAGE_SIZE, 3, |offset| {
            let offsets = Arc::clone(&offsets);
            async move {
                offsets
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .push(offset);
                let start = offset as usize;
                Ok(purchase_page(start..start + 60))
            }
        })
        .await
        .expect("over-returning purchases");

        assert_eq!(
            *offsets.lock().unwrap_or_else(|error| error.into_inner()),
            vec![0, 60, 120]
        );
        assert_eq!(purchase_ids(&rows), expected_purchase_ids(0..180));
    }

    #[tokio::test]
    async fn paged_purchases_still_deduplicate_owned_listings() {
        // 服务端两页之间有重叠（同一 purchase 出现在相邻两页）：
        // 分页收集后 owned 集合仍按 id 去重，已购物品不会被当成新物品。
        let rows =
            collect_paged_json_arrays(FREE_STORE_PURCHASE_PAGE_SIZE, 100, |offset| async move {
                let start = offset as usize;
                let begin = start.saturating_sub(1);
                let end = (begin + FREE_STORE_PURCHASE_PAGE_SIZE as usize).min(200);
                Ok(purchase_page(begin..end))
            })
            .await
            .expect("overlapping purchases");

        let (owned_listing_ids, owned_product_ids) = owned_ids_from_purchases(&rows, "usr_owner");
        assert_eq!(owned_listing_ids.len(), 200);
        assert!(owned_product_ids.is_empty());

        let shelves = vec![shelf(vec![
            listing("prod_0150", true, 0, &[]),
            listing("prod_0200", true, 0, &[]),
        ])];
        let mut shown = HashSet::new();
        let listings = select_new_free_listings(
            &shelves,
            &rows,
            "usr_owner",
            false,
            &mut shown,
            &HashSet::new(),
        );
        assert_eq!(listings.len(), 1);
        assert_eq!(
            listings[0].get("id").and_then(Value::as_str),
            Some("prod_0200")
        );
    }

    /// 测试用配置存储：`get_raw` 先取快照再睡眠，放大真实 DB I/O 的读窗口。
    /// 不加锁时两个并发「读 → 合并 → 写」都会基于同一份旧快照写回，后者覆盖前者。
    struct SlowConfigStore {
        values: Mutex<HashMap<String, Value>>,
        read_delay: Duration,
        writes: AtomicUsize,
    }

    impl SlowConfigStore {
        fn new(read_delay: Duration) -> Self {
            Self {
                values: Mutex::new(HashMap::new()),
                read_delay,
                writes: AtomicUsize::new(0),
            }
        }

        fn ids(&self, key: &str) -> Vec<String> {
            self.values
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .get(key)
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default()
        }
    }

    impl ConfigStore for SlowConfigStore {
        fn get_raw(&self, key: &str) -> Result<Option<String>> {
            let snapshot = self
                .values
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .get(key)
                .map(Value::to_string);
            std::thread::sleep(self.read_delay);
            Ok(snapshot)
        }

        fn get_bool(&self, key: &str, default: bool) -> Result<bool> {
            Ok(self
                .get_raw(key)?
                .map(|raw| serde_json::from_str(&raw).unwrap_or(default))
                .unwrap_or(default))
        }

        fn get_string(&self, key: &str, default: &str) -> Result<String> {
            Ok(self
                .get_raw(key)?
                .map(|raw| serde_json::from_str::<String>(&raw).unwrap_or(raw))
                .unwrap_or_else(|| default.to_string()))
        }

        fn get_json(&self, key: &str, default: Value) -> Result<Value> {
            Ok(self
                .get_raw(key)?
                .and_then(|raw| serde_json::from_str(&raw).ok())
                .unwrap_or(default))
        }

        fn set_bool(&self, key: &str, value: bool) -> Result<()> {
            self.set_json(key, &json!(value))
        }

        fn set_string(&self, key: &str, value: &str) -> Result<()> {
            self.set_json(key, &json!(value))
        }

        fn set_json(&self, key: &str, value: &Value) -> Result<()> {
            self.writes.fetch_add(1, Ordering::AcqRel);
            self.values
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .insert(key.to_string(), value.clone());
            Ok(())
        }

        fn remove(&self, key: &str) -> Result<()> {
            self.writes.fetch_add(1, Ordering::AcqRel);
            self.values
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .remove(key);
            Ok(())
        }

        fn write_generation(&self) -> u64 {
            self.writes.load(Ordering::Acquire) as u64
        }
    }

    #[test]
    fn concurrent_failure_adds_keep_every_listing_id() {
        let config = Arc::new(SlowConfigStore::new(Duration::from_millis(50)));
        let key = free_listing_failures_key(&OwnerId::new("usr_owner"));
        let barrier = Arc::new(Barrier::new(2));
        let handles = ["prod_a", "prod_b"].map(|listing_id| {
            let config = Arc::clone(&config);
            let barrier = Arc::clone(&barrier);
            let key = key.clone();
            std::thread::spawn(move || {
                barrier.wait();
                merge_free_listing_failures(&*config, &key, vec![listing_id.to_string()])
            })
        });
        for handle in handles {
            let added = handle
                .join()
                .expect("failure writer thread")
                .expect("merge failures");
            assert_eq!(added, 1);
        }

        let stored = config.ids(&key);
        assert_eq!(
            stored.len(),
            2,
            "concurrent failures_add lost a listing id: {stored:?}"
        );
        assert!(stored.contains(&"prod_a".to_string()));
        assert!(stored.contains(&"prod_b".to_string()));
        assert_eq!(config.writes.load(Ordering::Acquire), 2);
    }

    #[test]
    fn failure_merge_is_idempotent_and_skips_writes_for_empty_input() {
        let config = SlowConfigStore::new(Duration::ZERO);
        let key = free_listing_failures_key(&OwnerId::new("usr_owner"));
        let expected = vec!["prod_a".to_string(), "prod_b".to_string()];

        assert_eq!(
            merge_free_listing_failures(
                &config,
                &key,
                normalize_failure_listing_ids(vec![
                    " prod_a ".to_string(),
                    String::new(),
                    "prod_a".to_string(),
                ]),
            )
            .expect("first merge"),
            1
        );
        assert_eq!(
            merge_free_listing_failures(
                &config,
                &key,
                normalize_failure_listing_ids(vec!["prod_a".to_string(), "prod_b".to_string()]),
            )
            .expect("second merge"),
            1
        );
        assert_eq!(config.ids(&key), expected);
        assert_eq!(config.writes.load(Ordering::Acquire), 2);

        // 空数组（含全空白）直接返回 0，不写盘。
        let ids = normalize_failure_listing_ids(vec!["   ".to_string(), String::new()]);
        assert!(ids.is_empty());
        assert_eq!(
            merge_free_listing_failures(&config, &key, ids).expect("empty merge"),
            0
        );
        assert_eq!(config.writes.load(Ordering::Acquire), 2);
        assert_eq!(config.ids(&key), expected);
    }
}
