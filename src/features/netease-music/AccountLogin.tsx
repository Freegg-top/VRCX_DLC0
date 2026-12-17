// 网易云页的账号界面：页面上一行紧凑的账号条 + 扫码登录对话框 + 网站绑定状态行。
// 登录前后都要让用户看到网站侧的状态（生成播放链接靠网站账号）。

import { QrCodeIcon, TriangleAlertIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Badge } from '@/ui/shadcn/badge';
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
    type NeteaseQrUiStatus,
    type NeteaseSession
} from './neteaseMusicModel';
import type { NeteaseMusicController, NeteaseQrState } from './useNeteaseMusic';

type WebsiteController = NeteaseMusicController['website'];

const QR_IMAGE_STATUSES: readonly NeteaseQrUiStatus[] = [
    'waiting',
    'scanned',
    'confirmed'
];

/** 与页面工具栏同高的一行账号条：左边账号或说明，右边一个操作。 */
const ROW_CLASS_NAME =
    'flex min-h-9 min-w-0 items-center justify-between gap-3 rounded-lg border px-3 py-1';

/** 未登录：一句话说明 + 「登录账号」按钮，二维码在对话框里。 */
export function NeteaseLoginRow({ onOpenLogin }: { onOpenLogin: () => void }) {
    const { t } = useTranslation();

    return (
        <div className={ROW_CLASS_NAME} data-testid="netease-login-row">
            <span
                className="text-muted-foreground min-w-0 truncate text-xs"
                data-testid="netease-login-hint"
            >
                {t('view.netease_music.login_row_hint')}
            </span>
            <Button
                type="button"
                size="sm"
                data-testid="netease-login-open"
                onClick={onOpenLogin}
            >
                {t('view.netease_music.login_action')}
            </Button>
        </div>
    );
}

/** 已登录：头像 + 昵称，右边一个小「退出」按钮。 */
export function NeteaseSessionRow({
    session,
    onLogout
}: {
    session: NeteaseSession;
    onLogout: () => void;
}) {
    const { t } = useTranslation();
    const fallback = session.nickname.trim().slice(0, 2).toUpperCase() || '?';

    return (
        <div className={ROW_CLASS_NAME} data-testid="netease-session">
            <div className="flex min-w-0 items-center gap-2">
                <Avatar size="sm">
                    {session.avatarUrl ? (
                        <AvatarImage src={session.avatarUrl} alt="" />
                    ) : null}
                    <AvatarFallback>{fallback}</AvatarFallback>
                </Avatar>
                <span
                    className="truncate text-sm"
                    data-testid="netease-nickname"
                >
                    {session.nickname}
                </span>
                {session.vipType > 0 ? (
                    <Badge
                        variant="secondary"
                        className="h-4 px-1 text-[10px]"
                        data-testid="netease-vip-badge"
                    >
                        VIP
                    </Badge>
                ) : null}
            </div>
            <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="netease-logout"
                onClick={onLogout}
            >
                {t('view.netease_music.logout_action')}
            </Button>
        </div>
    );
}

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

/**
 * 网站侧状态：生成播放链接靠网站账号，所以登录网易云前后都要说清楚
 * 「网站登没登录 / 有没有绑网易云」，并给出把本机 cookie 同步过去的一键操作。
 * 这一行紧跟在账号条下面，保持紧凑。
 */
export function WebsiteStatusLine({
    website,
    canSync,
    onOpenWebsiteLogin,
    onOpenParsePage
}: {
    website: WebsiteController;
    /** 本机没有网易云登录态时没有 cookie 可同步。 */
    canSync: boolean;
    onOpenWebsiteLogin: () => void;
    onOpenParsePage: () => void;
}) {
    const { t } = useTranslation();
    const { state } = website;
    const checking = state.status === 'checking' || state.status === 'unknown';
    const bound = state.loggedIn && state.bound;
    const mismatch = bound && !website.sameAccount;

    let text = '';
    if (checking) {
        text = t('view.netease_music.website_checking');
    } else if (state.status === 'error') {
        text = state.error?.message || t('view.freegg_music.error_generic');
    } else if (!state.loggedIn) {
        text = t('view.netease_music.website_not_logged_in');
    } else if (mismatch) {
        text = t('view.netease_music.website_mismatch');
    } else if (bound) {
        text = t('view.netease_music.website_bound');
    } else {
        text = t('view.netease_music.website_not_bound');
    }

    return (
        <div
            className="flex min-w-0 flex-col gap-1.5"
            data-testid="netease-website-status"
        >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                {checking ? (
                    <Spinner className="text-muted-foreground size-3.5 shrink-0" />
                ) : null}
                <span className="min-w-0 text-xs break-words">
                    {state.loggedIn && state.name
                        ? `${t('view.netease_music.website_logged_in', {
                              name: state.name
                          })} · ${text}`
                        : text}
                </span>
                {state.status === 'error' ? (
                    <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        data-testid="netease-website-retry"
                        onClick={() => void website.refresh()}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                ) : null}
                {canSync && state.loggedIn && (!bound || mismatch) ? (
                    <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={state.syncing}
                        data-testid="netease-website-sync"
                        onClick={() => void website.sync()}
                    >
                        {state.syncing ? (
                            <Spinner data-icon="inline-start" />
                        ) : null}
                        {t('view.netease_music.website_sync')}
                    </Button>
                ) : null}
                {!state.loggedIn && !checking ? (
                    <>
                        <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            data-testid="netease-website-login-open"
                            onClick={onOpenWebsiteLogin}
                        >
                            {t('view.freegg_music.login_account_action')}
                        </Button>
                        <Button
                            type="button"
                            size="xs"
                            variant="link"
                            className="h-auto p-0 text-xs"
                            data-testid="netease-open-parse-page"
                            onClick={onOpenParsePage}
                        >
                            {t('view.netease_music.open_parse_page')}
                        </Button>
                    </>
                ) : null}
            </div>
            {state.syncError ? (
                <p
                    className="text-destructive flex items-start gap-1.5 text-xs break-words"
                    role="alert"
                    data-testid="netease-website-sync-error"
                >
                    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0">
                        {state.syncError.message ||
                            t('view.freegg_music.error_generic')}
                    </span>
                </p>
            ) : null}
        </div>
    );
}
