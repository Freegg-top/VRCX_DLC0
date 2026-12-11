#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_contracts::vrchat_requests::FreeStoreListingsCheckOutput;
use vrcx_0_core::OwnerId;

use crate::error::AppError;
use crate::state::AppState;

use super::types::{
    VrchatEconomyFreeListingFailuresInput, VrchatEconomyPageInput,
    VrchatEconomyPurchaseListingInput, VrchatEconomyPurchasesInput, VrchatEconomyStoreInput,
    VrchatEconomyStoreShelvesInput, VrchatEconomyTransactionsInput, VrchatEconomyUserInput,
};

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_licensed_avatars_get(
    state: State<'_, AppState>,
    input: VrchatEconomyPageInput,
    acting_user_id: Option<vrcx_0_core::OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .licensed_avatars(input.n, input.offset, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_purchases_get(
    state: State<'_, AppState>,
    input: VrchatEconomyPurchasesInput,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .economy_purchases(
            input.buyer_id,
            input.n,
            input.offset,
            acting_user_id.as_ref(),
        )
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_transactions_get(
    state: State<'_, AppState>,
    input: VrchatEconomyTransactionsInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .economy_transactions(input.user_id, input.n)
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_balance_get(
    state: State<'_, AppState>,
    input: VrchatEconomyUserInput,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .economy_balance(input.user_id, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_store_get(
    state: State<'_, AppState>,
    input: VrchatEconomyStoreInput,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .economy_store(input.store_id)
        .await
        .map_err(AppError::from)
}

/// 商城货架（`GET economy/store/shelves`，旧版 VRChatStore 页逐店铺调用）。
///
/// `acting_user_id` 为 Some(其他已保存账号) 时以该账号隔离客户端执行。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_store_shelves_get(
    state: State<'_, AppState>,
    input: VrchatEconomyStoreShelvesInput,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .store_shelves(input.store_id, acting_user_id.as_ref())
        .await
        .map_err(AppError::from)
}

/// 购买 listing（`POST economy/purchase/listing`，写操作）。
///
/// `totalPrice` 传前端展示价（VRC+ 折扣后），免费领取传 0；
/// `acting_user_id` 为 Some(其他账号) 时以该账号隔离客户端执行。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_purchase_listing_post(
    state: State<'_, AppState>,
    input: VrchatEconomyPurchaseListingInput,
    acting_user_id: Option<OwnerId>,
) -> Result<VrchatResponse, AppError> {
    state
        .runtime_host()
        .vrchat_remote()
        .purchase_listing(
            input.listing_id,
            input.total_price,
            input.quantity,
            acting_user_id.as_ref(),
        )
        .await
        .map_err(AppError::from)
}

/// 免费商店物品检查（旧版 `checkFreeStoreItems` 的后端口径）。
///
/// 返回本次新发现、尚未拥有且未提示过的免费 listing；失败列表读取
/// `VRCX_failedFreeListingIds_<owner>`，会话内去重由后端进程保存。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_free_store_listings_check(
    state: State<'_, AppState>,
    acting_user_id: Option<OwnerId>,
) -> Result<FreeStoreListingsCheckOutput, AppError> {
    Ok(state
        .runtime_host()
        .vrchat_remote()
        .free_store_listings_check(acting_user_id.as_ref())
        .await?)
}

/// 追加免费商店领取失败的 listing id（旧版 `addFailedFreeListingIds`）。
#[tauri::command]
#[specta::specta]
pub async fn app__vrchat_economy_free_store_listing_failures_add(
    state: State<'_, AppState>,
    input: VrchatEconomyFreeListingFailuresInput,
    acting_user_id: Option<OwnerId>,
) -> Result<u32, AppError> {
    Ok(state
        .runtime_host()
        .vrchat_remote()
        .add_free_store_listing_failures(input.listing_ids, acting_user_id.as_ref())?)
}
