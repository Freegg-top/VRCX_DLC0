import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import vrchatEconomyRepository from '@/repositories/vrchatEconomyRepository';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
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
    type StoreShelf,
    type VrcPlusStatus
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
    /**
     * 视角账号的 VRC+ 状态；`null` = **未知**（聚焦副号的资料还没 settle）。
     * 未知时购买入口（按钮 / 确认框 / 命令）一律不放行。
     */
    vrcPlus: VrcPlusStatus;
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
 * - 视角账号切换：清空上一账号的货架 / 已拥有 / 余额 / VRC+，避免串号显示。
 * - 购买后的两个刷新用**发起时的闭包身份**，所以刷新前必须复核身份没变：
 *   购买期间（确认框 / 请求在途）切了聚焦或会话轮换 → 整次跳过，不写视图也不写
 *   共享缓存；刷新请求在途期间身份又变 → 结果丢弃。
 *
 * VRC+ 三态：会话账号读快照（同步已知）；聚焦副号等它自己的资料请求 settle
 * （失败按 false）之前保持「未知」，未知时禁止购买 —— 应用后端不校验
 * `totalPrice`，按上一账号的 VRC+ 提交就是按错价格下单。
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
    const [vrcPlus, setVrcPlus] = useState<VrcPlusStatus>(
        isSessionAccount ? sessionVrcPlus : null
    );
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
        // 切账号：VRC+ 回到「未知」，直到下面那个 effect 给出本账号的确定值。
        setVrcPlus(null);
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

    // VRC+ 决定展示价 / 成交价：会话账号读快照（同步已知）；聚焦非会话账号读该账号
    // 自己的资料，**settle（成功 / 失败都算）之前保持「未知」**。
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
                    // 失败也算 settle：按非 VRC+ 处理（原价），不再卡在未知。
                    setVrcPlus(false);
                }
            });
        return () => {
            active = false;
        };
    }, [actingUserId, isSessionAccount, sessionVrcPlus, userId]);

    const refresh = useCallback(() => {
        setReloadToken((token) => token + 1);
    }, []);

    // 两个刷新都带 `stillCurrent` 复核：购买期间身份变了（切聚焦 / 会话轮换）时，
    // 视图已在切账号 effect 里重置，再把**发起账号**的余额 / 购买记录写进来就是
    // 串号显示。请求发出前由 `purchase` 把关（整次跳过，连共享缓存都不写），
    // 请求在途期间身份又变则由这里把结果丢弃。
    const refreshCredits = useCallback(
        async (stillCurrent?: () => boolean) => {
            try {
                const nextBalance = await fetchCreditBalance(
                    userId,
                    actingUserId
                );
                if (stillCurrent && !stillCurrent()) {
                    return;
                }
                setBalance(nextBalance);
                if (nextBalance !== null) {
                    // 与其它视图（用户对话框余额）共享同一份缓存。
                    vrchatEconomyRepository.setBalance(userId, nextBalance);
                }
            } catch (refreshError) {
                console.error(refreshError);
            }
        },
        [actingUserId, userId]
    );

    const refreshPurchases = useCallback(
        async (stillCurrent?: () => boolean) => {
            try {
                const purchases = await refreshPurchasesCache(
                    userId,
                    actingUserId
                );
                if (stillCurrent && !stillCurrent()) {
                    return;
                }
                setOwned(collectOwnedIds(purchases, userId));
            } catch (refreshError) {
                console.error(refreshError);
            }
        },
        [actingUserId, userId]
    );

    // 提交前复核用：始终跟随**最新一次渲染**的视角账号 / VRC+ 状态。
    // 确认框打开期间组件会继续重渲染，但已经发起的那次 `purchase` 闭包是旧的。
    const latestRef = useRef({ userId, vrcPlus });
    useEffect(() => {
        latestRef.current = { userId, vrcPlus };
    }, [userId, vrcPlus]);

    const purchase = useCallback(
        async (listing: StoreListing) => {
            const price = listingPurchasePrice(listing, vrcPlus);
            if (price === null) {
                // VRC+ 未知（聚焦副号的资料还没回来）：成交价不可信，确认框都不开。
                return;
            }
            // 发起确认时的动作身份（与免费商店领取同一个解析函数）。
            const actingAtConfirm = resolveActingUserId() ?? null;
            const userIdAtConfirm = userId;
            // 发起时的身份是否仍是**当前**身份：购买提交后刷新余额 / 购买记录之前
            // 必须复核（与提交前的复核同一个解析函数）。动作身份与视角账号任一变了
            // 就说明视图已经属于别的账号 —— 这次刷新整体跳过：不发请求、不写视图、
            // 也不写共享缓存（`refreshPurchasesCache` / `setBalance` 都不碰）。
            const identityStillCurrent = () =>
                (resolveActingUserId() ?? null) === actingAtConfirm &&
                latestRef.current.userId === userIdAtConfirm;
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
            // 点 OK 之后、发命令之前复核：确认期间切了聚焦 / 会话轮换 / VRC+ 变未知
            // 或价格变了，一律放弃 —— 绝不用旧闭包里的身份与价格提交
            // （应用后端不校验 `totalPrice`，提交什么价由前端说了算）。
            const latest = latestRef.current;
            const input = buildPurchaseInput(listing, latest.vrcPlus);
            if (
                (resolveActingUserId() ?? null) !== actingAtConfirm ||
                latest.userId !== userIdAtConfirm ||
                input === null ||
                input.totalPrice !== price
            ) {
                toast.add({
                    type: 'error',
                    title: t(`${STORE_I18N}.purchase_failed`, {
                        defaultValue: 'Purchase failed'
                    })
                });
                return;
            }
            setPurchasingListingId(listing.id);
            try {
                await purchaseStoreListing(input, actingAtConfirm);
                toast.add({
                    type: 'success',
                    title: t(`${STORE_I18N}.purchase_success`, {
                        defaultValue: 'Purchase successful'
                    })
                });
                // 请求在途期间切了聚焦 / 会话轮换：视图已经是另一个账号的了，
                // 这次余额刷新必须整次跳过（`finally` 里的购买记录刷新同理）。
                if (identityStillCurrent()) {
                    await refreshCredits(identityStillCurrent);
                }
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
                        actingAtConfirm ?? undefined
                    )
                });
            } finally {
                setPurchasingListingId('');
                if (identityStillCurrent()) {
                    void refreshPurchases(identityStillCurrent);
                }
            }
        },
        [confirm, refreshCredits, refreshPurchases, t, userId, vrcPlus]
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
