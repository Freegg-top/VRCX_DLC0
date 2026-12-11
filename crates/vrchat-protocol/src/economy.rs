use std::collections::HashMap;

use serde_json::{json, Value};

use crate::http_api::{
    api_input, encode_path_segment, get_input, normalize_text, require_text, HttpApiError,
};
use vrcx_0_contracts::vrchat_api::VrchatRequest;

/// 旧版 `src/shared/constants/marketplace.js` 里的官方商城 storeId。
///
/// 商城页与免费商店物品检查都会逐个拉取这三家店铺的货架。
pub const VRCHAT_STORE_IDS: [&str; 3] = [
    "esto_00000000-0000-0000-0000-000000000000",
    "esto_00000000-0000-0000-0000-000000000001",
    "esto_00000000-0000-0000-0000-000000000002",
];

/// 旧版商城页固定使用 `fetch=public` 且要求服务端 hydrate listing。
pub const STORE_SHELVES_PUBLIC_FETCH: &str = "public";

fn page_params(n: i32, offset: i32) -> HashMap<String, Value> {
    HashMap::from([
        ("n".to_string(), json!(n)),
        ("offset".to_string(), json!(offset)),
    ])
}

pub fn licensed_avatars_get_input(endpoint: String, n: i32, offset: i32) -> VrchatRequest {
    get_input(endpoint, "avatars/licensed", page_params(n, offset))
}

pub fn purchases_get_input(
    endpoint: String,
    buyer_id: String,
    n: i32,
    offset: i32,
) -> Result<(String, VrchatRequest), HttpApiError> {
    let buyer_id = require_text(buyer_id, "VrchatEconomyPurchasesGet requires buyerId.")?;
    let mut params = page_params(n, offset);
    params.insert("buyerId".to_string(), json!(buyer_id));
    params.insert("order".to_string(), json!("desc"));
    params.insert("sort".to_string(), json!("purchaseDate"));
    Ok((buyer_id, get_input(endpoint, "economy/purchases", params)))
}

pub fn transactions_get_input(
    endpoint: String,
    user_id: String,
    n: i32,
) -> Result<(String, VrchatRequest), HttpApiError> {
    let user_id = require_text(user_id, "VrchatEconomyTransactionsGet requires userId.")?;
    Ok((
        user_id.clone(),
        get_input(
            endpoint,
            format!(
                "user/{}/economy/transactions",
                encode_path_segment(&user_id)
            ),
            HashMap::from([("n".to_string(), json!(n))]),
        ),
    ))
}

pub fn balance_get_input(
    endpoint: String,
    user_id: String,
) -> Result<(String, VrchatRequest), HttpApiError> {
    let user_id = require_text(user_id, "VrchatEconomyBalanceGet requires userId.")?;
    Ok((
        user_id.clone(),
        get_input(
            endpoint,
            format!("user/{}/economy/balance", encode_path_segment(&user_id)),
            HashMap::new(),
        ),
    ))
}

pub fn store_get_input(
    endpoint: String,
    store_id: String,
) -> Result<(String, VrchatRequest), HttpApiError> {
    let store_id = require_text(store_id, "VrchatEconomyStoreGet requires storeId.")?;
    Ok((
        store_id.clone(),
        get_input(
            endpoint,
            "economy/store",
            HashMap::from([
                ("storeId".to_string(), json!(store_id)),
                ("hydrateListings".to_string(), json!(true)),
                ("hydrateContext".to_string(), json!(false)),
            ]),
        ),
    ))
}

/// `GET economy/store/shelves`（旧版商城页的货架列表）。
///
/// 旧版固定 `fetch=public` + `hydrateListings=true`；这里保留 `fetch`
/// 参数是为了与 VRChat 查询字段一一对应，调用方传入空值时回落到 public。
pub fn store_shelves_get_input(
    endpoint: String,
    store_id: String,
    fetch: String,
    hydrate_listings: bool,
) -> Result<(String, VrchatRequest), HttpApiError> {
    let store_id = require_text(store_id, "VrchatEconomyStoreShelvesGet requires storeId.")?;
    let fetch = normalize_text(fetch);
    let fetch = if fetch.is_empty() {
        STORE_SHELVES_PUBLIC_FETCH.to_string()
    } else {
        fetch
    };
    Ok((
        store_id.clone(),
        get_input(
            endpoint,
            "economy/store/shelves",
            HashMap::from([
                ("storeId".to_string(), json!(store_id)),
                ("fetch".to_string(), json!(fetch)),
                ("hydrateListings".to_string(), json!(hydrate_listings)),
            ]),
        ),
    ))
}

/// `POST economy/purchase/listing`（旧版商城页与免费商店领取共用）。
///
/// 旧版请求体固定为 `{ listingId, totalPrice, quantity }`：
/// - `totalPrice` 由前端按 VRC+ 折扣后的展示价传入，免费领取时为 0；
/// - `quantity` 旧版固定为 1，这里允许 1 以上但仍拒绝 0 / 负数。
pub fn purchase_listing_input(
    endpoint: String,
    listing_id: String,
    total_price: i32,
    quantity: i32,
) -> Result<(String, VrchatRequest), HttpApiError> {
    let listing_id = require_text(
        listing_id,
        "VrchatEconomyPurchaseListing requires listingId.",
    )?;
    if total_price < 0 {
        return Err(HttpApiError::Custom(
            "VrchatEconomyPurchaseListing requires a non-negative totalPrice.".into(),
        ));
    }
    if quantity < 1 {
        return Err(HttpApiError::Custom(
            "VrchatEconomyPurchaseListing requires a positive quantity.".into(),
        ));
    }
    Ok((
        listing_id.clone(),
        api_input(
            endpoint,
            "POST",
            "economy/purchase/listing",
            Some(json!({
                "listingId": listing_id,
                "totalPrice": total_price,
                "quantity": quantity,
            })),
        ),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn economy_reads_use_the_expected_paths_and_params() {
        let licensed = licensed_avatars_get_input("endpoint".into(), 100, 200);
        assert_eq!(licensed.path.as_deref(), Some("avatars/licensed"));
        assert_eq!(
            licensed
                .query_params
                .as_ref()
                .and_then(|params| params.get("offset")),
            Some(&json!(200))
        );

        let (_, purchases) =
            purchases_get_input("endpoint".into(), "usr_me".into(), 50, 0).unwrap();
        assert_eq!(purchases.path.as_deref(), Some("economy/purchases"));
        let params = purchases.query_params.unwrap();
        assert_eq!(params.get("buyerId"), Some(&json!("usr_me")));
        assert_eq!(params.get("sort"), Some(&json!("purchaseDate")));

        let (_, transactions) =
            transactions_get_input("endpoint".into(), "usr me".into(), 100).unwrap();
        assert_eq!(
            transactions.path.as_deref(),
            Some("user/usr%20me/economy/transactions")
        );

        let (_, balance) = balance_get_input("endpoint".into(), "usr_me".into()).unwrap();
        assert_eq!(
            balance.path.as_deref(),
            Some("user/usr%5Fme/economy/balance")
        );

        let (_, store) = store_get_input("endpoint".into(), "store_1".into()).unwrap();
        let params = store.query_params.unwrap();
        assert_eq!(params.get("storeId"), Some(&json!("store_1")));
        assert_eq!(params.get("hydrateListings"), Some(&json!(true)));

        assert!(purchases_get_input("endpoint".into(), " ".into(), 50, 0).is_err());
        assert!(store_get_input("endpoint".into(), " ".into()).is_err());
    }

    #[test]
    fn store_shelves_use_the_legacy_public_hydrated_query() {
        let (_, shelves) =
            store_shelves_get_input("endpoint".into(), "esto_1".into(), String::new(), true)
                .unwrap();
        assert_eq!(shelves.path.as_deref(), Some("economy/store/shelves"));
        let params = shelves.query_params.unwrap();
        assert_eq!(params.get("storeId"), Some(&json!("esto_1")));
        assert_eq!(params.get("fetch"), Some(&json!("public")));
        assert_eq!(params.get("hydrateListings"), Some(&json!(true)));

        let (_, custom_fetch) =
            store_shelves_get_input("endpoint".into(), "esto_1".into(), "own".into(), false)
                .unwrap();
        let params = custom_fetch.query_params.unwrap();
        assert_eq!(params.get("fetch"), Some(&json!("own")));
        assert_eq!(params.get("hydrateListings"), Some(&json!(false)));

        assert!(
            store_shelves_get_input("endpoint".into(), " ".into(), "public".into(), true).is_err()
        );
    }

    #[test]
    fn purchase_listing_matches_the_legacy_post_body_and_rejects_bad_numbers() {
        let (listing_id, purchase) =
            purchase_listing_input("endpoint".into(), "prod_1".into(), 0, 1).unwrap();
        assert_eq!(listing_id, "prod_1");
        assert_eq!(purchase.method.as_deref(), Some("POST"));
        assert_eq!(purchase.path.as_deref(), Some("economy/purchase/listing"));
        assert_eq!(
            purchase.body.as_json(),
            Some(&json!({
                "listingId": "prod_1",
                "totalPrice": 0,
                "quantity": 1,
            }))
        );

        assert!(purchase_listing_input("endpoint".into(), " ".into(), 0, 1).is_err());
        assert!(purchase_listing_input("endpoint".into(), "prod_1".into(), -1, 1).is_err());
        assert!(purchase_listing_input("endpoint".into(), "prod_1".into(), 0, 0).is_err());
    }

    #[test]
    fn official_store_ids_match_the_legacy_constants() {
        assert_eq!(
            VRCHAT_STORE_IDS,
            [
                "esto_00000000-0000-0000-0000-000000000000",
                "esto_00000000-0000-0000-0000-000000000001",
                "esto_00000000-0000-0000-0000-000000000002",
            ]
        );
    }
}
