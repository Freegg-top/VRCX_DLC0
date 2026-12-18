// 生成播放链接对话框：单曲 / 整张歌单共用；从「当前播放」面板打开时还可以选整张队列。
// 生成前先确认网站账号已登录且绑定的就是本机这个网易云账号，缺一步就地自动同步。

import { TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
    buildNeteaseListAddBody,
    buildNeteaseListCreateBody,
    buildNeteaseListDeleteBody,
    buildNeteaseQueueGenerateBody,
    isCustomListLimitError,
    NETEASE_LIST_MAX_TRACKS,
    neteaseQueueListName,
    toNeteaseListTracks,
    type NeteaseGenerateResult,
    type NeteaseGenerateTarget,
    type NeteaseListAddResult,
    type NeteaseListCreateResult,
    type NeteaseListDeleteResult,
    type NeteaseListTrack,
    type NeteaseSingleTarget
} from './neteaseMusicModel';
import type {
    NeteaseEnsureReason,
    NeteaseMusicController
} from './useNeteaseMusic';

const GENERATE_PATH = '/api/music/generate';
const LISTS_PATH = '/api/music/lists';

/** 从「当前播放」面板打开时的生成范围。 */
type GenerateScope = 'queue' | 'current';

/** 这个对话框不提供「仅封面」：在选项表里过滤掉，常量本身不动（别的页面还在用）。 */
const DIALOG_MODE_OPTIONS = MUSIC_MODE_OPTIONS.filter(
    (option) => option.value !== 'videolite'
);

/** 「仅音频」默认用列表里最高的一档音质（音质选项从低到高排列，最后一档最高）。 */
const HIGHEST_MUSIC_QUALITY: MusicQuality =
    MUSIC_QUALITY_OPTIONS[MUSIC_QUALITY_OPTIONS.length - 1]?.value ??
    DEFAULT_MUSIC_QUALITY;

/** 「歌词视频」在这个对话框里单独起名；`view.freegg_music.mode_lyric` 别的页面还在用。 */
function modeLabelKey(option: MusicOption<MusicOutputMode>): string {
    return option.value === 'lyric'
        ? 'view.netease_client.generate_mode_lyric_video'
        : option.labelKey;
}

type WebsiteController = NeteaseMusicController['website'];

type GeneratedLink = {
    link: string;
    ttlDays: number;
    trackTotal: number;
    /** 整张队列生成时：本地送进去的首数（去重后），用来判断有没有歌被剔除。 */
    requestedTotal: number | null;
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

/** 整张队列生成的结果：成功 / 在途被作废 / 失败。 */
type QueueLinkResult =
    | { kind: 'link'; data: NeteaseGenerateResult }
    | { kind: 'stale'; cleanupFailed: boolean }
    | { kind: 'error'; error: unknown; cleanupFailed: boolean };

/** 把刚建的歌单删掉；删不掉时返回 false，界面要提示用户去网站清理。 */
async function deleteListQuietly(listId: number): Promise<boolean> {
    try {
        await freeggPost<NeteaseListDeleteResult>(
            LISTS_PATH,
            buildNeteaseListDeleteBody(listId)
        );
        return true;
    } catch {
        return false;
    }
}

/**
 * 整张队列：新建自选歌单 → 灌歌 → 按歌单生成。
 *
 * 链接是「活」的：生成之后歌单必须留着，删了链接就失效，所以每次都新建一张，
 * 不复用旧歌单。失败或中途被作废（`isStale`）都要把刚建的歌单删掉，别让空歌单
 * 占掉账号下 20 张的名额；删歌单不受代次影响。
 */
async function generateQueueLink(
    tracks: readonly NeteaseListTrack[],
    mode: MusicOutputMode,
    quality: MusicQuality,
    order: MusicOrder,
    isStale: () => boolean
): Promise<QueueLinkResult> {
    let listId = 0;
    try {
        const created = await freeggPost<NeteaseListCreateResult>(
            LISTS_PATH,
            buildNeteaseListCreateBody(neteaseQueueListName()),
            true,
            // 建歌单不幂等：网关超时后源站可能已经建好了，自动重试会再建一张
            // 拿不到 id 的歌单，白占 20 个名额。52x 一律当失败，交给用户决定。
            { retry: false }
        );
        listId = Number(created?.list?.id);
        if (!Number.isInteger(listId) || listId <= 0) {
            // 网站没给歌单 id：后面两步无从谈起，也没有可删的东西
            return {
                kind: 'error',
                error: new Error('missing custom list id'),
                cleanupFailed: false
            };
        }
        // 中途被作废：不再往下走，但刚建的歌单照样要删
        if (isStale()) {
            return {
                kind: 'stale',
                cleanupFailed: !(await deleteListQuietly(listId))
            };
        }
        await freeggPost<NeteaseListAddResult>(
            LISTS_PATH,
            buildNeteaseListAddBody(listId, tracks)
        );
        if (isStale()) {
            return {
                kind: 'stale',
                cleanupFailed: !(await deleteListQuietly(listId))
            };
        }
        const data = await freeggPost<NeteaseGenerateResult>(
            GENERATE_PATH,
            buildNeteaseQueueGenerateBody({ listId, mode, quality, order })
        );
        // 成功：歌单必须留着，链接才有效
        return { kind: 'link', data };
    } catch (requestError) {
        return {
            kind: 'error',
            error: requestError,
            cleanupFailed: listId > 0 && !(await deleteListQuietly(listId))
        };
    }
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
    onOpenWebsiteLogin
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    target: NeteaseGenerateTarget | null;
    website: WebsiteController;
    onOpenWebsiteLogin: () => void;
}) {
    const { t } = useTranslation();
    const [mode, setMode] = useState<MusicOutputMode>('lyric');
    const [quality, setQuality] = useState<MusicQuality>(DEFAULT_MUSIC_QUALITY);
    /** 用户手动选过音质之后，切模式时不再替他改。 */
    const [qualityTouched, setQualityTouched] = useState(false);
    const [order, setOrder] = useState<MusicOrder>('list');
    /** 只有从「当前播放」面板打开时才有意义；默认整张列表。 */
    const [scope, setScope] = useState<GenerateScope>('queue');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [blocked, setBlocked] = useState<BlockedState | null>(null);
    const [result, setResult] = useState<GeneratedLink | null>(null);

    const queueTarget = target?.kind === 'queue' ? target : null;
    /** 队列快照 → 网站歌单曲目（按歌曲 id 去重）；只在这一份快照上算一次。 */
    const queueTracks = useMemo(
        () => (queueTarget ? toNeteaseListTracks(queueTarget.tracks) : []),
        [queueTarget]
    );
    const wholeQueue = queueTarget !== null && scope === 'queue';

    // 请求代次：换了范围 / 目标 / 关掉对话框就作废在途请求，
    // 它们的回调不再回写任何状态（已经建出来的歌单由流程自己删掉）。
    const requestToken = useRef(0);
    const invalidateRequests = useCallback(() => {
        requestToken.current += 1;
        setBusy(false);
    }, []);

    // 换了目标（每次打开对话框都是新对象）就清掉上一次的结果，免得把旧链接当成新的
    const lastTarget = useRef(target);
    useEffect(() => {
        if (lastTarget.current === target) {
            return;
        }
        lastTarget.current = target;
        invalidateRequests();
        setResult(null);
        setError('');
        setBlocked(null);
        setScope('queue');
    }, [invalidateRequests, target]);

    // 对话框关掉了：在途请求的结果不该再冒出来
    useEffect(() => {
        if (!open) {
            invalidateRequests();
        }
    }, [invalidateRequests, open]);

    // 网站账号在别处登录好了：之前「没登录网站」的拦截自动解除
    const websiteLoggedIn = website.state.loggedIn;
    const blockedReason = blocked?.reason ?? null;
    useEffect(() => {
        if (websiteLoggedIn && blockedReason === 'not_logged_in') {
            setBlocked(null);
        }
    }, [blockedReason, websiteLoggedIn]);

    /** 失败文案：网站给了提示就用它；回滚的歌单没删掉时再补一句让用户去网站清理。 */
    const failureText = useCallback(
        (requestError: unknown, cleanupFailed: boolean) => {
            const reason = isCustomListLimitError(requestError)
                ? t('view.netease_client.generate_list_limit')
                : (readApiError(requestError)?.message ?? '');
            const base =
                reason !== '' ? reason : t('view.freegg_music.error_generic');
            return cleanupFailed
                ? `${base} ${t('view.netease_client.generate_cleanup_failed')}`
                : base;
        },
        [t]
    );

    const handleGenerate = useCallback(async () => {
        if (!target || busy) {
            return;
        }
        // 单曲范围：从队列快照里取当时正在播放的那一首
        const singleTarget: NeteaseSingleTarget | null =
            target.kind === 'queue'
                ? target.current
                    ? {
                          kind: 'song',
                          id: target.current.id,
                          name: target.current.name
                      }
                    : null
                : target;
        if (!wholeQueue && !singleTarget) {
            return;
        }
        if (wholeQueue && queueTracks.length === 0) {
            // 没有能送进歌单的歌：别先建一张空歌单再被网站拒绝
            setBlocked(null);
            setResult(null);
            setError(t('view.netease_client.generate_queue_empty'));
            return;
        }
        if (wholeQueue && queueTracks.length > NETEASE_LIST_MAX_TRACKS) {
            // 网站一张歌单最多 300 首：超了直接拦下，一个请求都不发
            setBlocked(null);
            setResult(null);
            setError(t('view.netease_client.generate_queue_too_many'));
            return;
        }
        const token = requestToken.current + 1;
        requestToken.current = token;
        const isStale = () => requestToken.current !== token;
        setBusy(true);
        setError('');
        setBlocked(null);
        setResult(null);
        try {
            const ensured = await website.ensureBound();
            if (isStale()) {
                return;
            }
            if (!ensured.ok) {
                setBlocked({
                    reason: ensured.reason,
                    message: ensured.message
                });
                return;
            }
            let data: NeteaseGenerateResult | null = null;
            let failure: unknown = null;
            let cleanupFailed = false;
            if (wholeQueue) {
                const outcome = await generateQueueLink(
                    queueTracks,
                    mode,
                    quality,
                    order,
                    isStale
                );
                if (outcome.kind === 'link') {
                    data = outcome.data;
                } else {
                    cleanupFailed = outcome.cleanupFailed;
                    if (outcome.kind === 'error') {
                        failure = outcome.error;
                    }
                }
            } else if (singleTarget) {
                data = await freeggPost<NeteaseGenerateResult>(
                    GENERATE_PATH,
                    buildNeteaseGenerateBody({
                        target: singleTarget,
                        mode,
                        quality,
                        order
                    })
                );
            }
            if (isStale()) {
                return;
            }
            if (!data) {
                setError(failureText(failure, cleanupFailed));
                return;
            }
            setResult({
                link: freeggUrl(data.url),
                ttlDays: data.ttl_days,
                trackTotal: data.track_total,
                requestedTotal: wholeQueue ? queueTracks.length : null,
                warning: data.warning ?? null
            });
        } catch (requestError) {
            if (isStale()) {
                return;
            }
            setError(failureText(requestError, false));
        } finally {
            if (!isStale()) {
                setBusy(false);
            }
        }
    }, [
        busy,
        failureText,
        mode,
        order,
        quality,
        queueTracks,
        t,
        target,
        website,
        wholeQueue
    ]);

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
    // 队列目标没有「名字」：副标题给出的是去重后实际会送进歌单的首数
    const description = target
        ? target.kind === 'queue'
            ? `${t('view.netease_client.generate_kind_queue')} · ${t(
                  'view.netease_client.queue_count',
                  { count: queueTracks.length }
              )}`
            : `${t(
                  target.kind === 'playlist'
                      ? 'view.freegg_music.kind_playlist'
                      : 'view.freegg_music.kind_song'
              )} · ${target.name}`
        : '';
    const showOrder = target?.kind === 'playlist' || wholeQueue;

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
        <Dialog
            open={open}
            onOpenChange={(next) => {
                // 一点关闭就作废在途请求，不等外层把 open 置回去
                if (!next) {
                    invalidateRequests();
                }
                onOpenChange(next);
            }}
        >
            <DialogContent
                className="sm:max-w-md"
                data-testid="netease-generate-dialog"
            >
                <DialogHeader>
                    <DialogTitle>{t('view.freegg_music.generate')}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>

                {target ? (
                    <div className="flex min-w-0 flex-col gap-3">
                        {queueTarget ? (
                            <OptionRow
                                label={t(
                                    'view.netease_client.generate_scope_label'
                                )}
                            >
                                <ToggleGroup
                                    variant="outline"
                                    size="sm"
                                    value={[scope]}
                                    onValueChange={(next) => {
                                        const value = next[0];
                                        if (
                                            (value === 'queue' ||
                                                value === 'current') &&
                                            value !== scope
                                        ) {
                                            // 换了范围：作废在途请求，上一次的结果和报错都不再适用
                                            invalidateRequests();
                                            setScope(value);
                                            setResult(null);
                                            setError('');
                                        }
                                    }}
                                >
                                    <ToggleGroupItem
                                        value="queue"
                                        data-testid="netease-scope-queue"
                                    >
                                        {t(
                                            'view.netease_client.generate_scope_queue',
                                            { count: queueTracks.length }
                                        )}
                                    </ToggleGroupItem>
                                    <ToggleGroupItem
                                        value="current"
                                        disabled={!queueTarget.current}
                                        data-testid="netease-scope-current"
                                    >
                                        {t(
                                            'view.netease_client.generate_scope_current'
                                        )}
                                    </ToggleGroupItem>
                                </ToggleGroup>
                            </OptionRow>
                        ) : null}

                        <OptionRow label={t('view.freegg_music.output_mode')}>
                            <ToggleGroup
                                variant="outline"
                                size="sm"
                                value={[mode]}
                                onValueChange={(next) => {
                                    const value = optionValue(
                                        DIALOG_MODE_OPTIONS,
                                        next
                                    );
                                    if (value) {
                                        setMode(value);
                                        // 切到「仅音频」：音质还是默认值的话，直接给最高的一档
                                        if (
                                            value === 'lite' &&
                                            !qualityTouched
                                        ) {
                                            setQuality(HIGHEST_MUSIC_QUALITY);
                                        }
                                    }
                                }}
                            >
                                {DIALOG_MODE_OPTIONS.map((option) => (
                                    <ToggleGroupItem
                                        key={option.value}
                                        value={option.value}
                                        data-testid={`netease-mode-${option.value}`}
                                    >
                                        {t(modeLabelKey(option))}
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
                                        setQualityTouched(true);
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

                        {showOrder ? (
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
                                    {result.requestedTotal !== null
                                        ? t(
                                              'view.netease_client.generate_queue_track_total',
                                              { count: result.trackTotal }
                                          )
                                        : t('view.freegg_music.track_total', {
                                              count: result.trackTotal
                                          })}
                                    {' · '}
                                    {t('view.freegg_music.link_validity', {
                                        days: result.ttlDays
                                    })}
                                    {' · '}
                                    {t('view.freegg_music.link_share_warning')}
                                </p>
                                {result.requestedTotal !== null &&
                                result.trackTotal < result.requestedTotal ? (
                                    <p
                                        className="text-muted-foreground text-xs"
                                        data-testid="netease-queue-partial"
                                    >
                                        {t(
                                            'view.netease_client.generate_queue_partial'
                                        )}
                                    </p>
                                ) : null}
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
