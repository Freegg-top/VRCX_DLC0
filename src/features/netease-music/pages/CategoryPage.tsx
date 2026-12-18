// 歌单分类页：分类标签（热门分类 + 更多）、热门 / 最新切换、歌单卡片网格，滚到底自动加载下一页。

import { ChevronDownIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Skeleton } from '@/ui/shadcn/skeleton';

import {
    fetchPlaylistCategories,
    fetchTopPlaylists
} from '../client/neteaseClient';
import type { PlaylistCard } from '../client/types';
import { PlaylistCardGrid } from './CardGrid';
import { useInfiniteScroll } from './hooks/useInfiniteScroll';
import { usePagedList } from './hooks/usePagedList';
import { usePageResource } from './hooks/usePageResource';
import {
    CardGridSkeleton,
    LoginRequired,
    PAGE_CLASS,
    SectionBody,
    SegmentedControl,
    type PageActions,
    type SegmentedOption
} from './shared';

const PAGE_SIZE = 30;

type Order = 'hot' | 'new';

function chipClass(selected: boolean): string {
    return cn(
        'inline-flex h-7 items-center rounded-(--ne-radius-pill) px-3 text-xs transition-colors',
        selected
            ? 'bg-(--ne-accent) font-medium text-white'
            : 'bg-(--ne-card) text-(--ne-text-2) hover:bg-(--ne-card-hover) hover:text-(--ne-text)'
    );
}

export function CategoryPage({
    actions,
    category
}: {
    actions: PageActions;
    /** 空字符串表示「全部」 */
    category: string;
}) {
    const { t } = useTranslation();
    // 分类既可能由外壳传进来，也可能由用户在这里点：两处都认
    const [activeCategory, setActiveCategory] = useState(category);
    const [order, setOrder] = useState<Order>('hot');
    const [moreOpen, setMoreOpen] = useState(false);

    useEffect(() => {
        setActiveCategory(category);
    }, [category]);

    const categories = usePageResource('categories', fetchPlaylistCategories);
    const playlists = usePagedList<PlaylistCard>({
        key: `top:${activeCategory}:${order}`,
        pageSize: PAGE_SIZE,
        load: async (offset, limit) => {
            const page = await fetchTopPlaylists(
                activeCategory,
                order,
                offset,
                limit
            );
            return { items: page.playlists, more: page.more };
        }
    });

    const sentinelRef = useInfiniteScroll({
        enabled: playlists.more,
        loading: playlists.loadingMore,
        onLoadMore: playlists.loadMore
    });

    const orderOptions: SegmentedOption<Order>[] = [
        { value: 'hot', label: t('view.netease_client.order_hot') },
        { value: 'new', label: t('view.netease_client.order_new') }
    ];

    const hot = categories.data?.hot ?? [];
    const all = categories.data?.categories ?? [];
    const rest = all.filter((item) => !hot.includes(item.name));
    // 选中的分类不在热门里也要能看见
    const hotChips =
        activeCategory !== '' && !hot.includes(activeCategory)
            ? [activeCategory, ...hot]
            : hot;

    const renderChip = (name: string, testId: string) => (
        <button
            key={name}
            type="button"
            aria-pressed={activeCategory === name}
            className={chipClass(activeCategory === name)}
            data-testid={testId}
            onClick={() => setActiveCategory(name)}
        >
            {name === '' ? t('view.netease_client.category_all') : name}
        </button>
    );

    return (
        <div className={PAGE_CLASS}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <h1 className="text-2xl font-bold text-(--ne-text)">
                    {t('view.netease_client.page_category')}
                </h1>
                <SegmentedControl
                    value={order}
                    options={orderOptions}
                    ariaLabel={t('view.netease_client.order_label')}
                    onChange={setOrder}
                />
            </div>

            {categories.status === 'loading' ? (
                <div
                    className="flex flex-wrap gap-2"
                    data-testid="ne-skeleton-categories"
                    aria-hidden="true"
                >
                    {Array.from({ length: 8 }, (_, index) => (
                        <Skeleton
                            key={index}
                            className="h-7 w-16 rounded-(--ne-radius-pill)"
                        />
                    ))}
                </div>
            ) : null}
            {categories.status === 'login' ? (
                <LoginRequired onLogin={actions.onLogin} />
            ) : null}
            {categories.status === 'error' ? (
                <div className="flex items-center gap-3">
                    <p className="text-xs text-(--ne-text-2)">
                        {t('view.netease_client.categories_failed')}
                    </p>
                    <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="rounded-(--ne-radius-control) border-(--ne-border)"
                        data-testid="ne-categories-retry"
                        onClick={categories.reload}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                </div>
            ) : null}
            {categories.status === 'ready' ? (
                <div className="flex min-w-0 flex-col gap-2">
                    <div className="flex flex-wrap gap-2">
                        {renderChip('', 'ne-category-all')}
                        {hotChips.map((name) =>
                            renderChip(name, `ne-category-${name}`)
                        )}
                        {rest.length > 0 ? (
                            <button
                                type="button"
                                className={chipClass(false)}
                                data-testid="ne-category-more"
                                onClick={() => setMoreOpen((value) => !value)}
                            >
                                {moreOpen
                                    ? t('view.netease_client.category_less')
                                    : t('view.netease_client.category_more')}
                                <ChevronDownIcon
                                    className={cn(
                                        'ml-1 size-3 transition-transform',
                                        moreOpen ? 'rotate-180' : ''
                                    )}
                                />
                            </button>
                        ) : null}
                    </div>
                    {moreOpen && rest.length > 0 ? (
                        <div
                            className="flex flex-wrap gap-2"
                            data-testid="ne-category-rest"
                        >
                            {rest.map((item) =>
                                renderChip(
                                    item.name,
                                    `ne-category-${item.name}`
                                )
                            )}
                        </div>
                    ) : null}
                </div>
            ) : null}

            <SectionBody
                status={playlists.status}
                error={playlists.error}
                isEmpty={playlists.items.length === 0}
                emptyMessage={t('view.netease_client.empty_playlists')}
                skeleton={<CardGridSkeleton count={12} />}
                onRetry={playlists.reload}
                onLogin={actions.onLogin}
            >
                <PlaylistCardGrid
                    playlists={playlists.items}
                    onOpen={actions.onOpenPlaylist}
                />
            </SectionBody>

            {playlists.items.length > 0 ? (
                <>
                    <div ref={sentinelRef} className="h-px" />
                    {playlists.loadingMore ? (
                        <p
                            className="py-2 text-center text-xs text-(--ne-text-2)"
                            data-testid="ne-category-loading-more"
                        >
                            {t('view.netease_music.loading')}
                        </p>
                    ) : null}
                    {playlists.moreError ? (
                        <div className="flex flex-col items-center gap-2 py-2">
                            <p className="text-xs break-words text-(--ne-text-2)">
                                {playlists.moreError}
                            </p>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="rounded-(--ne-radius-control) border-(--ne-border)"
                                data-testid="ne-category-more-retry"
                                onClick={playlists.loadMore}
                            >
                                {t('view.freegg_music.retry')}
                            </Button>
                        </div>
                    ) : null}
                </>
            ) : null}
        </div>
    );
}
