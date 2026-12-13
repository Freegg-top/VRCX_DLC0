import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { VirtualRowList } from '../VirtualRowList';
import type { MobileFriendNetworkResultUser } from './friendNetworkModel';
import {
    FRIEND_NETWORK_ROW_HEIGHT,
    FriendNetworkResultRow
} from './FriendNetworkResultRow';

/** 云端分隔标题行高（px）。 */
export const FRIEND_NETWORK_DIVIDER_HEIGHT = 32;
/** 分页页脚行高（px）。 */
export const FRIEND_NETWORK_FOOTER_HEIGHT = 56;

type FriendNetworkListRow =
    | { kind: 'row'; key: string; user: MobileFriendNetworkResultUser }
    | { kind: 'divider'; key: string }
    | { kind: 'footer'; key: string };

/**
 * 查询结果区：汇总一行 + 云端来源说明 + 列表（官方行在前、云端预测行在后）。
 *
 * 桌面用表格分页（每页 N 条 + 上一页 / 下一页）；手机端按触屏口径改成
 * 「客户端分页 + 加载更多」（照 `FriendWorldsPage` 的 `visibleCount` 写法）。
 * 分页可能把两类行切到不同页：只在当前可见窗口里第一次出现云端行时插入分隔标题
 * （桌面同口径）。
 */
export function FriendNetworkResults({
    cloudLoading,
    cloudPredictionCount,
    hasMore,
    onShowMore,
    rows,
    selectedFriendName,
    totalCount
}: {
    cloudLoading: boolean;
    /** 本次查询里云端预测行的总数（0 = 没有云端来源）。 */
    cloudPredictionCount: number;
    hasMore: boolean;
    onShowMore: () => void;
    rows: readonly MobileFriendNetworkResultUser[];
    selectedFriendName: string;
    totalCount: number;
}) {
    const { t } = useTranslation('mobile');
    const hasCloudRows = cloudPredictionCount > 0;

    const listRows = useMemo<FriendNetworkListRow[]>(() => {
        const next: FriendNetworkListRow[] = [];
        let dividerInserted = false;
        for (const user of rows) {
            if (user.source === 'cloud' && !dividerInserted) {
                dividerInserted = true;
                next.push({ kind: 'divider', key: 'divider-cloud' });
            }
            next.push({ kind: 'row', key: user.userId, user });
        }
        if (rows.length) {
            next.push({ kind: 'footer', key: 'footer' });
        }
        return next;
    }, [rows]);

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-1 border-b px-3 py-2">
                <p className="text-sm">
                    {t(
                        hasCloudRows
                            ? 'friendnetwork.summary_cloud'
                            : 'friendnetwork.summary_local',
                        { name: selectedFriendName, total: totalCount }
                    )}
                </p>
                {hasCloudRows ? (
                    <p className="text-muted-foreground text-xs leading-relaxed">
                        {t('friendnetwork.cloud_predict_note')}
                    </p>
                ) : null}
                {cloudLoading && !hasCloudRows ? (
                    <p className="text-muted-foreground text-xs leading-relaxed">
                        {t('friendnetwork.cloud_loading')}
                    </p>
                ) : null}
            </div>

            <VirtualRowList
                rows={listRows}
                getRowHeight={(item) =>
                    item.kind === 'row'
                        ? FRIEND_NETWORK_ROW_HEIGHT
                        : item.kind === 'divider'
                          ? FRIEND_NETWORK_DIVIDER_HEIGHT
                          : FRIEND_NETWORK_FOOTER_HEIGHT
                }
                getRowKey={(item) => item.key}
                ariaLabel={t('friendnetwork.list_title')}
                renderRow={(item) => {
                    if (item.kind === 'row') {
                        return <FriendNetworkResultRow user={item.user} />;
                    }
                    if (item.kind === 'divider') {
                        return (
                            <p className="text-muted-foreground flex h-full items-center px-4 text-xs font-medium">
                                {t('friendnetwork.cloud_predict_badge')}
                            </p>
                        );
                    }
                    return (
                        <div className="flex h-full items-center justify-center px-4">
                            {hasMore ? (
                                <button
                                    type="button"
                                    onClick={onShowMore}
                                    className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                >
                                    {t('friendnetwork.show_more')}
                                </button>
                            ) : (
                                <span className="text-muted-foreground text-xs">
                                    {t('friendnetwork.all_loaded')}
                                </span>
                            )}
                        </div>
                    );
                }}
                emptyState={
                    <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                        <p className="text-sm">{t('friendnetwork.empty')}</p>
                        <p className="text-xs leading-relaxed">
                            {t('friendnetwork.empty_hint')}
                        </p>
                    </div>
                }
            />
        </div>
    );
}
