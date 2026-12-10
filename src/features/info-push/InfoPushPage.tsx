import { ChevronRightIcon, RadioTowerIcon, VideoIcon } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
    EmptyState,
    LoadingState,
    PageBody,
    PageScaffold,
    PageToolbar,
    PageToolbarRow
} from '@/components/layout/PageScaffold';
import {
    ToolbarActions,
    ToolbarRefreshButton,
    ToolbarViews
} from '@/components/layout/ToolbarControls';
import { ToolPageHeader } from '@/components/layout/ToolPageHeader';
import { formatDateFilter } from '@/lib/dateTime';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { cn } from '@/lib/utils';
import { openExternalLink } from '@/services/entityMediaService';
import { useModalStore } from '@/state/modalStore';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { ScrollArea } from '@/ui/shadcn/scroll-area';
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import {
    getInfoPushAction,
    getInfoPushArticleBlocks,
    getInfoPushCategoryLabel,
    getInfoPushDescription,
    getInfoPushDomains,
    getInfoPushImageUrl,
    getInfoPushLinkLabel,
    getInfoPushLinks,
    getInfoPushName,
    getInfoPushStatus,
    isInfoPushBannerCategory,
    isInfoPushLinkActionable,
    type InfoPushEntry,
    type InfoPushLink
} from './infoPushModel';
import { useInfoPush } from './useInfoPush';

type InfoPushEntryActions = {
    itemsById: ReadonlyMap<string, InfoPushEntry>;
    expandedIds: ReadonlySet<string>;
    onToggleExpanded: (id: string) => void;
    onPreviewImage: (url: string, title: string) => void;
    onRunLink: (link: InfoPushLink) => void;
};

/**
 * 官方信息推送（工具页）。
 *
 * 机制照旧版 `InfoPushDialog.vue`：分类筛选（带计数）/ 横幅类整图 / 可展开详情
 * （正文块、域、链接）/ 状态徽章 / 结束日期 / 空态 / 刷新。
 *
 * 多账号：纯读且内容为全局公告，不做聚合态整页门控；聚焦其它账号时以该账号身份取数。
 */
export function InfoPushPage() {
    return <InfoPushPageContent />;
}

function InfoPushPageContent() {
    const { t } = useTranslation();
    const openImagePreview = useModalStore((state) => state.openImagePreview);
    const infoPush = useInfoPush();
    const {
        activeCategory,
        categories,
        error,
        expandedIds,
        itemsById,
        status,
        visibleEntries
    } = infoPush;
    const bannerCategory = isInfoPushBannerCategory(activeCategory);

    const actions: InfoPushEntryActions = {
        itemsById,
        expandedIds,
        onToggleExpanded: infoPush.toggleExpanded,
        onPreviewImage: (url, title) => openImagePreview({ url, title }),
        onRunLink: (link) => {
            if (link.command === 'OpenURL') {
                void openExternalLink(link.target);
                return;
            }
            if (link.command === 'OpenHelpArticle') {
                infoPush.focusEntry(link.target);
            }
        }
    };

    return (
        <PageScaffold>
            <ToolPageHeader toolKey="info-push" />
            <PageToolbar>
                <PageToolbarRow>
                    <ToolbarViews className="min-w-0 flex-wrap">
                        <ToggleGroup
                            variant="outline"
                            size="sm"
                            value={[activeCategory]}
                            onValueChange={(next) => {
                                const value = next[0];
                                if (value) {
                                    infoPush.setActiveCategory(value);
                                }
                            }}
                        >
                            {categories.map((category) => (
                                <ToggleGroupItem
                                    key={category.name}
                                    value={category.name}
                                    className="text-xs"
                                >
                                    {getInfoPushCategoryLabel(category.name, t)}{' '}
                                    ({category.count})
                                </ToggleGroupItem>
                            ))}
                        </ToggleGroup>
                    </ToolbarViews>
                    <ToolbarActions>
                        <ToolbarRefreshButton
                            onRefresh={infoPush.reload}
                            loading={status === 'running'}
                        />
                    </ToolbarActions>
                </PageToolbarRow>
            </PageToolbar>
            <PageBody>
                {status === 'idle' || status === 'running' ? (
                    <LoadingState variant="page" />
                ) : status === 'error' ? (
                    <EmptyState
                        title={t('dialog.info_push.failed_to_load')}
                        description={userFacingErrorMessage(error)}
                    >
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={infoPush.reload}
                        >
                            {t('common.action.retry')}
                        </Button>
                    </EmptyState>
                ) : visibleEntries.length === 0 ? (
                    <EmptyState
                        icon={RadioTowerIcon}
                        title={t('common.no_data')}
                    />
                ) : (
                    <ScrollArea className="min-h-0 flex-1">
                        <div className="p-0.5">
                            {bannerCategory ? (
                                <InfoPushBannerList
                                    entries={visibleEntries}
                                    actions={actions}
                                />
                            ) : (
                                <div>
                                    {visibleEntries.map((entry) => (
                                        <InfoPushRow
                                            key={entry.id}
                                            entry={entry}
                                            actions={actions}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>
                    </ScrollArea>
                )}
            </PageBody>
        </PageScaffold>
    );
}

function InfoPushBannerList({
    entries,
    actions
}: {
    entries: InfoPushEntry[];
    actions: InfoPushEntryActions;
}) {
    const { t } = useTranslation();

    return (
        <div className="space-y-4">
            {entries.map((entry) => {
                const name = getInfoPushName(entry);
                const imageUrl = getInfoPushImageUrl(entry);
                const action = getInfoPushAction(entry);
                const actionable = isInfoPushLinkActionable(
                    action,
                    actions.itemsById
                );
                const dateLabel = formatDateFilter(
                    entry.startDate ?? entry.createdAt,
                    'long'
                );
                const endDateTooltip = entry.endDate
                    ? `${t('dialog.info_push.end_date')}: ${formatDateFilter(entry.endDate, 'long')}`
                    : '';

                return (
                    <div key={entry.id} id={`info-push-${entry.id}`}>
                        {imageUrl ? (
                            <button
                                type="button"
                                className="block w-full cursor-pointer"
                                onClick={() =>
                                    actions.onPreviewImage(imageUrl, name)
                                }
                            >
                                <img
                                    src={imageUrl}
                                    alt={name}
                                    className="w-full rounded"
                                    loading="lazy"
                                />
                            </button>
                        ) : (
                            <div className="text-sm font-medium">{name}</div>
                        )}
                        <div className="text-muted-foreground mt-1 flex items-center gap-2 text-xs">
                            {endDateTooltip ? (
                                <Tooltip>
                                    <TooltipTrigger
                                        render={<span>{dateLabel}</span>}
                                    />
                                    <TooltipContent side="top">
                                        {endDateTooltip}
                                    </TooltipContent>
                                </Tooltip>
                            ) : (
                                <span>{dateLabel}</span>
                            )}
                            {action && actionable ? (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="ml-auto"
                                    onClick={() => actions.onRunLink(action)}
                                >
                                    {getInfoPushLinkLabel(
                                        action,
                                        actions.itemsById,
                                        t
                                    )}
                                </Button>
                            ) : null}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function InfoPushRow({
    entry,
    actions
}: {
    entry: InfoPushEntry;
    actions: InfoPushEntryActions;
}) {
    const { t } = useTranslation();
    const name = getInfoPushName(entry);
    const description = getInfoPushDescription(entry);
    const imageUrl = getInfoPushImageUrl(entry);
    const status = getInfoPushStatus(entry);
    const action = getInfoPushAction(entry);
    const actionable = isInfoPushLinkActionable(action, actions.itemsById);
    const expanded = actions.expandedIds.has(entry.id);

    function handleToggleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        if (event.key !== 'Enter' && event.key !== ' ') {
            return;
        }
        event.preventDefault();
        actions.onToggleExpanded(entry.id);
    }

    return (
        <div
            id={`info-push-${entry.id}`}
            className="border-b py-2 last:border-b-0"
        >
            <div
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                className="flex cursor-pointer gap-3"
                onClick={() => actions.onToggleExpanded(entry.id)}
                onKeyDown={handleToggleKeyDown}
            >
                {imageUrl ? (
                    <button
                        type="button"
                        className="h-14 w-24 flex-none cursor-pointer overflow-hidden rounded"
                        onClick={(event) => {
                            event.stopPropagation();
                            actions.onPreviewImage(imageUrl, name);
                        }}
                    >
                        <img
                            src={imageUrl}
                            alt={name}
                            className="size-full object-cover"
                            loading="lazy"
                        />
                    </button>
                ) : null}
                <div className="min-w-0 flex-1 text-sm">
                    <div className="flex items-center gap-2">
                        <ChevronRightIcon
                            className={cn(
                                'text-muted-foreground size-4 flex-none transition-transform',
                                expanded && 'rotate-90'
                            )}
                        />
                        <span className="truncate font-medium">{name}</span>
                        {status ? (
                            <Badge variant="destructive" className="flex-none">
                                {t(`dialog.info_push.${status}`)}
                            </Badge>
                        ) : null}
                        <span className="text-muted-foreground ml-auto flex-none text-xs">
                            {formatDateFilter(
                                entry.startDate ?? entry.createdAt,
                                'long'
                            )}
                        </span>
                    </div>
                    {description ? (
                        <div
                            className={cn(
                                'text-muted-foreground text-xs',
                                !expanded && 'line-clamp-2'
                            )}
                        >
                            {description}
                        </div>
                    ) : null}
                    <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        {entry.endDate ? (
                            <span>
                                {t('dialog.info_push.end_date')}:{' '}
                                {formatDateFilter(entry.endDate, 'long')}
                            </span>
                        ) : null}
                        {entry.requireClientTags.map((tag) => (
                            <Badge
                                key={tag}
                                variant="outline"
                                className="text-xs"
                            >
                                {tag}
                            </Badge>
                        ))}
                        {action ? (
                            actionable ? (
                                <button
                                    type="button"
                                    className="text-primary cursor-pointer hover:underline"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        actions.onRunLink(action);
                                    }}
                                >
                                    {getInfoPushLinkLabel(
                                        action,
                                        actions.itemsById,
                                        t
                                    )}
                                </button>
                            ) : (
                                <span>{action.command}</span>
                            )
                        ) : null}
                    </div>
                </div>
            </div>
            {expanded ? (
                <InfoPushDetail entry={entry} actions={actions} />
            ) : null}
        </div>
    );
}

function InfoPushDetail({
    entry,
    actions
}: {
    entry: InfoPushEntry;
    actions: InfoPushEntryActions;
}) {
    const { t } = useTranslation();
    const blocks = getInfoPushArticleBlocks(entry);
    const domains = getInfoPushDomains(entry);
    const links = getInfoPushLinks(entry);

    return (
        <div className="mt-3 space-y-3 pl-7 text-sm">
            {blocks.length ? (
                <div className="space-y-2">
                    {blocks.map((block, index) => {
                        if (block.type === 'image') {
                            return (
                                <button
                                    key={index}
                                    type="button"
                                    className="block w-full max-w-lg cursor-pointer"
                                    onClick={() =>
                                        actions.onPreviewImage(
                                            block.value,
                                            getInfoPushName(entry)
                                        )
                                    }
                                >
                                    <img
                                        src={block.value}
                                        alt={getInfoPushName(entry)}
                                        className="w-full rounded"
                                        loading="lazy"
                                    />
                                </button>
                            );
                        }
                        if (block.type === 'video') {
                            return (
                                <Button
                                    key={index}
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                        void openExternalLink(block.value)
                                    }
                                >
                                    <VideoIcon className="size-4" />
                                    {t('dialog.info_push.open_video')}
                                </Button>
                            );
                        }
                        return (
                            <p
                                key={index}
                                className={cn(
                                    'whitespace-pre-line',
                                    block.type === 'heading' &&
                                        'text-base font-semibold'
                                )}
                            >
                                {block.value}
                            </p>
                        );
                    })}
                </div>
            ) : null}
            {domains.length ? (
                <div className="flex flex-wrap items-center gap-1">
                    <span className="text-muted-foreground text-xs">
                        {t('dialog.info_push.domains')}:
                    </span>
                    {domains.map((domain) => (
                        <Badge key={domain} variant="outline">
                            {domain}
                        </Badge>
                    ))}
                </div>
            ) : null}
            {links.length ? (
                <div className="flex flex-wrap gap-2">
                    {links.map((link) => (
                        <Button
                            key={`${link.command}:${link.target}`}
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={
                                !isInfoPushLinkActionable(
                                    link,
                                    actions.itemsById
                                )
                            }
                            onClick={() => actions.onRunLink(link)}
                        >
                            {getInfoPushLinkLabel(link, actions.itemsById, t)}
                        </Button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}
