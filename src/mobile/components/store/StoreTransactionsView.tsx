import { ReceiptIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { MobileStoreListSlice } from '../../state/mobileStoreStore';
import { formatCredits, formatStoreDate } from './storeDisplay';
import { StoreListShell } from './StoreListShell';
import type { MobileStoreTransactionRow } from './storeModel';

/**
 * 交易记录（桌面 `PurchaseHistoryDialog` 的「交易记录」页签）。
 *
 * 桌面行上的「来自 / 发给」可以点开用户对话框；手机端这一页没有用户详情的落点，
 * 所以只显示名字，不给假按钮。
 */
export function StoreTransactionsView({
    slice,
    onRetry,
    onShowMore
}: {
    slice: MobileStoreListSlice<MobileStoreTransactionRow>;
    onRetry: () => void;
    onShowMore: () => void;
}) {
    const { t } = useTranslation('mobile');
    const visible = slice.rows.slice(0, slice.visibleCount);

    return (
        <StoreListShell
            status={slice.status}
            error={slice.error}
            rowCount={slice.rows.length}
            emptyIcon={ReceiptIcon}
            emptyTitle={t('store.empty_transactions')}
            errorTitle={t('store.failed_to_load_transactions')}
            onRetry={onRetry}
            hasMore={slice.rows.length > visible.length}
            onShowMore={onShowMore}
        >
            {visible.map((transaction, index) => (
                <TransactionRow
                    key={
                        transaction.transactionLineId || `transaction-${index}`
                    }
                    transaction={transaction}
                />
            ))}
        </StoreListShell>
    );
}

function TransactionParty({
    label,
    displayName
}: {
    label: string;
    displayName: string;
}) {
    if (!displayName) {
        return null;
    }
    return (
        <span className="min-w-0 truncate">
            {label} {displayName}
        </span>
    );
}

function TransactionRow({
    transaction
}: {
    transaction: MobileStoreTransactionRow;
}) {
    const { t } = useTranslation('mobile');
    const amount = transaction.amount;
    const balance = transaction.balance;

    return (
        <li className="flex items-center gap-3 px-3 py-2.5">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 truncate text-sm font-medium">
                        {transaction.listingDisplayName ||
                            transaction.reasonLabel ||
                            transaction.transactionLineId}
                    </span>
                    {transaction.reasonLabel &&
                    transaction.listingDisplayName ? (
                        <span className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                            {transaction.reasonLabel}
                        </span>
                    ) : null}
                </div>
                <span className="text-muted-foreground flex min-w-0 gap-2 text-xs">
                    <TransactionParty
                        label={t('store.from')}
                        displayName={transaction.fromUserDisplayName}
                    />
                    <TransactionParty
                        label={t('store.to')}
                        displayName={transaction.toUserDisplayName}
                    />
                </span>
                <span className="text-muted-foreground/80 truncate text-xs tabular-nums">
                    {[formatStoreDate(transaction.date), transaction.platform]
                        .filter(Boolean)
                        .join(' · ')}
                </span>
            </div>
            <span className="flex shrink-0 flex-col items-end gap-0.5">
                <span
                    className={cn(
                        'text-sm font-medium tabular-nums',
                        amount > 0 && 'text-emerald-600 dark:text-emerald-400'
                    )}
                >
                    {amount > 0 ? '+' : ''}
                    {formatCredits(amount)}
                </span>
                {balance !== null ? (
                    <span className="text-muted-foreground text-xs tabular-nums">
                        {t('store.balance_after', {
                            value: formatCredits(balance)
                        })}
                    </span>
                ) : null}
            </span>
        </li>
    );
}
