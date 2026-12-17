// 扫码登录弹窗：二维码 + 扫码状态 + 换一张二维码。
//
// 弹窗只负责界面：二维码申请、轮询与过期判断都在 `useMiniBili` 里。
// 登录成功时 hook 会把 `open` 置回 false，弹窗随之关闭；Esc、点外面与
// 右上角的关闭按钮走 Dialog 自己的 `onOpenChange`。

import { QrCodeIcon, RefreshCwIcon } from 'lucide-react';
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

import type { MiniBiliQrState } from './useMiniBili';

export function LoginDialog({
    open,
    onOpenChange,
    qr,
    onRefresh
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    qr: MiniBiliQrState | null;
    onRefresh: () => void;
}) {
    const { t } = useTranslation();

    const status = qr?.status ?? 'loading';
    const statusText =
        status === 'waiting'
            ? t('view.freegg_music.qr_waiting')
            : status === 'scanned'
              ? t('view.freegg_music.qr_scanned')
              : status === 'expired'
                ? t('view.freegg_music.qr_expired')
                : status === 'failed'
                  ? t('view.freegg_music.qr_failed')
                  : t('view.freegg_music.qr_loading');
    const needsRefresh = status === 'expired' || status === 'failed';

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                className="sm:max-w-sm"
                data-testid="mini-bili-login-dialog"
            >
                <DialogHeader>
                    <DialogTitle>{t('view.mini_bili.login_title')}</DialogTitle>
                    <DialogDescription>
                        {t('view.mini_bili.login_note')}
                    </DialogDescription>
                </DialogHeader>

                <div className="flex flex-col items-center gap-3">
                    {/* 二维码是灰度 PNG，深色主题下垫一层白底才扫得出来 */}
                    <div className="flex size-[236px] items-center justify-center rounded-lg bg-white p-2">
                        {qr?.image ? (
                            <img
                                className="size-[220px]"
                                src={qr.image}
                                alt={t('view.mini_bili.qr_alt')}
                                data-testid="mini-bili-qr-image"
                            />
                        ) : status === 'loading' ? (
                            <Spinner className="text-muted-foreground size-6" />
                        ) : (
                            <QrCodeIcon className="size-10 text-neutral-400" />
                        )}
                    </div>

                    <p
                        className="text-muted-foreground flex items-center gap-1.5 text-xs"
                        role="status"
                        data-testid="mini-bili-qr-status"
                    >
                        {status === 'waiting' || status === 'scanned' ? (
                            <Spinner className="size-3.5" />
                        ) : null}
                        {statusText}
                    </p>

                    {qr?.error ? (
                        <p
                            className="text-destructive text-xs break-words"
                            role="alert"
                            data-testid="mini-bili-qr-error"
                        >
                            {qr.error || t('view.freegg_music.error_generic')}
                        </p>
                    ) : null}

                    {needsRefresh ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="mini-bili-qr-refresh"
                            onClick={onRefresh}
                        >
                            <RefreshCwIcon data-icon="inline-start" />
                            {t('view.freegg_music.qr_refresh')}
                        </Button>
                    ) : null}
                </div>
            </DialogContent>
        </Dialog>
    );
}
