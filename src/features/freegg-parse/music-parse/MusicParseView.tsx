// 歌单/单曲解析页的界面：登录卡片 / 绑定卡片 / 解析面板 / 结果与播放链接。

import { MusicIcon, TriangleAlertIcon } from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import {
    LoadingState,
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { copyTextToClipboard } from '@/services/clipboardService';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';

import { BindCard } from './BindCard';
import { LoginCard } from './LoginCard';
import {
    BINDABLE_PLATFORMS,
    formatTrackDuration,
    getPlatformState,
    getTrackTotal,
    hasBoundPlatform,
    isSourceAvailable,
    isVideoMode,
    MUSIC_KIND_OPTIONS,
    MUSIC_MODE_OPTIONS,
    MUSIC_ORDER_OPTIONS,
    MUSIC_QUALITY_OPTIONS,
    platformLabelKey,
    type MusicOption,
    type MusicParseResult,
    type MusicState
} from './MusicParseModel';
import {
    useMusicParse,
    type MusicErrorState,
    type MusicParseController
} from './useMusicParse';

type BindController = MusicParseController['bind'];
type ParseController = MusicParseController['parse'];
type GenerateController = MusicParseController['generate'];

/** 取回放组里选中的值；取消选中（空数组）时返回 null。 */
function optionValue<T extends string>(
    options: readonly MusicOption<T>[],
    next: string[]
): T | null {
    const value = next[0];
    return options.find((option) => option.value === value)?.value ?? null;
}

function usePlatformLabel() {
    const { t } = useTranslation();
    return useCallback(
        (id: string, fallback?: string) => {
            const key = platformLabelKey(id);
            return key ? t(key) : (fallback ?? id);
        },
        [t]
    );
}

function ErrorLine({
    error,
    testId
}: {
    error: MusicErrorState | null;
    testId: string;
}) {
    const { t } = useTranslation();
    if (!error) {
        return null;
    }
    return (
        <p
            className="text-destructive flex items-start gap-1.5 text-xs break-words"
            role="alert"
            data-testid={testId}
        >
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0">
                {error.message || t('view.freegg_music.error_generic')}
            </span>
        </p>
    );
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

function AccountChips({
    state,
    bind
}: {
    state: MusicState;
    bind: BindController;
}) {
    const { t } = useTranslation();
    const platformLabel = usePlatformLabel();

    return (
        <div
            className="flex min-w-0 flex-wrap items-center gap-2"
            data-testid="freegg-music-accounts"
        >
            {BINDABLE_PLATFORMS.map((id) => {
                const platform = getPlatformState(state, id);
                const account = platform?.account ?? null;
                const label = platformLabel(id);

                if (!platform?.bound) {
                    return (
                        <div
                            key={id}
                            className="flex items-center gap-2 rounded-lg border border-dashed px-2.5 py-1.5"
                            data-testid={`freegg-music-account-${id}`}
                        >
                            <span className="text-muted-foreground text-xs">
                                {label}
                            </span>
                            <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                data-testid={`freegg-music-bind-open-${id}`}
                                onClick={() => bind.open(id)}
                            >
                                {t('view.freegg_music.bind_action')}
                            </Button>
                        </div>
                    );
                }

                return (
                    <div
                        key={id}
                        className="flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5"
                        data-testid={`freegg-music-account-${id}`}
                    >
                        <Avatar size="sm">
                            {account?.avatar ? (
                                <AvatarImage src={account.avatar} alt="" />
                            ) : null}
                            <AvatarFallback>
                                {(account?.nickname ?? label)
                                    .trim()
                                    .slice(0, 2)
                                    .toUpperCase() || '?'}
                            </AvatarFallback>
                        </Avatar>
                        <div className="flex min-w-0 flex-col">
                            <div className="flex min-w-0 items-center gap-1">
                                <span className="truncate text-sm">
                                    {account?.nickname || label}
                                </span>
                                {(account?.vipType ?? 0) > 0 ? (
                                    <Badge
                                        variant="secondary"
                                        className="h-4 px-1 text-[10px]"
                                    >
                                        VIP
                                    </Badge>
                                ) : null}
                            </div>
                            <span className="text-muted-foreground text-[11px]">
                                {account?.invalid
                                    ? t('view.freegg_music.account_invalid')
                                    : label}
                            </span>
                        </div>
                        <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={bind.unbinding === id}
                            data-testid={`freegg-music-unbind-${id}`}
                            onClick={() => void bind.unbind(id)}
                        >
                            {bind.unbinding === id ? (
                                <Spinner data-icon="inline-start" />
                            ) : null}
                            {t('view.freegg_music.unbind')}
                        </Button>
                    </div>
                );
            })}
        </div>
    );
}

function ParseForm({ parse }: { parse: ParseController }) {
    const { t } = useTranslation();
    const { setLink } = parse;

    const handlePaste = useCallback(async () => {
        try {
            const text = await navigator.clipboard.readText();
            if (text) {
                setLink(text.trim());
            }
        } catch {
            // 读不到剪贴板（权限 / 非安全上下文）时不打扰用户，手动粘贴即可
        }
    }, [setLink]);

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void parse.submit();
    };

    return (
        <form
            className="flex min-w-0 items-center gap-2"
            onSubmit={handleSubmit}
        >
            <Input
                className="min-w-0 flex-1"
                value={parse.link}
                placeholder={t('view.freegg_music.link_placeholder')}
                disabled={parse.parsing}
                data-testid="freegg-music-link-input"
                onChange={(event) => setLink(event.target.value)}
            />
            <Button
                type="button"
                variant="outline"
                disabled={parse.parsing}
                data-testid="freegg-music-paste"
                onClick={() => void handlePaste()}
            >
                {t('view.freegg_parse.paste')}
            </Button>
            <Button
                type="submit"
                disabled={parse.parsing || !parse.link.trim()}
                data-testid="freegg-music-parse"
            >
                {parse.parsing ? <Spinner data-icon="inline-start" /> : null}
                {t('view.freegg_parse.parse')}
            </Button>
        </form>
    );
}

function MainPanel({
    state,
    bind,
    parse
}: {
    state: MusicState;
    bind: BindController;
    parse: ParseController;
}) {
    const { t } = useTranslation();
    const platformLabel = usePlatformLabel();
    const kinds = MUSIC_KIND_OPTIONS.filter(
        (option) => parse.activeSource?.kinds.includes(option.value) ?? false
    );
    const unavailable = parse.sources.filter(
        (source) => !isSourceAvailable(state, source)
    );

    return (
        <section
            className="flex flex-col gap-3 rounded-lg border p-4"
            data-testid="freegg-music-panel"
        >
            <AccountChips state={state} bind={bind} />

            <div className="flex flex-col gap-2">
                <OptionRow label={t('view.freegg_music.source_label')}>
                    <ToggleGroup
                        variant="outline"
                        size="sm"
                        value={[parse.sourceId]}
                        onValueChange={(next) => {
                            const value = next[0];
                            if (value) {
                                parse.setSourceId(value);
                            }
                        }}
                    >
                        {parse.sources.map((source) => (
                            <ToggleGroupItem
                                key={source.id}
                                value={source.id}
                                disabled={!isSourceAvailable(state, source)}
                                data-testid={`freegg-music-source-${source.id}`}
                            >
                                {platformLabel(source.id, source.label)}
                            </ToggleGroupItem>
                        ))}
                    </ToggleGroup>
                </OptionRow>
                {unavailable.length > 0 ? (
                    <p
                        className="text-muted-foreground pl-23 text-xs"
                        data-testid="freegg-music-source-hint"
                    >
                        {t('view.freegg_music.bind_required_hint', {
                            platforms: unavailable
                                .map((source) =>
                                    platformLabel(source.id, source.label)
                                )
                                .join(' / ')
                        })}
                    </p>
                ) : null}

                {kinds.length > 0 ? (
                    <OptionRow label={t('view.freegg_music.kind_label')}>
                        <ToggleGroup
                            variant="outline"
                            size="sm"
                            value={[parse.kind]}
                            onValueChange={(next) => {
                                const value = optionValue(
                                    MUSIC_KIND_OPTIONS,
                                    next
                                );
                                if (value) {
                                    parse.setKind(value);
                                }
                            }}
                        >
                            {kinds.map((option) => (
                                <ToggleGroupItem
                                    key={option.value}
                                    value={option.value}
                                    data-testid={`freegg-music-kind-${option.value}`}
                                >
                                    {t(option.labelKey)}
                                </ToggleGroupItem>
                            ))}
                        </ToggleGroup>
                    </OptionRow>
                ) : null}
            </div>

            <ParseForm parse={parse} />
            <ErrorLine error={parse.error} testId="freegg-music-parse-error" />
        </section>
    );
}

function TrackList({ result }: { result: MusicParseResult }) {
    const { t } = useTranslation();
    const tracks = result.preview ?? [];
    const total = getTrackTotal(result);

    return (
        <div
            className="max-h-72 overflow-y-auto rounded-md border"
            data-testid="freegg-music-track-list"
        >
            {tracks.length === 0 ? (
                <p className="text-muted-foreground p-4 text-center text-xs">
                    {t('view.freegg_music.tracks_empty')}
                </p>
            ) : (
                <ul className="divide-y">
                    {tracks.map((track, index) => (
                        <li
                            key={`${track.id}-${index}`}
                            className="flex min-w-0 items-center gap-2 px-2 py-1.5"
                        >
                            <span className="text-muted-foreground w-6 shrink-0 text-right text-xs tabular-nums">
                                {index + 1}
                            </span>
                            {track.cover ? (
                                <img
                                    src={track.cover}
                                    alt=""
                                    className="size-8 shrink-0 rounded object-cover"
                                    loading="lazy"
                                />
                            ) : (
                                <span className="bg-muted flex size-8 shrink-0 items-center justify-center rounded">
                                    <MusicIcon className="text-muted-foreground size-4" />
                                </span>
                            )}
                            <div className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate text-sm">
                                    {track.name}
                                </span>
                                <span className="text-muted-foreground truncate text-xs">
                                    {track.artist}
                                </span>
                            </div>
                            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                                {formatTrackDuration(track.duration)}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
            {total > tracks.length ? (
                <p className="text-muted-foreground border-t px-2 py-1.5 text-center text-xs">
                    {t('view.freegg_music.preview_only', {
                        count: tracks.length
                    })}
                </p>
            ) : null}
        </div>
    );
}

function ParseResultSection({
    result,
    generate
}: {
    result: MusicParseResult;
    generate: GenerateController;
}) {
    const { t } = useTranslation();
    const platformLabel = usePlatformLabel();
    const total = getTrackTotal(result);
    const videoMode = isVideoMode(generate.mode);
    const generated = generate.result;

    const handleCopy = useCallback(() => {
        if (!generated) {
            return;
        }
        void copyTextToClipboard(generated.link, {
            successMessage: t('view.freegg_parse.copied'),
            errorMessage: t('view.freegg_parse.copy_failed')
        });
    }, [generated, t]);

    return (
        <section
            className="flex flex-col gap-3 rounded-lg border p-4"
            data-testid="freegg-music-result"
        >
            <div className="flex min-w-0 items-center gap-3">
                {result.playlist.cover ? (
                    <img
                        src={result.playlist.cover}
                        alt=""
                        className="size-16 shrink-0 rounded-md object-cover"
                    />
                ) : (
                    <span className="bg-muted flex size-16 shrink-0 items-center justify-center rounded-md">
                        <MusicIcon className="text-muted-foreground size-6" />
                    </span>
                )}
                <div className="flex min-w-0 flex-col gap-0.5">
                    <h2
                        className="truncate text-sm font-medium"
                        data-testid="freegg-music-playlist-name"
                    >
                        {result.playlist.name}
                    </h2>
                    <p
                        className="text-muted-foreground text-xs"
                        data-testid="freegg-music-track-total"
                    >
                        {t('view.freegg_music.track_total', { count: total })}
                        {' · '}
                        {platformLabel(result.platform)}
                    </p>
                </div>
            </div>

            <TrackList result={result} />

            <div className="flex flex-col gap-2">
                <OptionRow label={t('view.freegg_music.output_mode')}>
                    <ToggleGroup
                        variant="outline"
                        size="sm"
                        value={[generate.mode]}
                        onValueChange={(next) => {
                            const value = optionValue(MUSIC_MODE_OPTIONS, next);
                            if (value) {
                                generate.setMode(value);
                            }
                        }}
                    >
                        {MUSIC_MODE_OPTIONS.map((option) => (
                            <ToggleGroupItem
                                key={option.value}
                                value={option.value}
                                data-testid={`freegg-music-mode-${option.value}`}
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
                        value={[generate.quality]}
                        onValueChange={(next) => {
                            const value = optionValue(
                                MUSIC_QUALITY_OPTIONS,
                                next
                            );
                            if (value) {
                                generate.setQuality(value);
                            }
                        }}
                    >
                        {MUSIC_QUALITY_OPTIONS.map((option) => (
                            <ToggleGroupItem
                                key={option.value}
                                value={option.value}
                                disabled={videoMode}
                                data-testid={`freegg-music-quality-${option.value}`}
                            >
                                {t(option.labelKey)}
                            </ToggleGroupItem>
                        ))}
                    </ToggleGroup>
                </OptionRow>

                <OptionRow label={t('view.freegg_music.order_label')}>
                    <ToggleGroup
                        variant="outline"
                        size="sm"
                        value={[generate.order]}
                        onValueChange={(next) => {
                            const value = optionValue(
                                MUSIC_ORDER_OPTIONS,
                                next
                            );
                            if (value) {
                                generate.setOrder(value);
                            }
                        }}
                    >
                        {MUSIC_ORDER_OPTIONS.map((option) => (
                            <ToggleGroupItem
                                key={option.value}
                                value={option.value}
                                data-testid={`freegg-music-order-${option.value}`}
                            >
                                {t(option.labelKey)}
                            </ToggleGroupItem>
                        ))}
                    </ToggleGroup>
                </OptionRow>
            </div>

            <Button
                type="button"
                className="self-start"
                disabled={generate.busy}
                data-testid="freegg-music-generate"
                onClick={() => void generate.submit()}
            >
                {generate.busy ? <Spinner data-icon="inline-start" /> : null}
                {t('view.freegg_music.generate')}
            </Button>
            <ErrorLine
                error={generate.error}
                testId="freegg-music-generate-error"
            />

            {generated ? (
                <div
                    className="flex flex-col gap-2"
                    data-testid="freegg-music-generated"
                >
                    <div className="flex min-w-0 items-center gap-2">
                        <Input
                            readOnly
                            value={generated.link}
                            className="min-w-0 flex-1"
                            data-testid="freegg-music-play-link"
                            onFocus={(event) => event.currentTarget.select()}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            data-testid="freegg-music-copy"
                            onClick={handleCopy}
                        >
                            {t('view.freegg_parse.copy')}
                        </Button>
                    </div>
                    <p
                        className="text-muted-foreground text-xs"
                        data-testid="freegg-music-link-note"
                    >
                        {t('view.freegg_music.link_validity', {
                            days: generated.ttlDays
                        })}
                        {' · '}
                        {t('view.freegg_music.link_share_warning')}
                    </p>
                    {generated.warning ? (
                        <p
                            className="bg-muted/40 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs break-words"
                            data-testid="freegg-music-warning"
                        >
                            <TriangleAlertIcon className="text-destructive mt-0.5 size-3.5 shrink-0" />
                            <span className="min-w-0">{generated.warning}</span>
                        </p>
                    ) : null}
                </div>
            ) : null}
        </section>
    );
}

function ReadyBody({ controller }: { controller: MusicParseController }) {
    const { t } = useTranslation();
    const { bind, generate, parse, state } = controller;

    return (
        <>
            <div
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                data-testid="freegg-music-session"
            >
                <span className="min-w-0 truncate text-sm">
                    {t('view.freegg_parse.logged_in_as', {
                        name: controller.sessionName
                    })}
                </span>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="freegg-music-logout"
                    onClick={() => void controller.logout()}
                >
                    {t('view.freegg_parse.logout')}
                </Button>
            </div>

            {controller.stateError ? (
                <div className="flex flex-col items-start gap-2">
                    <ErrorLine
                        error={controller.stateError}
                        testId="freegg-music-state-error"
                    />
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={controller.stateLoading}
                        data-testid="freegg-music-state-retry"
                        onClick={() => void controller.reloadState()}
                    >
                        {controller.stateLoading ? (
                            <Spinner data-icon="inline-start" />
                        ) : null}
                        {t('view.freegg_music.retry')}
                    </Button>
                </div>
            ) : null}

            {state && !state.enabled ? (
                <section
                    className="rounded-lg border border-dashed p-6 text-center"
                    data-testid="freegg-music-disabled"
                >
                    <p className="text-sm">
                        {state.message ??
                            t('view.freegg_music.feature_disabled')}
                    </p>
                </section>
            ) : null}

            {state?.enabled && bind.requested ? (
                <BindCard
                    bind={bind}
                    closable={hasBoundPlatform(state)}
                    onClose={bind.close}
                />
            ) : null}

            {state?.enabled ? (
                <>
                    <MainPanel state={state} bind={bind} parse={parse} />
                    {parse.result ? (
                        <ParseResultSection
                            result={parse.result}
                            generate={generate}
                        />
                    ) : null}
                </>
            ) : null}
        </>
    );
}

export function MusicParseView() {
    const { t } = useTranslation();
    const controller = useMusicParse();

    return (
        <PageScaffold className="gap-4 overflow-y-auto">
            <div className="min-w-0">
                <PageHeader>
                    <PageTitle>{t('view.freegg_parse.music_title')}</PageTitle>
                    <PageDescription>
                        {t('view.freegg_parse.music_description')}
                    </PageDescription>
                </PageHeader>
            </div>

            {controller.phase === 'booting' ? (
                <LoadingState variant="panel" />
            ) : null}
            {controller.phase === 'failed' ? (
                <div className="flex flex-col items-start gap-2">
                    <ErrorLine
                        error={controller.bootError}
                        testId="freegg-music-boot-error"
                    />
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="freegg-music-boot-retry"
                        onClick={controller.retryBoot}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                </div>
            ) : null}
            {controller.phase === 'login' ? (
                <LoginCard login={controller.login} />
            ) : null}
            {controller.phase === 'ready' ? (
                <ReadyBody controller={controller} />
            ) : null}
        </PageScaffold>
    );
}
