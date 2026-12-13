import {
    RefreshCwIcon,
    SearchIcon,
    ServerOffIcon,
    StoreIcon,
    XIcon
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { resolveMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import { useMobileAccountScopeMode } from '../components/accounts/useMobileAccountScope';
import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import { StoreFeedbackBanner } from '../components/store/StoreFeedbackBanner';
import { StoreLicensedAvatarsView } from '../components/store/StoreLicensedAvatarsView';
import { StoreListingSheet } from '../components/store/StoreListingSheet';
import {
    canPurchaseListing,
    countStoreListings,
    filterStoreShelves,
    isListingOwned,
    paginateStoreShelves,
    type MobileOwnedEconomyIds,
    type MobileStoreListing,
    type MobileStoreShelf
} from '../components/store/storeModel';
import { StorePurchaseConfirmSheet } from '../components/store/StorePurchaseConfirmSheet';
import { StorePurchasesView } from '../components/store/StorePurchasesView';
import { StoreShelfSection } from '../components/store/StoreShelfSection';
import { StoreStateBlock } from '../components/store/StoreStateBlock';
import { StoreTransactionsView } from '../components/store/StoreTransactionsView';
import {
    cancelMobileStorePurchase,
    confirmMobileStorePurchase,
    loadMobileStore,
    loadMobileStoreLicensedAvatars,
    loadMobileStorePurchases,
    loadMobileStoreTransactions,
    requestMobileStorePurchase,
    resetMobileStore,
    syncMobileStoreSessionVrcPlus
} from '../runtime/mobileStoreController';
import { useMobileStoreStore } from '../state/mobileStoreStore';

/** 结果提示自动消失时间（ms）。 */
const FEEDBACK_TIMEOUT_MS = 6000;

type MobileStoreTab = 'shelves' | 'purchases' | 'transactions' | 'licensed';

const TABS: ReadonlyArray<{ id: MobileStoreTab; labelKey: string }> = [
    { id: 'shelves', labelKey: 'store.tab_shelves' },
    { id: 'purchases', labelKey: 'store.tab_purchases' },
    { id: 'transactions', labelKey: 'store.tab_transactions' },
    { id: 'licensed', labelKey: 'store.tab_licensed' }
];

/**
 * VRChat 商城（移动端）。
 *
 * 桌面是两个对话框（`VrchatStoreDialog` + `PurchaseHistoryDialog`）加一个用户对话框页签
 * （已授权模型），手机端合成一页四个页签：
 * - 商店：三家店货架合并、搜索、剩余天数角标、余额、购买（确认 → 身份复核 → 结果提示）；
 * - 购买记录 / 交易：桌面购买历史对话框的两个页签（类型筛选 / 倒序 / 加载更多）；
 * - 已授权模型：只读列表。
 *
 * 账号口径：账号绑定页面 —— 聚合态由外壳整页锁定；聚焦态以聚焦账号身份读写
 * （购买按 `owner.actingUserId` 传身份）。控制器在 `locked` 时不发任何命令。
 */
export function VrchatStorePage() {
    const { t } = useTranslation('mobile');
    const {
        status,
        error,
        ownerUserId,
        shelves,
        owned,
        balance,
        vrcPlus,
        purchasingListingId,
        pendingPurchase,
        feedback,
        visibleListingCount,
        purchases,
        transactions,
        licensed
    } = useMobileStoreStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            ownerUserId: state.ownerUserId,
            shelves: state.shelves,
            owned: state.owned,
            balance: state.balance,
            vrcPlus: state.vrcPlus,
            purchasingListingId: state.purchasingListingId,
            pendingPurchase: state.pendingPurchase,
            feedback: state.feedback,
            visibleListingCount: state.visibleListingCount,
            purchases: state.purchases,
            transactions: state.transactions,
            licensed: state.licensed
        }))
    );
    const { mode, focusedUserId, activeUserId } = useMobileAccountScopeMode();
    const snapshot = useRuntimeStore((state) => state.auth.currentUserSnapshot);

    const [tab, setTab] = useState<MobileStoreTab>('shelves');
    const [searchText, setSearchText] = useState('');
    const [detailListingId, setDetailListingId] = useState<string | null>(null);
    // 交易 / 已授权模型进入页签才取数（桌面 `transactionsVisited` 同口径）。
    const [visited, setVisited] = useState({
        transactions: false,
        licensed: false
    });
    // 剩余天数按打开时刻计算（渲染期间不读时钟）。
    const [nowMs] = useState(() => Date.now());

    const owner = useMemo(
        () =>
            resolveMobileAccountBoundOwner({
                mode,
                focusedUserId,
                activeUserId
            }),
        [activeUserId, focusedUserId, mode]
    );
    const accountKey = `${owner.locked}|${owner.ownerUserId}|${owner.actingUserId ?? ''}`;
    const accountKeyRef = useRef<string | null>(null);

    // 进页面取一次；视角账号变了（聚焦切换 / 换会话账号）：上一个账号的数据全部作废后重取。
    useEffect(() => {
        const changed =
            accountKeyRef.current !== null &&
            accountKeyRef.current !== accountKey;
        accountKeyRef.current = accountKey;
        if (changed) {
            resetMobileStore();
        }
        void loadMobileStore();
    }, [accountKey]);

    // 会话账号的 VRC+ 跟着实时快照走（快照水合 / 会话轮换后要重算派生值）。
    useEffect(() => {
        syncMobileStoreSessionVrcPlus();
    }, [accountKey, snapshot]);

    // 结果提示：出现后 6 秒自动消失。
    useEffect(() => {
        if (!feedback) {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            useMobileStoreStore.getState().setFeedback(null);
        }, FEEDBACK_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [feedback]);

    const selectTab = (next: MobileStoreTab) => {
        setTab(next);
        if (next === 'transactions' && !visited.transactions) {
            setVisited((current) => ({ ...current, transactions: true }));
            void loadMobileStoreTransactions();
        }
        if (next === 'licensed' && !visited.licensed) {
            setVisited((current) => ({ ...current, licensed: true }));
            void loadMobileStoreLicensedAvatars();
        }
    };

    const filteredShelves = useMemo(
        () => filterStoreShelves(shelves, searchText),
        [searchText, shelves]
    );
    const visibleShelves = useMemo(
        () => paginateStoreShelves(filteredShelves, visibleListingCount),
        [filteredShelves, visibleListingCount]
    );
    const totalListings = useMemo(
        () => countStoreListings(filteredShelves),
        [filteredShelves]
    );
    const detailListing = useMemo<MobileStoreListing | null>(() => {
        if (!detailListingId) {
            return null;
        }
        for (const shelf of shelves) {
            for (const listing of shelf.listings) {
                if (listing.id === detailListingId) {
                    return listing;
                }
            }
        }
        return null;
    }, [detailListingId, shelves]);
    const pendingListing = useMemo<MobileStoreListing | null>(() => {
        if (!pendingPurchase) {
            return null;
        }
        for (const shelf of shelves) {
            for (const listing of shelf.listings) {
                if (listing.id === pendingPurchase.listingId) {
                    return listing;
                }
            }
        }
        return null;
    }, [pendingPurchase, shelves]);

    const openPurchase = (listing: MobileStoreListing) => {
        setDetailListingId(null);
        requestMobileStorePurchase(listing);
    };

    const refresh = () => {
        if (tab === 'shelves') {
            void loadMobileStore();
            return;
        }
        if (tab === 'purchases') {
            void loadMobileStorePurchases();
            return;
        }
        if (tab === 'transactions') {
            void loadMobileStoreTransactions();
            return;
        }
        void loadMobileStoreLicensedAvatars();
    };

    const busy =
        tab === 'shelves'
            ? status === 'loading'
            : tab === 'purchases'
              ? purchases.status === 'loading'
              : tab === 'transactions'
                ? transactions.status === 'loading'
                : licensed.status === 'loading';

    if (status === 'host-unavailable') {
        return (
            <div className="flex min-h-0 flex-1 flex-col">
                <StoreStateBlock
                    icon={ServerOffIcon}
                    title={t('store.host_unavailable')}
                    description={t('store.host_unavailable_hint')}
                />
            </div>
        );
    }

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <div
                    role="tablist"
                    aria-label={t('store.title')}
                    className="flex gap-1 overflow-x-auto"
                >
                    {TABS.map((entry) => (
                        <button
                            key={entry.id}
                            type="button"
                            role="tab"
                            aria-selected={tab === entry.id}
                            onClick={() => selectTab(entry.id)}
                            className={cn(
                                'flex min-h-11 shrink-0 items-center justify-center rounded-full px-4 text-sm transition-colors',
                                tab === entry.id
                                    ? 'bg-primary text-primary-foreground font-medium'
                                    : 'border-border text-muted-foreground border active:bg-[var(--state-pressed-surface)]'
                            )}
                        >
                            {t(entry.labelKey)}
                        </button>
                    ))}
                </div>

                {tab === 'shelves' ? (
                    <div className="relative flex items-center">
                        <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3.5 size-5" />
                        <input
                            type="search"
                            value={searchText}
                            onChange={(event) =>
                                setSearchText(event.target.value)
                            }
                            placeholder={t('store.search_placeholder')}
                            aria-label={t('store.search_label')}
                            className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-full border pr-12 pl-10 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                        />
                        {searchText ? (
                            <button
                                type="button"
                                aria-label={t('store.search_clear')}
                                onClick={() => setSearchText('')}
                                className="text-muted-foreground absolute right-1 flex size-11 items-center justify-center rounded-full"
                            >
                                <XIcon className="size-5" />
                            </button>
                        ) : null}
                    </div>
                ) : null}

                <div className="flex items-center gap-2">
                    {balance !== null ? (
                        <span className="text-muted-foreground text-sm tabular-nums">
                            {t('store.credits', {
                                credits: balance.toLocaleString()
                            })}
                        </span>
                    ) : null}
                    {vrcPlus === null && status !== 'loading' ? (
                        <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                            {t('store.vrc_plus_pending')}
                        </span>
                    ) : null}
                    <button
                        type="button"
                        aria-label={t('store.refresh')}
                        disabled={busy}
                        onClick={refresh}
                        className="text-muted-foreground ml-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {busy ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>

                {feedback ? (
                    <StoreFeedbackBanner
                        tone={feedback.tone}
                        message={t(feedback.messageKey)}
                        detail={feedback.detail}
                        dismissLabel={t('common.close')}
                        onDismiss={() =>
                            useMobileStoreStore.getState().setFeedback(null)
                        }
                    />
                ) : null}
            </div>

            {tab === 'shelves' ? (
                <ShelvesTab
                    status={status}
                    error={error}
                    shelves={shelves}
                    visibleShelves={visibleShelves}
                    totalListings={totalListings}
                    visibleListingCount={visibleListingCount}
                    searching={Boolean(searchText.trim())}
                    nowMs={nowMs}
                    owned={owned}
                    balance={balance}
                    vrcPlus={vrcPlus}
                    purchasingListingId={purchasingListingId}
                    onOpenListing={(listing) => setDetailListingId(listing.id)}
                    onPurchase={openPurchase}
                    onRetry={() => void loadMobileStore()}
                    onShowMore={() =>
                        useMobileStoreStore.getState().showMoreListings()
                    }
                />
            ) : null}

            {tab === 'purchases' ? (
                <StorePurchasesView
                    slice={purchases}
                    ownerUserId={ownerUserId}
                    onRetry={() => void loadMobileStorePurchases()}
                    onShowMore={() =>
                        useMobileStoreStore.getState().showMorePurchases()
                    }
                />
            ) : null}

            {tab === 'transactions' ? (
                <StoreTransactionsView
                    slice={transactions}
                    onRetry={() => void loadMobileStoreTransactions()}
                    onShowMore={() =>
                        useMobileStoreStore.getState().showMoreTransactions()
                    }
                />
            ) : null}

            {tab === 'licensed' ? (
                <StoreLicensedAvatarsView
                    slice={licensed}
                    onRetry={() => void loadMobileStoreLicensedAvatars()}
                    onShowMore={() =>
                        useMobileStoreStore.getState().showMoreLicensed()
                    }
                />
            ) : null}

            <StoreListingSheet
                listing={detailListing}
                nowMs={nowMs}
                owned={
                    detailListing ? isListingOwned(detailListing, owned) : false
                }
                canPurchase={
                    detailListing
                        ? canPurchaseListing({
                              listing: detailListing,
                              purchasingListingId,
                              balance,
                              vrcPlus
                          })
                        : false
                }
                isPurchasing={
                    Boolean(detailListing) &&
                    purchasingListingId === detailListing?.id
                }
                onClose={() => setDetailListingId(null)}
                onPurchase={openPurchase}
            />

            <StorePurchaseConfirmSheet
                pending={pendingPurchase}
                listing={pendingListing}
                busy={Boolean(purchasingListingId)}
                onCancel={cancelMobileStorePurchase}
                onConfirm={() => void confirmMobileStorePurchase()}
            />
        </div>
    );
}

function ShelvesTab({
    status,
    error,
    shelves,
    visibleShelves,
    totalListings,
    visibleListingCount,
    searching,
    nowMs,
    owned,
    balance,
    vrcPlus,
    purchasingListingId,
    onOpenListing,
    onPurchase,
    onRetry,
    onShowMore
}: {
    status: 'idle' | 'loading' | 'ready' | 'error' | 'host-unavailable';
    error: string | null;
    shelves: readonly MobileStoreShelf[];
    visibleShelves: readonly MobileStoreShelf[];
    totalListings: number;
    visibleListingCount: number;
    searching: boolean;
    nowMs: number;
    owned: MobileOwnedEconomyIds;
    balance: number | null;
    vrcPlus: boolean | null;
    purchasingListingId: string;
    onOpenListing: (listing: MobileStoreListing) => void;
    onPurchase: (listing: MobileStoreListing) => void;
    onRetry: () => void;
    onShowMore: () => void;
}) {
    const { t } = useTranslation('mobile');
    const hasShelves = shelves.length > 0;

    if (status === 'loading' && !hasShelves) {
        return <StoreStateBlock busy title={t('store.loading')} />;
    }
    if (status === 'error' && !hasShelves) {
        return (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                <SettingsFailure
                    message={t('store.failed_to_load')}
                    detail={error}
                />
                <button
                    type="button"
                    onClick={onRetry}
                    className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t('common.retry')}
                </button>
            </div>
        );
    }
    if (visibleShelves.length === 0) {
        return (
            <StoreStateBlock
                icon={StoreIcon}
                title={searching ? t('store.empty_search') : t('store.empty')}
            />
        );
    }

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col px-3 py-3">
            {status === 'error' ? (
                <div className="mb-2">
                    <SettingsFailure
                        message={t('store.error')}
                        detail={error}
                    />
                </div>
            ) : null}
            {visibleShelves.map((shelf, index) => (
                <StoreShelfSection
                    key={`${shelf.id}-${index}`}
                    shelf={shelf}
                    nowMs={nowMs}
                    owned={owned}
                    balance={balance}
                    vrcPlus={vrcPlus}
                    purchasingListingId={purchasingListingId}
                    onOpenListing={onOpenListing}
                    onPurchase={onPurchase}
                />
            ))}
            <div className="flex shrink-0 items-center justify-center px-4 py-2">
                {totalListings > visibleListingCount ? (
                    <button
                        type="button"
                        onClick={onShowMore}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('store.show_more')}
                    </button>
                ) : (
                    <span className="text-muted-foreground text-xs">
                        {t('store.all_loaded')}
                    </span>
                )}
            </div>
        </div>
    );
}
