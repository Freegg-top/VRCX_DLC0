import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import { useRuntimeStore } from '@/state/runtimeStore';

import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import {
    InstanceActionBar,
    InstanceDetailFacts,
    InstanceDetailHeader,
    InstanceInvalidLocation,
    InstanceShortNamePending,
    type MobileCopyRequest
} from '../components/worlddetail/InstanceDetailParts';
import { copyMobileText } from '../components/worlddetail/mobileClipboard';
import { useMobileWorldDetailOwner } from '../components/worlddetail/useMobileWorldDetailOwner';
import {
    isConcreteInstanceLocation,
    mobileWorldRoutePath
} from '../components/worlddetail/worldDetailModel';
import {
    CopyTextSheet,
    WorldActionStatus,
    WorldConfirmSheet,
    WorldErrorState,
    WorldHostUnavailable,
    WorldLoading,
    WorldNoticeState
} from '../components/worlddetail/WorldDetailParts';
import { openExternalLink } from '../platform';
import {
    loadMobileInstanceDetail,
    refreshMobileInstanceDetail,
    resetMobileInstanceDetail,
    selfInviteMobileInstance
} from '../runtime/mobileInstanceDetailController';
import { useMobileInstanceDetailStore } from '../state/mobileInstanceDetailStore';

/**
 * 房间（实例）详情页（推入页，路由 `/instance?location=<encodeURIComponent(location)>`）。
 *
 * 桌面没有独立的房间弹窗：房间信息散在世界弹窗的房间行、实例动作条与启动弹窗里。
 * 手机端合成一个页面：
 * - 头部：世界缩略图 + 世界名（点回世界详情）+ 房间标题 + 访问类型 / 区域 / 状态标签 + 刷新；
 * - 自我邀请（先二次确认，再发 `app__vrchat_instance_self_invite`；成功 / 失败就地反馈）；
 * - 房间信息：占用 / 容量 / 创建者 / 群组 / 位置 / 短名 / 启动链接 / 短链接 / 排队 / 平台…；
 * - 复制位置 / 短名 / 链接：写剪贴板失败时弹出「长按复制」兜底。
 *
 * 账号范围：聚合态整页锁定且不发命令；自我邀请按 `owner.actingUserId` 传身份。
 */
export function InstanceDetailPage() {
    const { t } = useTranslation('mobile');
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { owner, displayName } = useMobileWorldDetailOwner();
    const location = (searchParams.get('location') ?? '').trim();

    const { status, error, detail, refreshing, shortNameStatus, action } =
        useMobileInstanceDetailStore(
            useShallow((state) => ({
                status: state.status,
                error: state.error,
                detail: state.detail,
                refreshing: state.refreshing,
                shortNameStatus: state.shortNameStatus,
                action: state.action
            }))
        );

    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [copySheet, setCopySheet] = useState<MobileCopyRequest | null>(null);

    useEffect(() => {
        if (owner.locked || !location) {
            return;
        }
        void loadMobileInstanceDetail(location);
    }, [location, owner.locked, owner.ownerUserId]);

    useEffect(() => {
        if (owner.locked) {
            resetMobileInstanceDetail();
        }
    }, [owner.locked]);

    const copy = useCallback(
        async (request: MobileCopyRequest) => {
            if (!request.text) {
                return;
            }
            const copied = await copyMobileText(request.text);
            const store = useMobileInstanceDetailStore.getState();
            if (copied) {
                store.setAction({
                    running: null,
                    successKey: null,
                    successText: t('worlddetail.copied', {
                        value: request.label
                    }),
                    errorKey: null,
                    error: null
                });
                return;
            }
            store.setAction({
                running: null,
                successKey: null,
                successText: null,
                errorKey: null,
                error: null
            });
            setCopySheet(request);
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

    if (!location) {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                <WorldNoticeState
                    titleKey="worlddetail.missing_location"
                    hintKey="worlddetail.missing_location_hint"
                />
            </div>
        );
    }

    if (status === 'invalid' || !isConcreteInstanceLocation(location)) {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                <InstanceInvalidLocation />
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

    if (!detail) {
        if (status === 'error') {
            return (
                <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                    <WorldErrorState
                        messageKey="worlddetail.load_instance_failed"
                        error={error}
                        onRetry={() => void loadMobileInstanceDetail(location)}
                    />
                </div>
            );
        }
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                <WorldLoading labelKey="worlddetail.loading_instance" />
            </div>
        );
    }

    const imageUrl = convertFileUrlToImageUrl(
        detail.worldThumbnailUrl,
        256,
        endpoint || null
    );
    const openWorld = () => {
        const path = mobileWorldRoutePath(detail.worldId);
        if (path) {
            navigate(path);
        }
    };

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col pb-6">
            {status === 'error' ? (
                <div className="border-border shrink-0 border-b px-4 py-2">
                    <SettingsFailure
                        message={t('worlddetail.load_instance_failed')}
                        detail={error}
                    />
                </div>
            ) : null}

            <WorldActionStatus
                running={action.running}
                runningKey={
                    action.running === 'self-invite'
                        ? 'worlddetail.self_invite_sending'
                        : undefined
                }
                successKey={action.successKey}
                successText={action.successText}
                errorKey={action.errorKey}
                error={action.error}
            />

            <InstanceDetailHeader
                detail={detail}
                imageUrl={imageUrl}
                refreshing={refreshing}
                onRefresh={() => void refreshMobileInstanceDetail()}
                onOpenWorld={openWorld}
            />

            <InstanceShortNamePending status={shortNameStatus} />

            <InstanceActionBar
                busy={action.running === 'self-invite'}
                disabled={!isConcreteInstanceLocation(detail.tag)}
                onSelfInvite={() => setConfirmOpen(true)}
            />

            <InstanceDetailFacts
                detail={detail}
                onCopy={(request) => void copy(request)}
                onOpenExternal={(url) => void openExternalLink(url)}
                onOpenWorld={openWorld}
            />

            <WorldConfirmSheet
                open={confirmOpen}
                title={t('worlddetail.self_invite_confirm_title')}
                description={t('worlddetail.self_invite_confirm_description', {
                    account:
                        displayName ||
                        owner.ownerUserId ||
                        t('worlddetail.instance_unknown')
                })}
                confirmLabel={t('worlddetail.self_invite_confirm')}
                busy={action.running === 'self-invite'}
                onConfirm={() => {
                    setConfirmOpen(false);
                    void selfInviteMobileInstance();
                }}
                onClose={() => setConfirmOpen(false)}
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
