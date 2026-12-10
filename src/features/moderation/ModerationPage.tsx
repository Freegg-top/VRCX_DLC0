import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import {
    LoadingState,
    PageBody,
    PageScaffold
} from '@/components/layout/PageScaffold';

import { ModerationPageToolbar } from './components/ModerationPageToolbar';
import { ModerationEmptyState } from './components/ModerationViewParts';
import { ModerationVirtualList } from './components/ModerationVirtualList';
import { useModerationPageController } from './useModerationPageController';

/**
 * 玩家管理页（账号绑定页面）。
 *
 * 拉黑 / 静音名单是单账号数据（远端 `playerModerations` 必须以某个确定账号的
 * 身份拉取），聚合态没有「以谁的身份」这个答案 —— 整页不可用（门挡住，页面
 * 主体的 hooks 全部不跑），聚焦某个账号后显示该账号的名单。
 */
export function ModerationPage({
    embedded = false
}: { embedded?: boolean } = {}) {
    return (
        <AccountBoundPageGate>
            <ModerationPageContent embedded={embedded} />
        </AccountBoundPageGate>
    );
}

function ModerationPageContent({ embedded }: { embedded: boolean }) {
    const { t } = useTranslation();
    const location = useLocation();
    const { filters, listResetKey, rowsState, table } =
        useModerationPageController({
            refreshKey: location.key || location.pathname
        });
    const isLoading =
        rowsState.loadStatus === 'running' && rowsState.rows.length === 0;
    const isError =
        rowsState.loadStatus === 'error' && rowsState.rows.length === 0;

    return (
        <PageScaffold embedded={embedded}>
            <ModerationPageToolbar
                selectedTypes={filters.selectedTypes}
                onSelectedTypesChange={filters.setSelectedTypes}
                searchQuery={filters.searchQuery}
                onSearchQueryChange={filters.setSearchQuery}
                detail={rowsState.detail}
                currentUserId={rowsState.currentUserId}
                loadStatus={rowsState.loadStatus}
                onRefresh={rowsState.refresh}
                table={table}
            />

            <PageBody>
                {isLoading ? (
                    <LoadingState
                        label={t(
                            'view.moderation.loading.loading_the_moderation_snapshot'
                        )}
                    />
                ) : isError ? (
                    <ModerationEmptyState
                        title={t(
                            'view.moderation.error.moderation_snapshot_failed_to_load'
                        )}
                        description={
                            rowsState.detail ||
                            'The moderation request did not complete.'
                        }
                    />
                ) : (
                    <ModerationVirtualList
                        table={table}
                        resetKey={listResetKey}
                        emptyState={
                            <ModerationEmptyState
                                title={t(
                                    'view.moderation.empty.no_moderation_rows_match_the_current_filters'
                                )}
                                description={t(
                                    'view.moderation.label.broaden_the_type_filters_or_search_query_to_see_more_results'
                                )}
                            />
                        }
                    />
                )}
            </PageBody>
        </PageScaffold>
    );
}
