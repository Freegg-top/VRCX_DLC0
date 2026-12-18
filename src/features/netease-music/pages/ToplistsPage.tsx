// 排行榜页：全部榜单的卡片网格。

import { useTranslation } from 'react-i18next';

import { fetchToplists } from '../client/neteaseClient';
import { ToplistCardGrid } from './CardGrid';
import { usePageResource } from './hooks/usePageResource';
import {
    CardGridSkeleton,
    PAGE_CLASS,
    SectionBody,
    type PageActions
} from './shared';

export function ToplistsPage({ actions }: { actions: PageActions }) {
    const { t } = useTranslation();
    const toplists = usePageResource('toplists', fetchToplists);

    return (
        <div className={PAGE_CLASS}>
            <h1 className="text-2xl font-bold text-(--ne-text)">
                {t('view.netease_client.page_toplists')}
            </h1>
            <SectionBody
                status={toplists.status}
                error={toplists.error}
                isEmpty={toplists.data?.length === 0}
                emptyMessage={t('view.netease_client.empty_toplists')}
                skeleton={<CardGridSkeleton count={12} />}
                onRetry={toplists.reload}
                onLogin={actions.onLogin}
            >
                <ToplistCardGrid
                    toplists={toplists.data ?? []}
                    onOpen={actions.onOpenPlaylist}
                />
            </SectionBody>
        </div>
    );
}
