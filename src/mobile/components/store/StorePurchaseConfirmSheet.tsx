import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import type { MobileStorePendingPurchase } from '../../state/mobileStoreStore';
import { BottomSheet } from '../feed/BottomSheet';
import type { MobileStoreListing } from './storeModel';

/**
 * 购买确认抽屉（桌面 `useModalStore.confirm` 的触屏落点）。
 *
 * 文案与桌面同口径：展示价 = VRC+ 折扣后的成交价，并写明「VRC Credits 是真钱买的、
 * 不可撤销」。点「确认购买」后控制器会**再复核一次**身份与价格（确认期间切了聚焦 /
 * 会话轮换 / VRC+ 变未知一律放弃）。
 */
export function StorePurchaseConfirmSheet({
    pending,
    listing,
    busy,
    onCancel,
    onConfirm
}: {
    pending: MobileStorePendingPurchase | null;
    listing: MobileStoreListing | null;
    busy: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    const { t } = useTranslation('mobile');

    if (!pending || !listing) {
        return null;
    }

    return (
        <BottomSheet
            open
            title={t('store.purchase_confirm_title')}
            closeLabel={t('common.close')}
            onClose={onCancel}
        >
            <div className="flex flex-col gap-4 px-2 pt-1">
                <p className="text-sm leading-relaxed">
                    {t('store.purchase_confirm', {
                        name: listing.displayName,
                        price: pending.price.toLocaleString()
                    })}
                </p>
                <div className="flex gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        className="h-11 flex-1 rounded-xl"
                        onClick={onCancel}
                    >
                        {t('common.cancel')}
                    </Button>
                    <Button
                        type="button"
                        className="h-11 flex-1 rounded-xl"
                        disabled={busy}
                        onClick={onConfirm}
                    >
                        {busy ? (
                            <Spinner className="size-4" aria-hidden="true" />
                        ) : null}
                        {t('store.purchase_confirm_ok')}
                    </Button>
                </div>
            </div>
        </BottomSheet>
    );
}
