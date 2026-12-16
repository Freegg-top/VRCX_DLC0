// 音乐账号绑定卡片：扫码（网易云 / QQ 音乐）或 Cookie 导入。

import { ChevronRightIcon, QrCodeIcon, XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import {
    Card,
    CardAction,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from '@/ui/shadcn/card';
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger
} from '@/ui/shadcn/collapsible';
import { Spinner } from '@/ui/shadcn/spinner';
import { Textarea } from '@/ui/shadcn/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';

import {
    BINDABLE_PLATFORMS,
    isBindablePlatform,
    isQrDeadEnd,
    MUSIC_QR_STATUS_LABEL_KEYS,
    platformLabelKey,
    type MusicQrStatus
} from './MusicParseModel';
import type { MusicParseController } from './useMusicParse';

type BindController = MusicParseController['bind'];

export function BindCard({
    bind,
    closable,
    onClose
}: {
    bind: BindController;
    closable: boolean;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const qr = bind.qr;
    const platformLabel = (id: string) => {
        const key = platformLabelKey(id);
        return key ? t(key) : id;
    };
    const status: MusicQrStatus | null = qr?.status ?? null;
    const showImage =
        Boolean(qr?.image) && (status === 'waiting' || status === 'scanned');

    return (
        <Card data-testid="freegg-music-bind-card">
            <CardHeader>
                <CardTitle>{t('view.freegg_music.bind_title')}</CardTitle>
                <CardDescription>
                    {t('view.freegg_music.bind_description')}
                </CardDescription>
                {closable ? (
                    <CardAction>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('view.freegg_music.bind_close')}
                            title={t('view.freegg_music.bind_close')}
                            data-testid="freegg-music-bind-close"
                            onClick={onClose}
                        >
                            <XIcon />
                        </Button>
                    </CardAction>
                ) : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <ToggleGroup
                    variant="outline"
                    size="sm"
                    value={[bind.platform]}
                    onValueChange={(next) => {
                        const value = next[0];
                        if (value && isBindablePlatform(value)) {
                            bind.open(value);
                        }
                    }}
                >
                    {BINDABLE_PLATFORMS.map((id) => (
                        <ToggleGroupItem
                            key={id}
                            value={id}
                            data-testid={`freegg-music-bind-tab-${id}`}
                        >
                            {platformLabel(id)}
                        </ToggleGroupItem>
                    ))}
                </ToggleGroup>

                <div className="flex flex-col items-center gap-2">
                    <p className="text-muted-foreground text-xs">
                        {t('view.freegg_music.qr_scan_hint', {
                            platform: platformLabel(bind.platform)
                        })}
                    </p>
                    {showImage && qr?.image ? (
                        <img
                            src={qr.image}
                            alt={t('view.freegg_music.qr_scan_hint', {
                                platform: platformLabel(bind.platform)
                            })}
                            className="size-40 rounded-lg border bg-white p-1"
                            data-testid="freegg-music-qr-image"
                        />
                    ) : (
                        <div className="bg-muted/40 flex size-40 items-center justify-center rounded-lg border border-dashed">
                            {status === 'loading' || !status ? (
                                <Spinner className="text-muted-foreground size-5" />
                            ) : (
                                <QrCodeIcon className="text-muted-foreground size-6" />
                            )}
                        </div>
                    )}
                    {status ? (
                        <p
                            className="text-muted-foreground text-center text-xs break-words"
                            data-testid="freegg-music-qr-status"
                        >
                            {t(MUSIC_QR_STATUS_LABEL_KEYS[status])}
                            {qr?.message ? ` · ${qr.message}` : ''}
                        </p>
                    ) : null}
                    {status && isQrDeadEnd(status) ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="freegg-music-qr-refresh"
                            onClick={() => bind.open(bind.platform)}
                        >
                            {t('view.freegg_music.qr_refresh')}
                        </Button>
                    ) : null}
                </div>

                <Collapsible>
                    <CollapsibleTrigger
                        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
                        data-testid="freegg-music-cookie-toggle"
                    >
                        <ChevronRightIcon className="size-3.5" />
                        {t('view.freegg_music.bind_cookie_toggle')}
                    </CollapsibleTrigger>
                    <CollapsibleContent className="mt-2 flex flex-col gap-2">
                        <Textarea
                            value={bind.cookie}
                            placeholder={t(
                                'view.freegg_music.bind_cookie_placeholder'
                            )}
                            disabled={bind.cookieBusy}
                            data-testid="freegg-music-cookie-input"
                            onChange={(event) =>
                                bind.setCookie(event.target.value)
                            }
                        />
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="self-start"
                            disabled={bind.cookieBusy || !bind.cookie.trim()}
                            data-testid="freegg-music-cookie-submit"
                            onClick={() => void bind.submitCookie()}
                        >
                            {bind.cookieBusy ? (
                                <Spinner data-icon="inline-start" />
                            ) : null}
                            {t('view.freegg_music.bind_cookie_submit')}
                        </Button>
                    </CollapsibleContent>
                </Collapsible>

                {bind.error ? (
                    <p
                        className="text-destructive text-xs break-words"
                        role="alert"
                        data-testid="freegg-music-bind-error"
                    >
                        {bind.error.message ||
                            t('view.freegg_music.error_generic')}
                    </p>
                ) : null}
            </CardContent>
        </Card>
    );
}
