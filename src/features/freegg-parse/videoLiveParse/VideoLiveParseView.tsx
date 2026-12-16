import {
    ClockIcon,
    CopyIcon,
    ExternalLinkIcon,
    HardDriveIcon,
    RadioIcon,
    UserIcon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/layout/PageScaffold';
import { copyTextToClipboard } from '@/services/clipboardService';
import { openExternalLink } from '@/services/entityMediaService';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Card, CardContent } from '@/ui/shadcn/card';
import { Input } from '@/ui/shadcn/input';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';
import { Spinner } from '@/ui/shadcn/spinner';

import { freeggUrl } from '../freeggApiRepository';
import { useVideoLiveParse } from './useVideoLiveParse';
import {
    buildDouyinStreamPath,
    buildStablePath,
    formatDuration,
    formatSize,
    platformsForMode,
    type BiliLiveInfoData,
    type BiliVideoData,
    type DouyinVideoData,
    type LiveRoomData,
    type ParseMode,
    type ParsePlatform
} from './VideoLiveParseModel';

/** 网站上的同款页面，解析失败或想看原版时从这里打开。 */
const WEBSITE_URL = 'https://egg.freegg.top/#/bili';

const MODE_LABEL_KEYS: Record<ParseMode, string> = {
    video: 'view.freegg_video.mode_video',
    live: 'view.freegg_video.mode_live'
};

const PLATFORM_LABEL_KEYS: Record<ParsePlatform, string> = {
    bili: 'view.freegg_video.platform_bili',
    douyin: 'view.freegg_video.platform_douyin',
    douyu: 'view.freegg_video.platform_douyu',
    huya: 'view.freegg_video.platform_huya'
};

function SegmentedButtons<T extends string>({
    items,
    value,
    testIdPrefix,
    onChange
}: {
    items: readonly { value: T; label: string }[];
    value: T;
    testIdPrefix: string;
    onChange: (value: T) => void;
}) {
    return (
        <div className="bg-muted/60 flex w-fit items-center gap-0.5 rounded-lg p-0.5">
            {items.map((item) => (
                <Button
                    key={item.value}
                    type="button"
                    size="sm"
                    variant={item.value === value ? 'default' : 'ghost'}
                    aria-pressed={item.value === value}
                    data-testid={`${testIdPrefix}-${item.value}`}
                    onClick={() => onChange(item.value)}
                >
                    {item.label}
                </Button>
            ))}
        </div>
    );
}

/** 封面 + 标题 + 一行元信息（UP 主 / 时长 / 体积）+ 徽标；时长与体积传 null 时显示占位，不传则整项不显示。 */
function ResultHeader({
    cover,
    title,
    owner,
    duration,
    size,
    badges
}: {
    cover?: string | null;
    title?: string | null;
    owner?: string | null;
    duration?: number | null;
    size?: number | null;
    badges?: ReactNode;
}) {
    return (
        <div className="flex min-w-0 gap-3">
            {cover ? (
                <img
                    className="bg-muted h-20 w-32 shrink-0 rounded-md border object-cover"
                    src={cover}
                    alt={title || ''}
                    loading="lazy"
                />
            ) : null}
            <div className="flex min-w-0 flex-col gap-1.5">
                <p className="line-clamp-2 text-sm font-medium break-words">
                    {title || '—'}
                </p>
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {owner ? (
                        <span className="flex items-center gap-1">
                            <UserIcon className="size-3.5" />
                            {owner}
                        </span>
                    ) : null}
                    {duration === undefined ? null : (
                        <span className="flex items-center gap-1">
                            <ClockIcon className="size-3.5" />
                            {formatDuration(duration)}
                        </span>
                    )}
                    {size === undefined ? null : (
                        <span className="flex items-center gap-1">
                            <HardDriveIcon className="size-3.5" />
                            {formatSize(size)}
                        </span>
                    )}
                </div>
                {badges ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                        {badges}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

/** 一条可复制的地址：左边原样显示，右边复制，下面跟一句说明。 */
function CopyLinkRow({
    url,
    label,
    hint
}: {
    url: string;
    label: string;
    hint?: string;
}) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex min-w-0 items-center gap-2">
                <code
                    className="bg-muted/50 min-w-0 flex-1 truncate rounded-md border px-2 py-1 text-xs"
                    title={url}
                    data-testid="video-live-parse-link"
                >
                    {url}
                </code>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="video-live-parse-copy"
                    onClick={() => {
                        void copyTextToClipboard(url, {
                            successMessage: t('view.freegg_parse.copied'),
                            errorMessage: t('view.freegg_parse.copy_failed')
                        });
                    }}
                >
                    <CopyIcon data-icon="inline-start" />
                    {label}
                </Button>
            </div>
            {hint ? (
                <p className="text-muted-foreground text-xs">{hint}</p>
            ) : null}
        </div>
    );
}

/** 结果卡片里的播放器；解析出来的视频不带字幕轨，所以关掉 a11y 的字幕检查。 */
function ResultVideo({ src }: { src: string }) {
    return (
        // oxlint-disable-next-line jsx-a11y/media-has-caption -- 解析结果没有字幕轨可给
        <video
            className="bg-muted aspect-video w-full rounded-lg"
            controls
            preload="metadata"
            src={src}
        />
    );
}

function DouyinVideoResult({
    data,
    input
}: {
    data: DouyinVideoData;
    input: string;
}) {
    const { t } = useTranslation();
    // 直链要带抖音 Referer，播放器里放不了，统一走网站的中转地址。
    const streamUrl = freeggUrl(buildDouyinStreamPath(data.input || input));
    return (
        <div className="flex flex-col gap-3" data-testid="result-douyin-video">
            <ResultHeader
                cover={data.cover}
                title={data.title}
                owner={data.owner}
                duration={data.duration}
            />
            <ResultVideo src={streamUrl} />
            <CopyLinkRow
                url={streamUrl}
                label={t('view.freegg_video.copy_link')}
                hint={t('view.freegg_video.hint_vrchat')}
            />
        </div>
    );
}

function LiveRoomResult({
    data,
    input,
    platform
}: {
    data: LiveRoomData;
    input: string;
    platform: ParsePlatform;
}) {
    const { t } = useTranslation();
    const stableUrl = freeggUrl(
        buildStablePath(data.platform || platform, data.input || input)
    );
    return (
        <div className="flex flex-col gap-3" data-testid="result-live-room">
            <ResultHeader
                cover={data.cover}
                title={data.title}
                owner={data.owner}
                badges={
                    <>
                        {data.status ? (
                            <Badge
                                variant={data.live ? 'default' : 'secondary'}
                            >
                                {data.status}
                            </Badge>
                        ) : null}
                        {data.areaName ? (
                            <Badge variant="outline">{data.areaName}</Badge>
                        ) : null}
                    </>
                }
            />
            {data.note ? (
                <p className="text-muted-foreground text-xs">{data.note}</p>
            ) : null}
            <CopyLinkRow
                url={stableUrl}
                label={t('view.freegg_parse.copy')}
                hint={t('view.freegg_video.hint_vrchat')}
            />
        </div>
    );
}

function BiliLiveResult({ data }: { data: BiliLiveInfoData }) {
    const { t } = useTranslation();
    const live = data.live === true;
    return (
        <div className="flex flex-col gap-3" data-testid="result-bili-live">
            <ResultHeader
                title={data.title}
                owner={data.owner}
                badges={
                    <>
                        {live ? null : (
                            <Badge variant="secondary">
                                {t('view.freegg_video.not_live')}
                            </Badge>
                        )}
                        {data.liveStatus === 2 ? (
                            <Badge variant="outline">
                                {t('view.freegg_video.carousel')}
                            </Badge>
                        ) : null}
                        {data.areaName ? (
                            <Badge variant="outline">{data.areaName}</Badge>
                        ) : null}
                        {live && data.qnLabel ? (
                            <Badge variant="secondary">{data.qnLabel}</Badge>
                        ) : null}
                    </>
                }
            />
            {data.streamError ? (
                <p className="text-destructive text-xs">{data.streamError}</p>
            ) : null}
            {live && data.stableUrl ? (
                <CopyLinkRow
                    url={freeggUrl(data.stableUrl)}
                    label={t('view.freegg_parse.copy')}
                    hint={t('view.freegg_video.hint_vrchat')}
                />
            ) : null}
        </div>
    );
}

function pageLabel(page: {
    page?: number | null;
    part?: string | null;
}): string {
    return `P${page.page ?? ''} ${page.part ?? ''}`.trim();
}

function BiliVideoResult({
    data,
    loading,
    onSelectPage
}: {
    data: BiliVideoData;
    loading: boolean;
    onSelectPage: (cid: number) => void;
}) {
    const { t } = useTranslation();
    const pages = data.pages ?? [];
    const playUrl = data.play?.url ?? '';
    const currentPage =
        pages.find((page) => page.cid === data.currentCid) ?? pages[0];
    return (
        <div className="flex flex-col gap-3" data-testid="result-bili-video">
            <ResultHeader
                cover={data.cover}
                title={data.title}
                owner={data.owner}
                duration={data.duration}
                size={data.play?.size}
                badges={
                    data.qualityLabel ? (
                        <Badge variant="secondary">{data.qualityLabel}</Badge>
                    ) : null
                }
            />
            {pages.length > 1 ? (
                <div className="flex min-w-0 items-center gap-2">
                    <span className="text-muted-foreground shrink-0 text-xs">
                        {t('view.freegg_video.page_label')}
                    </span>
                    <Select
                        value={String(data.currentCid ?? '')}
                        disabled={loading}
                        onValueChange={(next) => {
                            if (next) {
                                onSelectPage(Number(next));
                            }
                        }}
                    >
                        <SelectTrigger
                            size="sm"
                            className="min-w-48"
                            aria-label={t('view.freegg_video.page_label')}
                            data-testid="video-live-parse-page-select"
                        >
                            <SelectValue>
                                {currentPage ? pageLabel(currentPage) : ''}
                            </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectGroup>
                                {pages.map((page) => (
                                    <SelectItem
                                        key={String(page.cid)}
                                        value={String(page.cid)}
                                    >
                                        {pageLabel(page)}
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                </div>
            ) : null}
            {playUrl ? <ResultVideo src={playUrl} /> : null}
            {playUrl ? (
                <CopyLinkRow
                    url={playUrl}
                    label={t('view.freegg_video.copy_direct_link')}
                    hint={t('view.freegg_video.direct_link_temporary')}
                />
            ) : null}
        </div>
    );
}

export function VideoLiveParseView() {
    const { t } = useTranslation();
    const {
        input,
        platform,
        mode,
        loading,
        result,
        error,
        setInputText,
        selectPlatform,
        selectMode,
        submit,
        selectPage,
        paste
    } = useVideoLiveParse();

    return (
        <div className="flex min-w-0 flex-col gap-4">
            <Card className="shrink-0">
                <CardContent className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <SegmentedButtons
                            items={(['video', 'live'] as const).map(
                                (value) => ({
                                    value,
                                    label: t(MODE_LABEL_KEYS[value])
                                })
                            )}
                            value={mode}
                            testIdPrefix="video-live-parse-mode"
                            onChange={selectMode}
                        />
                        <SegmentedButtons
                            items={platformsForMode(mode).map((value) => ({
                                value,
                                label: t(PLATFORM_LABEL_KEYS[value])
                            }))}
                            value={platform}
                            testIdPrefix="video-live-parse-platform"
                            onChange={selectPlatform}
                        />
                        <Button
                            type="button"
                            variant="link"
                            size="sm"
                            className="text-muted-foreground ml-auto h-auto p-0 text-xs"
                            data-testid="video-live-parse-open-website"
                            onClick={() => {
                                void openExternalLink(WEBSITE_URL);
                            }}
                        >
                            {t('view.freegg_parse.open_on_website')}
                            <ExternalLinkIcon data-icon="inline-end" />
                        </Button>
                    </div>

                    <form
                        className="flex min-w-0 flex-wrap items-center gap-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            submit();
                        }}
                    >
                        <Input
                            className="min-w-40 flex-1"
                            value={input}
                            placeholder={t(
                                'view.freegg_video.input_placeholder'
                            )}
                            aria-label={t(
                                'view.freegg_video.input_placeholder'
                            )}
                            data-testid="video-live-parse-input"
                            onChange={(event) => {
                                setInputText(event.target.value);
                            }}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            data-testid="video-live-parse-paste"
                            onClick={() => {
                                void paste();
                            }}
                        >
                            {t('view.freegg_parse.paste')}
                        </Button>
                        <Button
                            type="submit"
                            disabled={loading || !input.trim()}
                            data-testid="video-live-parse-submit"
                        >
                            {loading ? (
                                <Spinner data-icon="inline-start" />
                            ) : null}
                            {t('view.freegg_parse.parse')}
                        </Button>
                    </form>

                    {error ? (
                        <p
                            className="text-destructive text-xs"
                            role="alert"
                            data-testid="video-live-parse-error"
                        >
                            {error}
                        </p>
                    ) : null}
                </CardContent>
            </Card>

            {result ? (
                <Card className="min-w-0">
                    <CardContent className="flex min-w-0 flex-col gap-3">
                        {loading ? (
                            <div className="text-muted-foreground flex items-center gap-2 text-xs">
                                <Spinner className="size-3.5" />
                                {t('view.freegg_video.parsing')}
                            </div>
                        ) : null}
                        {result.kind === 'douyin-video' ? (
                            <DouyinVideoResult
                                data={result.data}
                                input={result.input}
                            />
                        ) : null}
                        {result.kind === 'live-room' ? (
                            <LiveRoomResult
                                data={result.data}
                                input={result.input}
                                platform={result.platform}
                            />
                        ) : null}
                        {result.kind === 'bili-live' ? (
                            <BiliLiveResult data={result.data} />
                        ) : null}
                        {result.kind === 'bili-video' ? (
                            <BiliVideoResult
                                data={result.data}
                                loading={loading}
                                onSelectPage={selectPage}
                            />
                        ) : null}
                    </CardContent>
                </Card>
            ) : null}

            {!result && loading ? (
                <Card>
                    <CardContent className="text-muted-foreground flex items-center gap-2 text-sm">
                        <Spinner />
                        {t('view.freegg_video.parsing')}
                    </CardContent>
                </Card>
            ) : null}

            {!result && !loading && !error ? (
                <EmptyState
                    icon={RadioIcon}
                    variant="panel"
                    className="rounded-lg border border-dashed"
                    title={t('view.freegg_video.empty_title')}
                    description={t('view.freegg_video.empty_description')}
                />
            ) : null}
        </div>
    );
}
