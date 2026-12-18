// freegg 网站账号的登录对话框：表单本体 + 包好的对话框。
// 网易云页与媒体工具（「登录网站账号」按钮，宿主挂在 `GlobalHosts`）共用。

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
