// 页面上的登录行：一行说完账号状态，扫码界面收进弹窗里。
//
// 未登录：左边一句说明，右边「登录账号」；已登录：头像 + 昵称，右边「退出」。

import { LogOutIcon, UserIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';

import { BILI_CARD_CLASS } from './biliTheme';
import type { BiliSessionSummary } from './miniBiliRepository';

export function LoginRow({
    session,
    onLogin,
    onLogout,
    testId = 'mini-bili-login-row'
}: {
    session: BiliSessionSummary | null;
    onLogin: () => void;
    onLogout: () => void;
    testId?: string;
}) {
    const { t } = useTranslation();
    const loggedIn = session?.loggedIn === true;

    if (!loggedIn) {
        return (
            <div
                className={cn(
                    'flex shrink-0 items-center gap-3 px-3 py-2',
                    BILI_CARD_CLASS
                )}
                data-testid={testId}
            >
                <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
                    {t('view.mini_bili.login_row_hint')}
                </span>
                <Button
                    type="button"
                    size="sm"
                    className="shrink-0"
                    data-testid="mini-bili-show-login"
                    onClick={onLogin}
                >
                    {t('view.mini_bili.login_button')}
                </Button>
            </div>
        );
    }

    const name = session?.uname || t('view.mini_bili.unknown_user');
    return (
        <div
            className={cn(
                'flex shrink-0 items-center gap-3 px-3 py-2',
                BILI_CARD_CLASS
            )}
            data-testid={testId}
        >
            <Avatar className="size-6">
                {session?.face ? (
                    <AvatarImage
                        src={session.face}
                        alt={name}
                        referrerPolicy="no-referrer"
                    />
                ) : null}
                <AvatarFallback>
                    <UserIcon className="size-3.5" />
                </AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {name}
            </span>
            <Button
                type="button"
                variant="ghost"
                size="xs"
                className="shrink-0"
                data-testid="mini-bili-logout"
                onClick={onLogout}
            >
                <LogOutIcon data-icon="inline-start" />
                {t('view.mini_bili.logout_action')}
            </Button>
        </div>
    );
}
