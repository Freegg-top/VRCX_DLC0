import { ImageIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { economyImageUrl } from '@/components/economy/economyDisplay';
import { Button } from '@/ui/shadcn/button';
import { Checkbox } from '@/ui/shadcn/checkbox';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Spinner } from '@/ui/shadcn/spinner';

import { FREE_STORE_I18N } from '../vrchatStoreConstants';
import type { FreeStoreNoticeDialog } from './useFreeStoreNotice';

/**
 * 免费商店物品提示对话框（旧版 `components/dialogs/FreeStoreItemDialog.vue`）。
 *
 * 展示后进入领取流程（逐条 `purchaseListing({ totalPrice: 0, quantity: 1 })`）；
 * 「不再显示」复选框 = 关闭整个功能（`VRCX_freeStoreItemNotifications` → false）。
 */
export function FreeStoreItemDialog({
    dialog,
    isClaiming,
    dontShowAgain,
    onDontShowAgainChange,
    onClose,
    onClaim
}: {
    dialog: FreeStoreNoticeDialog;
    isClaiming: boolean;
    dontShowAgain: boolean;
    onDontShowAgainChange: (value: boolean) => void;
    onClose: () => void;
    onClaim: () => void;
}) {
    const { t } = useTranslation();

    return (
        <Dialog
            open={dialog.visible}
            onOpenChange={(open) => {
                if (!open) {
                    onClose();
                }
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {t(`${FREE_STORE_I18N}.header`, {
                            defaultValue: 'Free Store Items'
                        })}
                    </DialogTitle>
                    <DialogDescription>
                        {t(`${FREE_STORE_I18N}.description`, {
                            defaultValue:
                                'These free items are available in the VRChat store.'
                        })}
                    </DialogDescription>
                </DialogHeader>

                <div className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto">
                    {dialog.listings.map((listing) => {
                        const imageUrl = economyImageUrl(
                            listing.imageUrl,
                            listing.imageId,
                            128
                        );
                        return (
                            <div
                                key={listing.id}
                                className="flex items-center gap-3"
                            >
                                <span className="bg-muted flex size-12 shrink-0 items-center justify-center overflow-hidden rounded">
                                    {imageUrl ? (
                                        <img
                                            src={imageUrl}
                                            alt=""
                                            loading="lazy"
                                            className="size-full object-cover"
                                        />
                                    ) : (
                                        <ImageIcon className="text-muted-foreground size-4" />
                                    )}
                                </span>
                                <div className="min-w-0">
                                    <div className="truncate text-sm">
                                        {listing.displayName}
                                    </div>
                                    {listing.subtitle ? (
                                        <div className="text-muted-foreground truncate text-xs">
                                            {listing.subtitle}
                                        </div>
                                    ) : null}
                                </div>
                            </div>
                        );
                    })}
                </div>

                <DialogFooter>
                    <label className="inline-flex items-center gap-2 text-sm sm:mr-auto">
                        <Checkbox
                            checked={dontShowAgain}
                            onCheckedChange={(checked) =>
                                onDontShowAgainChange(checked === true)
                            }
                        />
                        <span>
                            {t(`${FREE_STORE_I18N}.dont_show_again`, {
                                defaultValue: "Don't show this again"
                            })}
                        </span>
                    </label>
                    <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={onClose}
                    >
                        {t(`${FREE_STORE_I18N}.close`, {
                            defaultValue: 'Close'
                        })}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        disabled={isClaiming}
                        onClick={onClaim}
                    >
                        {isClaiming ? <Spinner aria-hidden="true" /> : null}
                        {t(`${FREE_STORE_I18N}.claim`, {
                            defaultValue: 'Claim All'
                        })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
