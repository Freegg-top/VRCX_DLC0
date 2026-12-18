// 歌单 / 专辑 / 歌手页顶部：大封面 + 信息 + 操作行。
// 需要哪些信息由调用方传进来（创建者、标签、播放量、发行时间等），这里只管版式。

import { LinkIcon, ListPlusIcon, PlayIcon, UserIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';

import { CoverImage } from './shared';

export type PageHeaderMeta = { label: string; value: ReactNode };

export type PageHeaderProps = {
    cover: string;
    coverAlt: string;
    /** 圆形给歌手用 */
    coverShape?: 'square' | 'circle';
    /** 180px（歌单 / 专辑）或 160px（歌手） */
    coverSize?: 'lg' | 'md';
    title: string;
    /** 别名（歌手） */
    aliases?: readonly string[];
    /** 胶囊小标签（歌单） */
    tags?: readonly string[];
    /** 信息行：播放量、收藏量、发行时间、公司…… */
    meta?: readonly PageHeaderMeta[];
    /** 简介：最多三行，超出可展开 */
    description?: string;
    creator?: { name: string; avatar?: string; onClick?: () => void };
    /** 「播放全部」按钮上的文字（歌手页是「播放热门」） */
    playLabel?: string;
    onPlayAll?: () => void;
    onPlayNext?: () => void;
    onVrchatLink?: () => void;
    /** 没有可播放的歌时把按钮禁用 */
    actionsDisabled?: boolean;
};

const COVER_SIZE_CLASS = {
    lg: 'size-[180px]',
    md: 'size-[160px]'
};

function CreatorLine({
    creator
}: {
    creator: NonNullable<PageHeaderProps['creator']>;
}) {
    const { t } = useTranslation();
    const content = (
        <>
            {creator.avatar ? (
                <img
                    src={creator.avatar}
                    alt=""
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    className="size-6 shrink-0 rounded-full object-cover"
                />
            ) : (
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--ne-card)">
                    <UserIcon className="size-3.5 text-(--ne-text-2)" />
                </span>
            )}
            <span className="truncate text-sm text-(--ne-text-2)">
                {creator.name}
            </span>
        </>
    );
    if (!creator.onClick) {
        return (
            <div
                className="flex min-w-0 items-center gap-2"
                data-testid="ne-page-creator"
            >
                {content}
            </div>
        );
    }
    return (
        <button
            type="button"
            className="flex min-w-0 items-center gap-2 text-left transition-colors hover:[&_span:last-child]:text-(--ne-text) hover:[&_span:last-child]:underline"
            data-testid="ne-page-creator"
            title={t('view.netease_client.search_creator', {
                name: creator.name
            })}
            onClick={creator.onClick}
        >
            {content}
        </button>
    );
}

function Description({ text }: { text: string }) {
    const { t } = useTranslation();
    const ref = useRef<HTMLParagraphElement | null>(null);
    const [expanded, setExpanded] = useState(false);
    const [overflowing, setOverflowing] = useState(false);

    useEffect(() => {
        const node = ref.current;
        if (!node) {
            return;
        }
        setOverflowing(node.scrollHeight > node.clientHeight + 1);
    }, [text]);

    if (!text) {
        return null;
    }
    return (
        <div className="min-w-0">
            <p
                ref={ref}
                className={cn(
                    'text-sm leading-relaxed whitespace-pre-line text-(--ne-text-2)',
                    expanded ? '' : 'line-clamp-3'
                )}
                data-testid="ne-page-description"
            >
                {text}
            </p>
            {overflowing || expanded ? (
                <button
                    type="button"
                    className="mt-1 text-xs text-(--ne-text-2) transition-colors hover:text-(--ne-text)"
                    data-testid="ne-page-description-toggle"
                    onClick={() => setExpanded((value) => !value)}
                >
                    {expanded
                        ? t('view.netease_client.collapse')
                        : t('view.netease_client.expand')}
                </button>
            ) : null}
        </div>
    );
}

export function PageHeader({
    cover,
    coverAlt,
    coverShape = 'square',
    coverSize = 'lg',
    title,
    aliases = [],
    tags = [],
    meta = [],
    description = '',
    creator,
    playLabel,
    onPlayAll,
    onPlayNext,
    onVrchatLink,
    actionsDisabled = false
}: PageHeaderProps) {
    const { t } = useTranslation();
    return (
        <header className="flex min-w-0 gap-6" data-testid="ne-page-header">
            <div
                className={cn(
                    COVER_SIZE_CLASS[coverSize],
                    'shrink-0 overflow-hidden bg-black/80 shadow-(--ne-shadow-card)',
                    coverShape === 'circle'
                        ? 'rounded-full'
                        : 'rounded-(--ne-radius-card)'
                )}
            >
                <CoverImage
                    cover={cover}
                    size={360}
                    alt={coverAlt}
                    className="size-full object-cover"
                />
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                <div className="flex min-w-0 flex-col gap-1">
                    <h1
                        className="truncate text-2xl font-bold text-(--ne-text)"
                        data-testid="ne-page-title"
                    >
                        {title}
                    </h1>
                    {aliases.length > 0 ? (
                        <p className="truncate text-sm text-(--ne-text-2)">
                            {aliases.join(' / ')}
                        </p>
                    ) : null}
                </div>

                {creator ? <CreatorLine creator={creator} /> : null}

                {tags.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                        {tags.map((tag) => (
                            <span
                                key={tag}
                                className="rounded-(--ne-radius-pill) bg-(--ne-card) px-2.5 py-0.5 text-xs text-(--ne-text-2)"
                            >
                                {tag}
                            </span>
                        ))}
                    </div>
                ) : null}

                {meta.length > 0 ? (
                    <dl className="flex flex-wrap items-center gap-x-5 gap-y-1">
                        {meta.map((item) => (
                            <div
                                key={item.label}
                                className="flex items-baseline gap-1.5"
                            >
                                <dt className="text-xs text-(--ne-text-2)">
                                    {item.label}
                                </dt>
                                <dd className="text-sm text-(--ne-text) tabular-nums">
                                    {item.value}
                                </dd>
                            </div>
                        ))}
                    </dl>
                ) : null}

                <Description text={description} />

                <div className="flex flex-wrap items-center gap-2 pt-1">
                    {onPlayAll ? (
                        <Button
                            type="button"
                            size="lg"
                            className="rounded-(--ne-radius-control) bg-(--ne-accent) text-white hover:bg-(--ne-accent-strong)"
                            disabled={actionsDisabled}
                            data-testid="ne-play-all"
                            onClick={onPlayAll}
                        >
                            <PlayIcon
                                data-icon="inline-start"
                                className="fill-current"
                            />
                            {playLabel ?? t('view.netease_client.play_all')}
                        </Button>
                    ) : null}
                    {onPlayNext ? (
                        <Button
                            type="button"
                            size="lg"
                            variant="outline"
                            className="rounded-(--ne-radius-control) border-(--ne-border) bg-transparent hover:bg-(--ne-card-hover)"
                            disabled={actionsDisabled}
                            data-testid="ne-play-next"
                            onClick={onPlayNext}
                        >
                            <ListPlusIcon data-icon="inline-start" />
                            {t('view.netease_client.play_next')}
                        </Button>
                    ) : null}
                    {onVrchatLink ? (
                        <Button
                            type="button"
                            size="lg"
                            variant="outline"
                            className="rounded-(--ne-radius-control) border-(--ne-border) bg-transparent hover:bg-(--ne-card-hover)"
                            disabled={actionsDisabled}
                            data-testid="ne-vrchat-link"
                            onClick={onVrchatLink}
                        >
                            <LinkIcon data-icon="inline-start" />
                            {t('view.netease_client.vrchat_link')}
                        </Button>
                    ) : null}
                </div>
            </div>
        </header>
    );
}
