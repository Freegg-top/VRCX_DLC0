import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { isUserId } from '@/shared/constants/vrchatIds';
import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import { useRuntimeStore } from '@/state/runtimeStore';

import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import { copyMobileText } from '../components/worlddetail/mobileClipboard';
import { useMobileWorldDetailOwner } from '../components/worlddetail/useMobileWorldDetailOwner';
import { WorldDetailHeader } from '../components/worlddetail/WorldDetailHeader';
import { WorldDetailInfoSections } from '../components/worlddetail/WorldDetailInfoSections';
import {
    buildMobileActiveInstanceRows,
    buildMobileInstanceRows,
    instanceDetailTargets,
    mobileInstanceRoutePath,
    mobileWorldUrl,
    worldInstanceEntries
} from '../components/worlddetail/worldDetailModel';
import {
    CopyTextSheet,
    WorldActionStatus,
    WorldErrorState,
    WorldHostUnavailable,
    WorldLoading,
    WorldMemoCard,
    WorldNoticeState
} from '../components/worlddetail/WorldDetailParts';
import { WorldInstanceList } from '../components/worlddetail/WorldInstanceList';
import { openExternalLink } from '../platform';
import {
    loadMobileActiveInstances,
    loadMobileWorldDetail,
    refreshMobileWorldDetail,
    requestMobileWorldInstanceDetails,
    resetMobileWorldDetail,
    saveMobileWorldMemo,
    setMobileWorldInstanceSource,
    showMoreMobileWorldInstances
} from '../runtime/mobileWorldDetailController';
import { useMobileWorldDetailStore } from '../state/mobileWorldDetailStore';

/**
 * 世界详情页（推入页，路由 `/worlds/:worldId`）。
 *
 * 桌面是「世界弹窗」（左栏概览 + 右栏页签）。手机端合成单列：
 * - 头部：图片 / 名称 / 作者 / 标签 / 统计 / 热度 / 描述 / 世界 ID 与链接（刷新在右上）；
 * - 本地备注（读 / 改 / 存 / 清空）；
 * - 版本与发布、支持平台、标签与限制；
 * - 该世界的房间列表（「世界内房间」/「活跃房间」两个来源，客户端分页 + 加载更多，
 *   点行进房间详情）。
 *
 * 账号范围：聚合态整页锁定（外壳已锁，这里再兜一道且不发命令）；读命令本身没有
 * owner 形参（桌面同口径），「活跃房间」按聚焦账号身份取。
 */
export function WorldDetailPage() {
    const { t } = useTranslation('mobile');
    const { worldId } = useParams();
    const navigate = useNavigate();
    const { owner } = useMobileWorldDetailOwner();
    const normalizedWorldId = (worldId ?? '').trim();

    const {
        status,
        error,
        notFound,
        world,
        refreshing,
        instanceSource,
        instancesStatus,
        instancesError,
        activeInstanceRows,
        instanceDetailsByLocation,
        instancesVisibleCount,
        memo,
        memoStatus,
        action
    } = useMobileWorldDetailStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            notFound: state.notFound,
            world: state.world,
            refreshing: state.refreshing,
            instanceSource: state.instanceSource,
            instancesStatus: state.instancesStatus,
            instancesError: state.instancesError,
            activeInstanceRows: state.activeInstanceRows,
            instanceDetailsByLocation: state.instanceDetailsByLocation,
            instancesVisibleCount: state.instancesVisibleCount,
            memo: state.memo,
            memoStatus: state.memoStatus,
            action: state.action
        }))
    );

    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const currentLocation = useRuntimeStore((state) =>
        state.gameState.isGameRunning ? state.gameState.currentLocation : ''
    );

    const [copySheet, setCopySheet] = useState<{
        label: string;
        text: string;
    } | null>(null);

    // 进页面 / 换世界 / 换聚焦账号：整页重取。
    useEffect(() => {
        if (owner.locked || !normalizedWorldId) {
            return;
        }
        void loadMobileWorldDetail(normalizedWorldId);
    }, [normalizedWorldId, owner.locked, owner.ownerUserId]);

    // 聚合态：清掉上一个视角留下的镜像（绝不显示别的账号的数据）。
    useEffect(() => {
        if (owner.locked) {
            resetMobileWorldDetail();
        }
    }, [owner.locked]);

    const worldRows = useMemo(
        () =>
            world
                ? buildMobileInstanceRows({
                      worldId: world.id,
                      worldCapacity: world.capacity,
                      worldName: world.name,
                      worldDescription: world.description,
                      entries: worldInstanceEntries(world),
                      detailsByLocation: instanceDetailsByLocation,
                      currentLocation
                  })
                : [],
        [currentLocation, instanceDetailsByLocation, world]
    );

    const activeRows = useMemo(
        () =>
            buildMobileActiveInstanceRows({
                rawRows: activeInstanceRows,
                worldId: world?.id || normalizedWorldId,
                worldCapacity: world?.capacity ?? null,
                currentLocation
            }),
        [activeInstanceRows, currentLocation, normalizedWorldId, world]
    );

    const rows = instanceSource === 'world' ? worldRows : activeRows;

    // 只给渲染窗口里的房间补详情（已补过 / 在途的不重复发）。
    useEffect(() => {
        if (instanceSource !== 'world') {
            return;
        }
        requestMobileWorldInstanceDetails(
            instanceDetailTargets(worldRows.slice(0, instancesVisibleCount))
        );
    }, [instanceSource, instancesVisibleCount, worldRows]);

    const copyText = useCallback(
        async (label: string, text: string) => {
            if (!text) {
                return;
            }
            const copied = await copyMobileText(text);
            if (copied) {
                useMobileWorldDetailStore.getState().setAction({
                    running: null,
                    successKey: null,
                    successText: t('worlddetail.copied', { value: label }),
                    errorKey: null,
                    error: null
                });
                return;
            }
            // 剪贴板不可用：把文本显示出来供长按复制。
            useMobileWorldDetailStore.getState().setAction({
                running: null,
                successKey: null,
                successText: null,
                errorKey: null,
                error: null
            });
            setCopySheet({ label, text });
        },
        [t]
    );

    if (owner.locked) {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                <WorldNoticeState
                    titleKey="worlddetail.aggregate_locked"
                    hintKey="worlddetail.aggregate_locked_hint"
                />
            </div>
        );
    }

    if (!normalizedWorldId) {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                <WorldNoticeState
                    titleKey="worlddetail.missing_world_id"
                    hintKey="worlddetail.missing_world_id_hint"
                />
            </div>
        );
    }

    if (status === 'host-unavailable') {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                <WorldHostUnavailable />
            </div>
        );
    }

    if (!world) {
        if (status === 'error') {
            return (
                <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                    {notFound ? (
                        <WorldNoticeState
                            titleKey="worlddetail.world_not_found"
                            hintKey="worlddetail.world_not_found_hint"
                        />
                    ) : (
                        <WorldErrorState
                            messageKey="worlddetail.load_world_failed"
                            error={error}
                            onRetry={() =>
                                void loadMobileWorldDetail(normalizedWorldId)
                            }
                        />
                    )}
                </div>
            );
        }
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                <WorldLoading labelKey="worlddetail.loading_world" />
            </div>
        );
    }

    const imageUrl = convertFileUrlToImageUrl(
        world.imageUrl || world.thumbnailImageUrl,
        512,
        endpoint || null
    );
    const worldUrl = mobileWorldUrl(world.id);

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col pb-6">
            {status === 'error' ? (
                <div className="border-border shrink-0 border-b px-4 py-2">
                    <SettingsFailure
                        message={t('worlddetail.load_world_failed')}
                        detail={error}
                    />
                </div>
            ) : null}

            <WorldActionStatus
                running={action.running}
                successKey={action.successKey}
                successText={action.successText}
                errorKey={action.errorKey}
                error={action.error}
            />

            <WorldDetailHeader
                world={world}
                imageUrl={imageUrl}
                worldUrl={worldUrl}
                refreshing={refreshing}
                onRefresh={() => void refreshMobileWorldDetail()}
                onCopyWorldName={() =>
                    void copyText(t('worlddetail.world_name'), world.name)
                }
                onCopyWorldId={() =>
                    void copyText(t('worlddetail.world_id'), world.id)
                }
                onCopyWorldUrl={() =>
                    void copyText(t('worlddetail.world_url'), worldUrl)
                }
                onOpenWorldPage={() => void openExternalLink(worldUrl)}
                onOpenAuthor={() => {
                    if (isUserId(world.authorId)) {
                        navigate(`/friend/${world.authorId}`);
                    }
                }}
            />

            <div className="px-4 pb-3">
                <WorldMemoCard
                    memo={memo}
                    loading={memoStatus === 'loading'}
                    saving={action.running === 'memo'}
                    onSave={(next) => void saveMobileWorldMemo(next)}
                />
            </div>

            <WorldDetailInfoSections
                world={world}
                onOpenPreview={(url) => void openExternalLink(url)}
            />

            <WorldInstanceList
                source={instanceSource}
                onSourceChange={setMobileWorldInstanceSource}
                rows={rows}
                visibleCount={instancesVisibleCount}
                onShowMore={showMoreMobileWorldInstances}
                onOpenInstance={(location) =>
                    navigate(mobileInstanceRoutePath(location))
                }
                activeStatus={instancesStatus}
                activeError={instancesError}
                onRetryActive={() => void loadMobileActiveInstances()}
                onRefreshActive={() => void loadMobileActiveInstances()}
                refreshingActive={instancesStatus === 'loading'}
            />

            <CopyTextSheet
                text={copySheet?.text ?? ''}
                label={copySheet?.label ?? ''}
                open={Boolean(copySheet)}
                onClose={() => setCopySheet(null)}
            />
        </div>
    );
}
