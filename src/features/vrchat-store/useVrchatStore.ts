import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import vrchatEconomyRepository from '@/repositories/vrchatEconomyRepository';
import { actionErrorTitle } from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';

import type { VrchatStoreAccount } from './useVrchatStoreAccount';
import { STORE_I18N } from './vrchatStoreConstants';
import {
    NOTHING_OWNED,
    buildPurchaseInput,
    collectOwnedIds,
    listingPurchasePrice,
    type OwnedEconomyIds,
    type StoreListing,
    type StoreShelf
} from './vrchatStoreModel';
import {
    fetchAllPurchases,
    fetchCreditBalance,
    fetchStoreShelves,
    fetchVrcPlusStatus,
    purchaseStoreListing,
    refreshPurchasesCache
} from './vrchatStoreService';

export type VrchatStoreController = {
    shelves: StoreShelf[];
    owned: OwnedEconomyIds;
    balance: number | null;
    vrcPlus: boolean;
    isLoading: boolean;
    error: unknown;
    purchasingListingId: string;
    /** 手动刷新（刷新按钮）。 */
    refresh: () => void;
    /** 购买前确认 → 购买 → 成功 toast → 刷新余额 + 购买记录。 */
    purchase: (listing: StoreListing) => Promise<void>;
};

/**
 * 商城页状态（机制照旧版 `useStoreShelves`）。
 *
 * - 打开 / 刷新：三家店货架 + 全量购买记录 + 余额一起拉（`Promise.all`）；
 * - 购买：确认框（展示价 = VRC+ 折扣后的成交价）→ `quantity: 1` → 成功 toast →
 *   刷新余额；无论成败都重新拉全量购买记录（旧版在 `finally` 里刷）；
 * - 视角账号切换：清空上一账号的货架 / 已拥有 / 余额，避免串号显示。
 */
export function useVrchatStore(
    account: VrchatStoreAccount
): VrchatStoreController {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const { actingUserId, isSessionAccount, sessionVrcPlus, userId } = account;

    const [shelves, setShelves] = useState<StoreShelf[]>([]);
    const [owned, setOwned] = useState<OwnedEconomyIds>(NOTHING_OWNED);
    const [balance, setBalance] = useState<number | null>(null);
    const [vrcPlus, setVrcPlus] = useState(sessionVrcPlus);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<unknown>(null);
    const [purchasingListingId, setPurchasingListingId] = useState('');
    const [reloadToken, setReloadToken] = useState(0);
    const requestIdRef = useRef(0);

    useEffect(() => {
        requestIdRef.current += 1;
        setShelves([]);
        setOwned(NOTHING_OWNED);
        setBalance(null);
        setError(null);
    }, [actingUserId, userId]);

    useEffect(() => {
        if (!userId) {
            return undefined;
        }
        const requestId = requestIdRef.current + 1;
        requestIdRef.current = requestId;
        let active = true;
        setIsLoading(true);
        void (async () => {
            try {
                const [nextShelves, purchases, nextBalance] = await Promise.all(
                    [
                        fetchStoreShelves(actingUserId),
                        fetchAllPurchases(userId, actingUserId),
                        fetchCreditBalance(userId, actingUserId)
                    ]
                );
                if (!active || requestIdRef.current !== requestId) {
                    return;
                }
                setShelves(nextShelves);
                setOwned(collectOwnedIds(purchases, userId));
                setBalance(nextBalance);
                setError(null);
            } catch (loadError) {
                if (!active || requestIdRef.current !== requestId) {
                    return;
                }
                console.error(loadError);
                setError(loadError);
            } finally {
                if (active && requestIdRef.current === requestId) {
                    setIsLoading(false);
                }
            }
        })();
        return () => {
            active = false;
        };
    }, [actingUserId, reloadToken, userId]);

    // VRC+ 决定展示价 / 成交价：会话账号读快照；聚焦非会话账号读该账号自己的资料。
    useEffect(() => {
        if (isSessionAccount) {
            setVrcPlus(sessionVrcPlus);
            return undefined;
        }
        let active = true;
        void fetchVrcPlusStatus(actingUserId)
            .then((next) => {
                if (active) {
                    setVrcPlus(next);
                }
            })
            .catch((statusError: unknown) => {
                console.error(statusError);
                if (active) {
                    setVrcPlus(false);
                }
            });
        return () => {
            active = false;
        };
    }, [actingUserId, isSessionAccount, sessionVrcPlus]);

    const refresh = useCallback(() => {
        setReloadToken((token) => token + 1);
    }, []);

    const refreshCredits = useCallback(async () => {
        try {
            const nextBalance = await fetchCreditBalance(userId, actingUserId);
            setBalance(nextBalance);
            if (nextBalance !== null) {
                // 与其它视图（用户对话框余额）共享同一份缓存。
                vrchatEconomyRepository.setBalance(userId, nextBalance);
            }
        } catch (refreshError) {
            console.error(refreshError);
        }
    }, [actingUserId, userId]);

    const refreshPurchases = useCallback(async () => {
        try {
            const purchases = await refreshPurchasesCache(userId, actingUserId);
            setOwned(collectOwnedIds(purchases, userId));
        } catch (refreshError) {
            console.error(refreshError);
        }
    }, [actingUserId, userId]);

    const purchase = useCallback(
        async (listing: StoreListing) => {
            const price = listingPurchasePrice(listing, vrcPlus);
            const { ok } = await confirm({
                title: t('common.actions.confirm'),
                description: t(`${STORE_I18N}.purchase_confirm`, {
                    name: listing.displayName,
                    price: price.toLocaleString(),
                    defaultValue: `Purchase ${listing.displayName} for ${price.toLocaleString()} VRC Credits? VRC Credits are purchased with real money and this purchase cannot be reversed.`
                })
            });
            if (!ok) {
                return;
            }
            setPurchasingListingId(listing.id);
            try {
                await purchaseStoreListing(
                    buildPurchaseInput(listing, vrcPlus),
                    actingUserId
                );
                toast.add({
                    type: 'success',
                    title: t(`${STORE_I18N}.purchase_success`, {
                        defaultValue: 'Purchase successful'
                    })
                });
                await refreshCredits();
            } catch (purchaseError) {
                console.error('Failed to purchase listing', purchaseError);
                toast.add({
                    type: 'error',
                    title: actionErrorTitle(
                        purchaseError,
                        t(`${STORE_I18N}.purchase_failed`, {
                            defaultValue: 'Purchase failed'
                        }),
                        // 聚焦副号：透出后端文案（凭据过期等）。
                        actingUserId ?? undefined
                    )
                });
            } finally {
                setPurchasingListingId('');
                void refreshPurchases();
            }
        },
        [actingUserId, confirm, refreshCredits, refreshPurchases, t, vrcPlus]
    );

    return {
        shelves,
        owned,
        balance,
        vrcPlus,
        isLoading,
        error,
        purchasingListingId,
        refresh,
        purchase
    };
}
