// 网易云页的账号界面：扫码登录对话框（新界面左侧栏的登录区也在用）。

import { QrCodeIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    isQrDeadEnd,
    NETEASE_QR_UI_LABEL_KEYS,
    type NeteaseQrUiStatus
} from './neteaseMusicModel';
import type { NeteaseQrState } from './useNeteaseMusic';

const QR_IMAGE_STATUSES: readonly NeteaseQrUiStatus[] = [
    'waiting',
    'scanned',
    'confirmed'
];

/**
 * 扫码登录对话框：二维码 / 状态 / 刷新都在这里，轮询规则与之前卡片里的一致
 * （由 useNeteaseMusic 负责：对话框打开期间才取码并轮询）。
 */
export function NeteaseLoginDialog({
    open,
    onOpenChange,
    qr,
    onRefresh
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    qr: NeteaseQrState;
    onRefresh: () => void;
}) {
    const { t } = useTranslation();
    const showImage =
        Boolean(qr.image) && QR_IMAGE_STATUSES.includes(qr.status);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                className="sm:max-w-sm"
                data-testid="netease-login-dialog"
            >
                <DialogHeader>
                    <DialogTitle>
                        {t('view.netease_music.login_title')}
                    </DialogTitle>
                    <DialogDescription>
                        {t('view.netease_music.login_note')}
                    </DialogDescription>
                </DialogHeader>

                <div className="flex flex-col items-center gap-2">
                    {showImage && qr.image ? (
                        <img
                            src={qr.image}
                            alt={t('view.netease_music.login_note')}
                            className="size-[220px] rounded-lg border bg-white p-1"
                            data-testid="netease-qr-image"
                        />
                    ) : (
                        <div className="bg-muted/40 flex size-[220px] items-center justify-center rounded-lg border border-dashed">
                            {qr.status === 'loading' ? (
                                <Spinner className="text-muted-foreground size-5" />
                            ) : (
                                <QrCodeIcon className="text-muted-foreground size-6" />
                            )}
                        </div>
                    )}
                    <p
                        className="text-muted-foreground text-center text-xs break-words"
                        data-testid="netease-qr-status"
                    >
                        {t(NETEASE_QR_UI_LABEL_KEYS[qr.status])}
                        {qr.message ? ` · ${qr.message}` : ''}
                    </p>
                    {isQrDeadEnd(qr.status) ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="netease-qr-refresh"
                            onClick={onRefresh}
                        >
                            {t('view.freegg_music.qr_refresh')}
                        </Button>
                    ) : null}
                </div>
            </DialogContent>
        </Dialog>
    );
}
