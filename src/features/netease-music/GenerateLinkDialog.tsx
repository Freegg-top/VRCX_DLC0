// 生成播放链接对话框：单曲 / 整张歌单共用。
// 生成前先确认网站账号已登录且绑定的就是本机这个网易云账号，缺一步就地自动同步。

import { TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    freeggPost,
    freeggUrl
} from '@/features/freegg-parse/freeggApiRepository';
import {
    DEFAULT_MUSIC_QUALITY,
    isVideoMode,
    MUSIC_MODE_OPTIONS,
    MUSIC_ORDER_OPTIONS,
    MUSIC_QUALITY_OPTIONS,
    readApiError,
    type MusicOption,
    type MusicOrder,
    type MusicOutputMode,
    type MusicQuality
} from '@/features/freegg-parse/music-parse/MusicParseModel';
import { copyTextToClipboard } from '@/services/clipboardService';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';

import {
    buildNeteaseGenerateBody,
    type NeteaseGenerateResult,
    type NeteaseGenerateTarget
} from './neteaseMusicModel';
import type {
    NeteaseEnsureReason,
    NeteaseMusicController
} from './useNeteaseMusic';

const GENERATE_PATH = '/api/music/generate';

type WebsiteController = NeteaseMusicController['website'];

type GeneratedLink = {
    link: string;
    ttlDays: number;
    trackTotal: number;
    warning: string | null;
};

type BlockedState = {
    reason: NeteaseEnsureReason;
    message: string;
};

/** 取回放组里选中的值；取消选中（空数组）时返回 null。 */
function optionValue<T extends string>(
    options: readonly MusicOption<T>[],
    next: string[]
): T | null {
    const value = next[0];
    return options.find((option) => option.value === value)?.value ?? null;
}

function OptionRow({
    label,
    note,
    children
}: {
    label: string;
    note?: string | null;
    children: ReactNode;
}) {
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-muted-foreground w-20 shrink-0 text-xs">
                {label}
            </span>
            {children}
            {note ? (
                <span className="text-muted-foreground text-xs">{note}</span>
            ) : null}
        </div>
    );
}

export function GenerateLinkDialog({
    open,
    onOpenChange,
    target,
    website,
    onOpenWebsiteLogin,
    onOpenParsePage
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    target: NeteaseGenerateTarget | null;
    website: WebsiteController;
    onOpenWebsiteLogin: () => void;
    onOpenParsePage: () => void;
}) {
    const { t } = useTranslation();
    const [mode, setMode] = useState<MusicOutputMode>('lite');
    const [quality, setQuality] = useState<MusicQuality>(DEFAULT_MUSIC_QUALITY);
    const [order, setOrder] = useState<MusicOrder>('list');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [blocked, setBlocked] = useState<BlockedState | null>(null);
    const [result, setResult] = useState<GeneratedLink | null>(null);

    // 换了目标就清掉上一次的结果，免得把旧链接当成新的
    const targetKey = target ? `${target.kind}:${target.id}` : '';
    useEffect(() => {
        setResult(null);
        setError('');
        setBlocked(null);
    }, [targetKey]);

    // 网站账号在别处登录好了：之前「没登录网站」的拦截自动解除
    const websiteLoggedIn = website.state.loggedIn;
    const blockedReason = blocked?.reason ?? null;
    useEffect(() => {
        if (websiteLoggedIn && blockedReason === 'not_logged_in') {
            setBlocked(null);
        }
    }, [blockedReason, websiteLoggedIn]);

    const handleGenerate = useCallback(async () => {
        if (!target || busy) {
            return;
        }
        setBusy(true);
        setError('');
        setBlocked(null);
        setResult(null);
        try {
            const ensured = await website.ensureBound();
            if (!ensured.ok) {
                setBlocked({
                    reason: ensured.reason,
                    message: ensured.message
                });
                return;
            }
            const data = await freeggPost<NeteaseGenerateResult>(
                GENERATE_PATH,
                buildNeteaseGenerateBody({ target, mode, quality, order })
            );
            setResult({
                link: freeggUrl(data.url),
                ttlDays: data.ttl_days,
                trackTotal: data.track_total,
                warning: data.warning ?? null
            });
        } catch (requestError) {
            setError(readApiError(requestError)?.message ?? '');
        } finally {
            setBusy(false);
        }
    }, [busy, mode, order, quality, target, website]);

    const handleCopy = useCallback(() => {
        if (!result) {
            return;
        }
        void copyTextToClipboard(result.link, {
            successMessage: t('view.freegg_parse.copied'),
            errorMessage: t('view.freegg_parse.copy_failed')
        });
    }, [result, t]);

    const videoMode = isVideoMode(mode);
    const kindLabel = target
        ? t(
              target.kind === 'playlist'
                  ? 'view.freegg_music.kind_playlist'
                  : 'view.freegg_music.kind_song'
          )
        : '';

    const blockedText = blocked
        ? blocked.reason === 'not_logged_in'
            ? t('view.netease_music.generate_blocked_not_logged_in')
            : blocked.reason === 'session_expired'
              ? t('view.netease_music.session_expired')
              : blocked.reason === 'netease_login_required'
                ? t('view.netease_music.generate_blocked_netease_login')
                : blocked.message || t('view.freegg_music.error_generic')
        : '';

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                className="sm:max-w-md"
                data-testid="netease-generate-dialog"
            >
                <DialogHeader>
                    <DialogTitle>{t('view.freegg_music.generate')}</DialogTitle>
                    <DialogDescription>
                        {target ? `${kindLabel} · ${target.name}` : ''}
                    </DialogDescription>
                </DialogHeader>

                {target ? (
                    <div className="flex min-w-0 flex-col gap-3">
                        <OptionRow label={t('view.freegg_music.output_mode')}>
                            <ToggleGroup
                                variant="outline"
                                size="sm"
                                value={[mode]}
                                onValueChange={(next) => {
                                    const value = optionValue(
                                        MUSIC_MODE_OPTIONS,
                                        next
                                    );
                                    if (value) {
                                        setMode(value);
                                    }
                                }}
                            >
                                {MUSIC_MODE_OPTIONS.map((option) => (
                                    <ToggleGroupItem
                                        key={option.value}
                                        value={option.value}
                                        data-testid={`netease-mode-${option.value}`}
                                    >
                                        {t(option.labelKey)}
                                    </ToggleGroupItem>
                                ))}
                            </ToggleGroup>
                        </OptionRow>

                        <OptionRow
                            label={t('view.freegg_music.quality_label')}
                            note={
                                videoMode
                                    ? t('view.freegg_music.quality_video_note')
                                    : null
                            }
                        >
                            <ToggleGroup
                                variant="outline"
                                size="sm"
                                value={[quality]}
                                onValueChange={(next) => {
                                    const value = optionValue(
                                        MUSIC_QUALITY_OPTIONS,
                                        next
                                    );
                                    if (value) {
                                        setQuality(value);
                                    }
                                }}
                            >
                                {MUSIC_QUALITY_OPTIONS.map((option) => (
                                    <ToggleGroupItem
                                        key={option.value}
                                        value={option.value}
                                        disabled={videoMode}
                                        data-testid={`netease-quality-${option.value}`}
                                    >
                                        {t(option.labelKey)}
                                    </ToggleGroupItem>
                                ))}
                            </ToggleGroup>
                        </OptionRow>

                        {target.kind === 'playlist' ? (
                            <OptionRow
                                label={t('view.freegg_music.order_label')}
                            >
                                <ToggleGroup
                                    variant="outline"
                                    size="sm"
                                    value={[order]}
                                    onValueChange={(next) => {
                                        const value = optionValue(
                                            MUSIC_ORDER_OPTIONS,
                                            next
                                        );
                                        if (value) {
                                            setOrder(value);
                                        }
                                    }}
                                >
                                    {MUSIC_ORDER_OPTIONS.map((option) => (
                                        <ToggleGroupItem
                                            key={option.value}
                                            value={option.value}
                                            data-testid={`netease-order-${option.value}`}
                                        >
                                            {t(option.labelKey)}
                                        </ToggleGroupItem>
                                    ))}
                                </ToggleGroup>
                            </OptionRow>
                        ) : null}

                        <Button
                            type="button"
                            className="self-start"
                            disabled={busy}
                            data-testid="netease-generate-confirm"
                            onClick={() => void handleGenerate()}
                        >
                            {busy ? <Spinner data-icon="inline-start" /> : null}
                            {t('view.freegg_music.generate')}
                        </Button>

                        {error ? (
                            <p
                                className="text-destructive flex items-start gap-1.5 text-xs break-words"
                                role="alert"
                                data-testid="netease-generate-error"
                            >
                                <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                                <span className="min-w-0">
                                    {error ||
                                        t('view.freegg_music.error_generic')}
                                </span>
                            </p>
                        ) : null}

                        {blocked ? (
                            <div
                                className="flex min-w-0 flex-col items-start gap-1.5"
                                data-testid="netease-generate-blocked"
                            >
                                <p className="text-destructive flex items-start gap-1.5 text-xs break-words">
                                    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                                    <span className="min-w-0">
                                        {blockedText}
                                    </span>
                                </p>
                                {blocked.reason === 'not_logged_in' ||
                                blocked.reason === 'sync_failed' ? (
                                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                                        {blocked.reason === 'not_logged_in' ? (
                                            <Button
                                                type="button"
                                                size="xs"
                                                variant="outline"
                                                data-testid="netease-blocked-website-login"
                                                onClick={onOpenWebsiteLogin}
                                            >
                                                {t(
                                                    'view.freegg_music.login_account_action'
                                                )}
                                            </Button>
                                        ) : null}
                                        <Button
                                            type="button"
                                            size="xs"
                                            variant="outline"
                                            data-testid="netease-blocked-open-parse"
                                            onClick={onOpenParsePage}
                                        >
                                            {t(
                                                'view.netease_music.open_parse_page'
                                            )}
                                        </Button>
                                    </div>
                                ) : null}
                            </div>
                        ) : null}

                        {result ? (
                            <div
                                className="flex min-w-0 flex-col gap-2"
                                data-testid="netease-generated"
                            >
                                <div className="flex min-w-0 items-center gap-2">
                                    <Input
                                        readOnly
                                        value={result.link}
                                        className="min-w-0 flex-1"
                                        data-testid="netease-play-link"
                                        onFocus={(event) =>
                                            event.currentTarget.select()
                                        }
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        data-testid="netease-copy"
                                        onClick={handleCopy}
                                    >
                                        {t('view.freegg_parse.copy')}
                                    </Button>
                                </div>
                                <p
                                    className="text-muted-foreground text-xs"
                                    data-testid="netease-link-note"
                                >
                                    {t('view.freegg_music.track_total', {
                                        count: result.trackTotal
                                    })}
                                    {' · '}
                                    {t('view.freegg_music.link_validity', {
                                        days: result.ttlDays
                                    })}
                                    {' · '}
                                    {t('view.freegg_music.link_share_warning')}
                                </p>
                                {result.warning ? (
                                    <p
                                        className="bg-muted/40 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs break-words"
                                        data-testid="netease-warning"
                                    >
                                        <TriangleAlertIcon className="text-destructive mt-0.5 size-3.5 shrink-0" />
                                        <span className="min-w-0">
                                            {result.warning}
                                        </span>
                                    </p>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </DialogContent>
        </Dialog>
    );
}
