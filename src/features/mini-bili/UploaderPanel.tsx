// UP 主主页：顶替列表区的独立视图。
//
// 接口被拦（风控 / 未登录）时照样给「在浏览器中打开」，不让用户卡在这里。

import {
    ArrowLeftIcon,
    ExternalLinkIcon,
    TriangleAlertIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { openExternalLink } from '@/services/entityMediaService';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { BILI_CARD_CLASS } from './biliTheme';
import { ListFooter } from './ListFooter';
import { buildBiliSpaceUrl, type MiniBiliCard } from './miniBiliModel';
import type { MiniBiliListState, MiniBiliUploaderTarget } from './useMiniBili';
import { VideoGrid } from './VideoGrid';

export function UploaderPanel({
    target,
    state,
    pendingLink,
    onBack,
    onLoadMore,
    onReload,
    onOpen,
    onCopyLink
}: {
    target: MiniBiliUploaderTarget;
    state: MiniBiliListState;
    pendingLink: string | null;
    onBack: () => void;
    onLoadMore: () => void;
    onReload: () => void;
    onOpen: (card: MiniBiliCard) => void;
    onCopyLink: (card: MiniBiliCard) => void;
}) {
    const { t } = useTranslation();
    const spaceUrl = buildBiliSpaceUrl(target.mid);

    return (
        <div
            className="flex min-w-0 flex-col gap-3"
            data-testid="mini-bili-uploader"
        >
            <div
                className={cn(
                    'flex min-w-0 flex-wrap items-center gap-2 px-2 py-1.5',
                    BILI_CARD_CLASS
                )}
            >
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="mini-bili-uploader-back"
                    onClick={onBack}
                >
                    <ArrowLeftIcon data-icon="inline-start" />
                    {t('view.mini_bili.uploader_back')}
                </Button>
                <span className="min-w-0 truncate text-sm font-medium">
                    {target.name || t('view.mini_bili.unknown_user')}
                </span>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    data-testid="mini-bili-uploader-open"
                    onClick={() => {
                        void openExternalLink(spaceUrl);
                    }}
                >
                    <ExternalLinkIcon data-icon="inline-start" />
                    {t('view.mini_bili.open_in_browser')}
                </Button>
            </div>

            {state.loading && !state.items.length ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-xs"
                    data-testid="mini-bili-uploader-loading"
                >
                    <Spinner className="size-3.5" />
                    {t('view.mini_bili.loading')}
                </p>
            ) : null}

            {state.error !== null && !state.items.length ? (
                <div
                    className="flex min-w-0 flex-col items-start gap-2"
                    data-testid="mini-bili-uploader-error"
                >
                    <p className="text-destructive flex min-w-0 items-start gap-1.5 text-xs break-words">
                        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="min-w-0">
                            {state.error ||
                                t('view.freegg_music.error_generic')}
                        </span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            data-testid="mini-bili-uploader-retry"
                            onClick={onReload}
                        >
                            {t('view.freegg_music.retry')}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            data-testid="mini-bili-uploader-error-open"
                            onClick={() => {
                                void openExternalLink(spaceUrl);
                            }}
                        >
                            <ExternalLinkIcon data-icon="inline-start" />
                            {t('view.mini_bili.open_in_browser')}
                        </Button>
                    </div>
                </div>
            ) : null}

            {!state.loading && !state.items.length && state.error === null ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="mini-bili-uploader-empty"
                >
                    {t('view.mini_bili.empty_uploader')}
                </p>
            ) : null}

            {state.items.length ? (
                <VideoGrid
                    cards={state.items}
                    pendingLink={pendingLink}
                    onOpen={onOpen}
                    onCopyLink={onCopyLink}
                />
            ) : null}

            {state.items.length ? (
                <ListFooter
                    loading={state.loading}
                    loadingMore={state.loadingMore}
                    error={state.error}
                    hasMore={state.hasMore}
                    itemCount={state.items.length}
                    onLoadMore={onLoadMore}
                    testId="mini-bili-uploader-sentinel"
                />
            ) : null}
        </div>
    );
}
