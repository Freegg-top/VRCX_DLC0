// freegg 网站账号的登录界面：页面上一行紧凑的账号条 + 点开后弹出的登录对话框。
// 网易云页也复用这里的对话框（那边只需要登录网站账号，界面不带解析面板）。

import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { openExternalLink } from '@/services/entityMediaService';
import { Button } from '@/ui/shadcn/button';
import { Checkbox } from '@/ui/shadcn/checkbox';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Field, FieldGroup, FieldLabel } from '@/ui/shadcn/field';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';

import type { FreeggLoginController } from './useFreeggLogin';

const FREEGG_AUTH_URL = 'https://freegg.top/auth.html';

/** 与页面工具栏同高的一行账号条：左边一句说明，右边一个操作。 */
const ROW_CLASS_NAME =
    'flex min-h-9 min-w-0 items-center justify-between gap-3 rounded-lg border px-3 py-1';

/** 未登录：一句话说明 + 「登录账号」按钮，登录界面在对话框里。 */
export function WebsiteLoginRow({ onOpenLogin }: { onOpenLogin: () => void }) {
    const { t } = useTranslation();

    return (
        <div className={ROW_CLASS_NAME} data-testid="freegg-music-login-row">
            <span
                className="text-muted-foreground min-w-0 truncate text-xs"
                data-testid="freegg-music-login-hint"
            >
                {t('view.freegg_music.login_row_hint')}
            </span>
            <Button
                type="button"
                size="sm"
                data-testid="freegg-music-login-open"
                onClick={onOpenLogin}
            >
                {t('view.freegg_music.login_account_action')}
            </Button>
        </div>
    );
}

/** 已登录：左边网站账号，右边一个小「退出」按钮。 */
export function WebsiteSessionRow({
    name,
    onLogout
}: {
    name: string;
    onLogout: () => void;
}) {
    const { t } = useTranslation();

    return (
        <div className={ROW_CLASS_NAME} data-testid="freegg-music-session">
            <span
                className="min-w-0 truncate text-sm"
                data-testid="freegg-music-session-name"
            >
                {t('view.freegg_parse.logged_in_as', { name })}
            </span>
            <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="freegg-music-logout"
                onClick={onLogout}
            >
                {t('view.freegg_music.logout_action')}
            </Button>
        </div>
    );
}

/** 登录表单本体：用户名 / 密码 / 记住登录 / 报错 / 提交 / 去网站注册。 */
export function WebsiteLoginForm({ login }: { login: FreeggLoginController }) {
    const { t } = useTranslation();

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void login.submit();
    };

    const canSubmit = Boolean(login.username.trim() && login.password);

    return (
        <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
            <FieldGroup className="gap-3">
                <Field>
                    <FieldLabel htmlFor="freegg-music-username">
                        {t('view.freegg_parse.username')}
                    </FieldLabel>
                    <Input
                        id="freegg-music-username"
                        data-testid="freegg-music-login-username"
                        autoComplete="username"
                        disabled={login.busy}
                        value={login.username}
                        onChange={(event) =>
                            login.setUsername(event.target.value)
                        }
                    />
                </Field>
                <Field>
                    <FieldLabel htmlFor="freegg-music-password">
                        {t('view.freegg_parse.password')}
                    </FieldLabel>
                    <Input
                        id="freegg-music-password"
                        data-testid="freegg-music-login-password"
                        type="password"
                        autoComplete="current-password"
                        disabled={login.busy}
                        value={login.password}
                        onChange={(event) =>
                            login.setPassword(event.target.value)
                        }
                    />
                </Field>
                <Field orientation="horizontal">
                    <Checkbox
                        id="freegg-music-remember"
                        data-testid="freegg-music-login-remember"
                        checked={login.remember}
                        disabled={login.busy}
                        onCheckedChange={(checked) =>
                            login.setRemember(checked === true)
                        }
                    />
                    <FieldLabel htmlFor="freegg-music-remember">
                        {t('view.freegg_parse.remember_me')}
                    </FieldLabel>
                </Field>
            </FieldGroup>

            {login.error ? (
                <p
                    className="text-destructive text-xs break-words"
                    role="alert"
                    data-testid="freegg-music-login-error"
                >
                    {login.error.message || t('view.freegg_parse.login_failed')}
                </p>
            ) : null}

            <Button
                type="submit"
                data-testid="freegg-music-login-submit"
                disabled={login.busy || !canSubmit}
            >
                {login.busy ? <Spinner data-icon="inline-start" /> : null}
                {t('view.freegg_parse.login')}
            </Button>

            <Button
                type="button"
                variant="link"
                className="text-muted-foreground h-auto self-start p-0 text-xs"
                data-testid="freegg-music-open-website"
                onClick={() => void openExternalLink(FREEGG_AUTH_URL)}
            >
                {t('view.freegg_parse.open_on_website')}
            </Button>
        </form>
    );
}

/** 登录对话框：点外面 / Esc / 关闭按钮都会关掉，登录成功后由调用方关闭。 */
export function WebsiteLoginDialog({
    open,
    onOpenChange,
    login
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    login: FreeggLoginController;
}) {
    const { t } = useTranslation();

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                className="sm:max-w-sm"
                data-testid="freegg-music-login-dialog"
            >
                <DialogHeader>
                    <DialogTitle>
                        {t('view.freegg_music.website_login_dialog_title')}
                    </DialogTitle>
                    <DialogDescription>
                        {t(
                            'view.freegg_music.website_login_dialog_description'
                        )}
                    </DialogDescription>
                </DialogHeader>
                <WebsiteLoginForm login={login} />
            </DialogContent>
        </Dialog>
    );
}
