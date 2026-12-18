// 「解析链接」弹窗：粘贴链接 → 解析 → 复制播放链接 / 在软件里打开。
//
// 弹窗本身没有状态：开关与预填值在 `linkParseStore`，解析逻辑在 `useLinkParse`；
// 宿主 `LinkParseDialogHost` 挂在 `GlobalHosts` 上，全局只挂一次。

import {
    ClipboardPasteIcon,
    ExternalLinkIcon,
    FilmIcon,
    Link2Icon,
    ListMusicIcon,
    MusicIcon,
    RadioIcon,
    SearchIcon,
    TriangleAlertIcon
} from 'lucide-react';
import { useCallback, useEffect, useRef, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { freeggUrl } from '@/features/freegg-parse/freeggApiRepository';
import { normalizeImageUrl } from '@/features/mini-bili/miniBiliModel';
import { requestMiniBiliOpen } from '@/features/mini-bili/pendingOpenRequest';
import { coverUrl } from '@/features/netease-music/client/neteaseClient';
import { useNeteasePlayer } from '@/features/netease-music/player';
import { useNeteaseNavStore } from '@/features/netease-music/shell/neteaseNav';
import { copyTextToClipboard } from '@/services/clipboardService';
import { openExternalLink } from '@/services/entityMediaService';
import { Badge } from '@/ui/shadcn/badge';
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

import { formatDuration, type LinkParseResult } from './linkParseModel';
import { useLinkParse } from './useLinkParse';

type Translate = ReturnType<typeof useTranslation>['t'];

const EMPTY_VALUE = '—';

const KIND_LABEL_KEYS: Record<LinkParseResult['kind'], string> = {
    'bili-video': 'view.link_parse.kind_bili_video',
    'bili-live': 'view.link_parse.kind_bili_live',
    'douyin-live': 'view.link_parse.kind_douyin_live',
    'netease-song': 'view.link_parse.kind_netease_song',
    'netease-playlist': 'view.link_parse.kind_netease_playlist'
};

const UNSUPPORTED_KEYS = {
    'douyin-video': 'view.link_parse.unsupported_douyin_video',
    'live-platform': 'view.link_parse.unsupported_live',
    unknown: 'view.link_parse.unsupported_unknown'
} as const;

/** 结果卡片要画的东西：不同类型的字段不一样，这里先归一成一份。 */
type ResultView = {
    cover: string | null;
    title: string;
    ownerLabel: string;
    owner: string;
    duration: string | null;
    part: string | null;
    trackCount: number | null;
    /** 直播间才有：0 未开播，1 直播中，2 轮播。 */
    liveStatus: number | null;
    streamError: string | null;
    limitKey: string | null;
    experimental: boolean;
};

function describeResult(result: LinkParseResult, t: Translate): ResultView {
    const view: ResultView = {
        cover: null,
        title: '',
        ownerLabel: '',
        owner: '',
        duration: null,
        part: null,
        trackCount: null,
        liveStatus: null,
        streamError: null,
        limitKey: null,
        experimental: false
    };
    switch (result.kind) {
        case 'bili-video': {
            view.cover = normalizeImageUrl(result.cover);
            view.title = result.title;
            view.ownerLabel = t('view.link_parse.meta_owner');
            view.owner = result.owner;
            view.duration = formatDuration(result.duration);
            view.limitKey = 'view.link_parse.limit_bili';
            const current = result.pages.find(
                (page) => page.cid === result.cid
            );
            if (result.pages.length > 1 && current?.part) {
                view.part = t('view.link_parse.part_label', {
                    page: current.page,
                    part: current.part
                });
            }
            break;
        }
        case 'bili-live': {
            view.title = result.title;
            view.ownerLabel = t('view.link_parse.meta_streamer');
            view.owner = result.owner;
            view.liveStatus = result.liveStatus;
            view.streamError = result.streamError;
            view.limitKey = 'view.link_parse.limit_bili';
            break;
        }
        case 'douyin-live': {
            view.cover = normalizeImageUrl(result.cover);
            view.title = result.title;
            view.ownerLabel = t('view.link_parse.meta_streamer');
            view.owner = result.owner;
            view.liveStatus = result.live ? 1 : 0;
            view.experimental = true;
            break;
        }
        case 'netease-song': {
            view.cover = coverUrl(result.track.cover, 160) || null;
            view.title = result.track.name;
            view.ownerLabel = t('view.link_parse.meta_artist');
            view.owner = result.track.artists
                .map((artist) => artist.name)
                .filter((name) => name !== '')
                .join(' / ');
            view.duration = formatDuration(result.track.durationMs / 1000);
            view.limitKey = 'view.link_parse.limit_netease';
            break;
        }
        case 'netease-playlist': {
            view.cover = coverUrl(result.cover ?? '', 160) || null;
            view.title = result.name;
            view.ownerLabel = t('view.link_parse.meta_creator');
            view.owner = result.creator;
            view.trackCount = result.trackCount;
            view.limitKey = 'view.link_parse.limit_netease';
            break;
        }
    }
    return view;
}

function ResultIcon({ kind }: { kind: LinkParseResult['kind'] }) {
    if (kind === 'bili-live' || kind === 'douyin-live') {
        return <RadioIcon className="text-muted-foreground size-5" />;
    }
    if (kind === 'netease-song') {
        return <MusicIcon className="text-muted-foreground size-5" />;
    }
    if (kind === 'netease-playlist') {
        return <ListMusicIcon className="text-muted-foreground size-5" />;
    }
    return <FilmIcon className="text-muted-foreground size-5" />;
}

function ResultCard({
    result,
    onClose
}: {
    result: LinkParseResult;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const view = describeResult(result, t);

    const copy = useCallback(
        (url: string, successMessage: string) => {
            void copyTextToClipboard(url, {
                successMessage,
                errorMessage: t('view.freegg_parse.copy_failed')
            });
        },
        [t]
    );

    const openMiniBili = useCallback(() => {
        if (result.kind === 'bili-video') {
            requestMiniBiliOpen({
                kind: 'video',
                bvid: result.bvid,
                cid: result.cid
            });
        } else if (result.kind === 'bili-live') {
            const roomId = Number(result.roomId);
            if (!Number.isFinite(roomId) || roomId <= 0) {
                return;
            }
            requestMiniBiliOpen({
                kind: 'live',
                roomId,
                title: result.title,
                uname: result.owner,
                liveStatus: result.liveStatus
            });
        } else {
            return;
        }
        navigate('/mini-bili');
        onClose();
    }, [navigate, onClose, result]);

    const openNetease = useCallback(() => {
        if (result.kind === 'netease-playlist') {
            navigate('/netease-music');
            useNeteaseNavStore
                .getState()
                .navigate({ kind: 'playlist', id: result.id });
        } else if (result.kind === 'netease-song') {
            navigate('/netease-music');
            useNeteasePlayer.getState().playTracks([result.track], 0);
        } else {
            return;
        }
        onClose();
    }, [navigate, onClose, result]);

    return (
        <div
            className="flex min-w-0 flex-col gap-3"
            data-testid="link-parse-result"
        >
            <div className="flex min-w-0 gap-3">
                {view.cover ? (
                    <img
                        className="bg-muted h-16 w-28 shrink-0 rounded-md border object-cover"
                        src={view.cover}
                        // 封面只是装饰，标题就在旁边；给了 alt 反而在图片加载失败时把长标题撑出框。
                        alt=""
                        loading="lazy"
                        // B 站图床按 Referer 防盗链，不带 Referer 才加载得出来。
                        referrerPolicy="no-referrer"
                    />
                ) : (
                    <div className="bg-muted flex h-16 w-28 shrink-0 items-center justify-center rounded-md border">
                        <ResultIcon kind={result.kind} />
                    </div>
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                            variant="secondary"
                            data-testid="link-parse-kind"
                        >
                            {t(KIND_LABEL_KEYS[result.kind])}
                        </Badge>
                        {view.experimental ? (
                            <Badge
                                variant="outline"
                                data-testid="link-parse-experimental"
                            >
                                {t('view.link_parse.douyin_experimental')}
                            </Badge>
                        ) : null}
                        {view.liveStatus === 1 ? (
                            <Badge data-testid="link-parse-live-status">
                                {t('view.link_parse.status_live')}
                            </Badge>
                        ) : null}
                        {view.liveStatus === 0 ? (
                            <Badge
                                variant="outline"
                                data-testid="link-parse-live-status"
                            >
                                {t('view.link_parse.status_offline')}
                            </Badge>
                        ) : null}
                        {view.liveStatus === 2 ? (
                            <Badge
                                variant="outline"
                                data-testid="link-parse-live-status"
                            >
                                {t('view.link_parse.status_carousel')}
                            </Badge>
                        ) : null}
                    </div>
                    <p
                        className="line-clamp-2 text-sm font-medium break-words"
                        data-testid="link-parse-title"
                    >
                        {view.title || EMPTY_VALUE}
                    </p>
                    <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <span>
                            {view.ownerLabel}：{view.owner || EMPTY_VALUE}
                        </span>
                        {view.duration ? (
                            <span>
                                {t('view.link_parse.meta_duration')}{' '}
                                {view.duration}
                            </span>
                        ) : null}
                        {view.trackCount === null ? null : (
                            <span>
                                {t('view.link_parse.meta_tracks', {
                                    count: view.trackCount
                                })}
                            </span>
                        )}
                        {view.part ? <span>{view.part}</span> : null}
                    </div>
                </div>
            </div>

            {view.streamError ? (
                <p
                    className="text-muted-foreground flex items-start gap-1.5 text-xs break-words"
                    data-testid="link-parse-stream-error"
                >
                    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0">
                        {t('view.link_parse.live_stream_warning')}：
                        {view.streamError}
                    </span>
                </p>
            ) : null}

            <div className="flex min-w-0 flex-wrap items-center gap-2">
                {result.kind === 'bili-video' ? (
                    <>
                        <Button
                            type="button"
                            size="sm"
                            data-testid="link-parse-copy-play"
                            onClick={() => {
                                copy(
                                    result.playUrl,
                                    t('view.link_parse.copy_play_link_done')
                                );
                            }}
                        >
                            <Link2Icon data-icon="inline-start" />
                            {t('view.link_parse.copy_play_link')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="link-parse-open-mini-bili"
                            onClick={openMiniBili}
                        >
                            {t('view.link_parse.open_in_mini_bili')}
                        </Button>
                    </>
                ) : null}

                {result.kind === 'bili-live' ? (
                    <>
                        <Button
                            type="button"
                            size="sm"
                            data-testid="link-parse-copy-stable"
                            onClick={() => {
                                copy(
                                    freeggUrl(result.stablePath),
                                    t('view.freegg_parse.copied')
                                );
                            }}
                        >
                            <Link2Icon data-icon="inline-start" />
                            {t('view.link_parse.copy_stable_link')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="link-parse-open-live-room"
                            onClick={openMiniBili}
                        >
                            {t('view.link_parse.open_live_room')}
                        </Button>
                    </>
                ) : null}

                {result.kind === 'douyin-live' ? (
                    <Button
                        type="button"
                        size="sm"
                        data-testid="link-parse-copy-stable"
                        onClick={() => {
                            copy(
                                freeggUrl(result.stablePath),
                                t('view.freegg_parse.copied')
                            );
                        }}
                    >
                        <Link2Icon data-icon="inline-start" />
                        {t('view.link_parse.copy_stable_link')}
                    </Button>
                ) : null}

                {result.kind === 'netease-song' ||
                result.kind === 'netease-playlist' ? (
                    <Button
                        type="button"
                        size="sm"
                        data-testid="link-parse-open-netease"
                        onClick={openNetease}
                    >
                        {t('view.link_parse.open_in_netease')}
                    </Button>
                ) : null}
            </div>

            {result.kind === 'bili-video' ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="link-parse-direct-link-note"
                >
                    {t('view.link_parse.direct_link_note')}
                </p>
            ) : null}

            {view.limitKey ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="link-parse-limit"
                >
                    {t(view.limitKey)}
                </p>
            ) : null}
        </div>
    );
}

export function LinkParseDialog({
    open,
    prefill,
    onOpenChange
}: {
    open: boolean;
    prefill: string | null;
    onOpenChange: (open: boolean) => void;
}) {
    const { t } = useTranslation();
    const { input, setInput, loading, outcome, parse, submit, paste, reset } =
        useLinkParse();
    const openedRef = useRef(false);

    // 关闭：在途的解析作废，迟到的成功 / 失败不再写进状态（重新打开不会闪现旧结果）。
    const handleOpenChange = useCallback(
        (next: boolean) => {
            if (!next) {
                reset();
            }
            onOpenChange(next);
        },
        [onOpenChange, reset]
    );

    // 每次打开都从头开始：带预填值就直接解析一次，没有就清空上一次的输入与结果。
    // 打开期间只处理一次，免得语言切换让 `t` 换了身份又触发一次解析。
    useEffect(() => {
        if (!open) {
            openedRef.current = false;
            return;
        }
        if (openedRef.current) {
            return;
        }
        openedRef.current = true;
        const text = prefill?.trim() ?? '';
        setInput(text);
        if (text) {
            parse(text);
        }
    }, [open, parse, prefill, setInput]);

    // 父级直接把 `open` 关掉（没走对话框自己的关闭回调）时同样作废在途解析。
    useEffect(() => {
        if (!open) {
            reset();
        }
    }, [open, reset]);

    const close = useCallback(() => {
        handleOpenChange(false);
    }, [handleOpenChange]);

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        submit();
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent
                className="sm:max-w-lg"
                data-testid="link-parse-dialog"
            >
                <DialogHeader>
                    <DialogTitle>{t('view.link_parse.title')}</DialogTitle>
                    <DialogDescription>
                        {t('view.link_parse.description')}
                    </DialogDescription>
                </DialogHeader>

                <form
                    className="flex min-w-0 flex-col gap-3"
                    onSubmit={handleSubmit}
                >
                    <div className="flex min-w-0 items-center gap-2">
                        <Input
                            className="min-w-0 flex-1"
                            value={input}
                            placeholder={t('view.link_parse.input_placeholder')}
                            aria-label={t('view.link_parse.input_placeholder')}
                            data-testid="link-parse-input"
                            onChange={(event) => {
                                setInput(event.target.value);
                            }}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            data-testid="link-parse-paste"
                            onClick={() => {
                                void paste();
                            }}
                        >
                            <ClipboardPasteIcon data-icon="inline-start" />
                            {t('view.link_parse.paste')}
                        </Button>
                        <Button
                            type="submit"
                            disabled={loading}
                            data-testid="link-parse-submit"
                        >
                            {loading ? (
                                <Spinner data-icon="inline-start" />
                            ) : (
                                <SearchIcon data-icon="inline-start" />
                            )}
                            {t('view.link_parse.parse')}
                        </Button>
                    </div>

                    {loading ? (
                        <p
                            className="text-muted-foreground flex items-center gap-2 text-xs"
                            data-testid="link-parse-loading"
                        >
                            <Spinner className="size-3.5" />
                            {t('view.link_parse.parsing')}
                        </p>
                    ) : null}

                    {outcome?.type === 'error' ? (
                        <p
                            className="text-destructive flex items-start gap-1.5 text-xs break-words"
                            role="alert"
                            data-testid="link-parse-error"
                        >
                            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                            <span className="min-w-0">{outcome.message}</span>
                        </p>
                    ) : null}

                    {outcome?.type === 'unsupported' ? (
                        <p
                            className="text-muted-foreground flex items-start gap-1.5 text-xs break-words"
                            data-testid="link-parse-unsupported"
                        >
                            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                            <span className="min-w-0">
                                {t(UNSUPPORTED_KEYS[outcome.reason])}
                            </span>
                        </p>
                    ) : null}

                    {outcome?.type === 'shortlink' ? (
                        <div
                            className="flex min-w-0 flex-col items-start gap-2"
                            data-testid="link-parse-shortlink"
                        >
                            <p className="text-muted-foreground flex items-start gap-1.5 text-xs break-words">
                                <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                                <span className="min-w-0">
                                    {t('view.link_parse.shortlink_hint')}
                                </span>
                            </p>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                data-testid="link-parse-open-shortlink"
                                onClick={() => {
                                    void openExternalLink(outcome.url);
                                }}
                            >
                                <ExternalLinkIcon data-icon="inline-start" />
                                {t('view.link_parse.open_shortlink')}
                            </Button>
                        </div>
                    ) : null}

                    {outcome?.type === 'result' ? (
                        <ResultCard result={outcome.result} onClose={close} />
                    ) : null}
                </form>
            </DialogContent>
        </Dialog>
    );
}
