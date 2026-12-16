// freegg 网站账号登录卡片：未登录时整页只显示它。

import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { openExternalLink } from '@/services/entityMediaService';
import { Button } from '@/ui/shadcn/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from '@/ui/shadcn/card';
import { Checkbox } from '@/ui/shadcn/checkbox';
import { Field, FieldGroup, FieldLabel } from '@/ui/shadcn/field';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';

import type { MusicParseController } from './useMusicParse';

const FREEGG_AUTH_URL = 'https://freegg.top/auth.html';

export function LoginCard({ login }: { login: MusicParseController['login'] }) {
    const { t } = useTranslation();

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void login.submit();
    };

    const canSubmit = Boolean(login.username.trim() && login.password);

    return (
        <Card className="max-w-md" data-testid="freegg-music-login-card">
            <CardHeader>
                <CardTitle>{t('view.freegg_music.login_title')}</CardTitle>
                <CardDescription>
                    {t('view.freegg_parse.login_required')}
                </CardDescription>
            </CardHeader>
            <CardContent>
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
                            {login.error.message ||
                                t('view.freegg_parse.login_failed')}
                        </p>
                    ) : null}

                    <Button
                        type="submit"
                        data-testid="freegg-music-login-submit"
                        disabled={login.busy || !canSubmit}
                    >
                        {login.busy ? (
                            <Spinner data-icon="inline-start" />
                        ) : null}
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
            </CardContent>
        </Card>
    );
}
