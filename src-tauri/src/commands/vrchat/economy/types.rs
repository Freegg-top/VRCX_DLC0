use serde::de::Error as _;
use serde::Deserialize;
use vrcx_0_application::remote::deserialize_nonnegative_i32;

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatEconomyPageInput {
    #[specta(type = i32)]
    #[serde(deserialize_with = "deserialize_nonnegative_i32")]
    pub(crate) n: i32,
    #[specta(type = i32)]
    #[serde(default, deserialize_with = "deserialize_nonnegative_i32")]
    pub(crate) offset: i32,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatEconomyPurchasesInput {
    pub(crate) buyer_id: String,
    #[specta(type = i32)]
    #[serde(deserialize_with = "deserialize_nonnegative_i32")]
    pub(crate) n: i32,
    #[specta(type = i32)]
    #[serde(default, deserialize_with = "deserialize_nonnegative_i32")]
    pub(crate) offset: i32,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatEconomyTransactionsInput {
    pub(crate) user_id: String,
    #[specta(type = i32)]
    #[serde(deserialize_with = "deserialize_nonnegative_i32")]
    pub(crate) n: i32,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatEconomyUserInput {
    pub(crate) user_id: String,
}

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatEconomyStoreInput {
    pub(crate) store_id: String,
}

/// `GET economy/store/shelves`：旧版商城页逐店铺拉取货架。
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatEconomyStoreShelvesInput {
    pub(crate) store_id: String,
}

/// `POST economy/purchase/listing`：旧版请求体 `{ listingId, totalPrice, quantity }`。
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatEconomyPurchaseListingInput {
    pub(crate) listing_id: String,
    /// 展示价（VRC+ 折扣后的价格）；免费领取传 0。
    #[specta(type = i32)]
    #[serde(deserialize_with = "deserialize_nonnegative_i32")]
    pub(crate) total_price: i32,
    /// 旧版固定 1；缺省即 1，0 / 负数会被拒绝。
    #[specta(type = i32)]
    #[serde(default = "default_one", deserialize_with = "deserialize_positive_i32")]
    pub(crate) quantity: i32,
}

/// 免费商店领取失败列表追加（旧版 `addFailedFreeListingIds`）。
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VrchatEconomyFreeListingFailuresInput {
    #[serde(default)]
    pub(crate) listing_ids: Vec<String>,
}

fn default_one() -> i32 {
    1
}

fn deserialize_positive_i32<'de, D>(deserializer: D) -> Result<i32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = i32::deserialize(deserializer)?;
    if value < 1 {
        return Err(D::Error::custom("value must be positive"));
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn purchase_listing_input_mirrors_the_legacy_body() {
        let input: VrchatEconomyPurchaseListingInput = serde_json::from_value(json!({
            "listingId": "prod_1",
            "totalPrice": 0,
            "quantity": 1,
        }))
        .unwrap();
        assert_eq!(input.listing_id, "prod_1");
        assert_eq!(input.total_price, 0);
        assert_eq!(input.quantity, 1);

        let defaulted: VrchatEconomyPurchaseListingInput = serde_json::from_value(json!({
            "listingId": "prod_1",
            "totalPrice": 120,
        }))
        .unwrap();
        assert_eq!(defaulted.quantity, 1);
    }

    #[test]
    fn purchase_listing_input_rejects_invalid_numbers_and_unknown_fields() {
        assert!(
            serde_json::from_value::<VrchatEconomyPurchaseListingInput>(json!({
                "listingId": "prod_1",
                "totalPrice": -1,
                "quantity": 1,
            }))
            .is_err()
        );
        assert!(
            serde_json::from_value::<VrchatEconomyPurchaseListingInput>(json!({
                "listingId": "prod_1",
                "totalPrice": 0,
                "quantity": 0,
            }))
            .is_err()
        );
        assert!(
            serde_json::from_value::<VrchatEconomyPurchaseListingInput>(json!({
                "listingId": "prod_1",
                "totalPrice": 0,
                "quantity": 1,
                "future": true,
            }))
            .is_err()
        );
    }

    #[test]
    fn shelves_and_failure_inputs_use_camel_case() {
        let shelves: VrchatEconomyStoreShelvesInput =
            serde_json::from_value(json!({ "storeId": "esto_1" })).unwrap();
        assert_eq!(shelves.store_id, "esto_1");

        let failures: VrchatEconomyFreeListingFailuresInput = serde_json::from_value(json!({
            "listingIds": ["prod_1", "prod_2"]
        }))
        .unwrap();
        assert_eq!(failures.listing_ids, vec!["prod_1", "prod_2"]);

        assert!(
            serde_json::from_value::<VrchatEconomyStoreShelvesInput>(json!({
                "store_id": "esto_1"
            }))
            .is_err()
        );
        assert!(
            serde_json::from_value::<VrchatEconomyFreeListingFailuresInput>(json!({
                "listingIds": ["prod_1"],
                "future": true
            }))
            .is_err()
        );
    }
}
