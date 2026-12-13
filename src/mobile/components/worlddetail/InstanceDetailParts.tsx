import type { TFunction } from 'i18next';
import {
    ChevronRightIcon,
    GlobeIcon,
    Loader2Icon,
    MailIcon,
    RefreshCwIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    mobileAccessTypeLabelKey,
    mobileInstanceLaunchUrl,
    mobileInstanceShortUrl,
    mobileRegionLabelKey,
    type MobileInstanceDetail
} from './worldDetailModel';
import { WorldChip, WorldFactRow, WorldSectionCard } from './WorldDetailParts';

/** 复制请求（页面负责真正写剪贴板，失败时弹出「长按复制」兜底）。 */
export type MobileCopyRequest = {
    label: string;
    text: string;
};

function accessTypeLabel(detail: MobileInstanceDetail, t: TFunction<'mobile'>) {
    const key = mobileAccessTypeLabelKey(detail.accessTypeName);
    return key
        ? t(key)
        : detail.accessTypeName || t('worlddetail.instance_unknown');
}

function regionLabel(detail: MobileInstanceDetail, t: TFunction<'mobile'>) {
    const key = mobileRegionLabelKey(detail.region);
    return key ? t(key) : detail.region;
}

function instanceTitle(detail: MobileInstanceDetail, t: TFunction<'mobile'>) {
    if (detail.displayName) {
        return detail.displayName;
    }
    if (detail.instanceName) {
        return detail.instanceName;
    }
    return detail.instanceId.split('~')[0] || t('worlddetail.instance_unknown');
}

/**
 * 房间详情页头部：世界缩略图 + 世界名（点进世界详情）+ 房间标题 + 状态标签 + 刷新。
 *
 * 桌面启动弹窗的头部是「世界名 · 访问类型」；这里把世界做成可点的行，
 * 对应「房间详情里可跳回世界详情」。
 */
export function InstanceDetailHeader({
    detail,
    imageUrl,
    refreshing,
    onRefresh,
    onOpenWorld
}: {
    detail: MobileInstanceDetail;
    imageUrl: string;
    refreshing: boolean;
    onRefresh: () => void;
    onOpenWorld: () => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="flex flex-col gap-3 px-4 py-3">
            <div className="flex items-start gap-3">
                <button
                    type="button"
                    aria-label={t('worlddetail.instance_open_world')}
                    disabled={!detail.worldId}
                    onClick={onOpenWorld}
                    className="bg-muted border-border mobile-pressable flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border disabled:pointer-events-none"
                >
                    {imageUrl ? (
                        <img
                            src={imageUrl}
                            alt=""
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            decoding="async"
                            className="size-full object-cover"
                        />
                    ) : (
                        <GlobeIcon className="text-muted-foreground size-7" />
                    )}
                </button>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                        <h1 className="min-w-0 text-lg leading-tight font-semibold break-words">
                            {instanceTitle(detail, t)}
                        </h1>
                        <button
                            type="button"
                            aria-label={t('worlddetail.refresh')}
                            disabled={refreshing}
                            onClick={onRefresh}
                            className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                        >
                            {refreshing ? (
                                <Loader2Icon className="size-5 animate-spin" />
                            ) : (
                                <RefreshCwIcon className="size-5" />
                            )}
                        </button>
                    </div>
                    {detail.worldName ? (
                        <button
                            type="button"
                            aria-label={t('worlddetail.instance_open_world')}
                            onClick={onOpenWorld}
                            className="text-muted-foreground mobile-pressable flex min-h-11 max-w-full items-center gap-1 self-start text-left text-sm"
                        >
                            <span className="truncate">{detail.worldName}</span>
                            <ChevronRightIcon className="size-4 shrink-0" />
                        </button>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5">
                        <WorldChip>{accessTypeLabel(detail, t)}</WorldChip>
                        {detail.region ? (
                            <WorldChip>{regionLabel(detail, t)}</WorldChip>
                        ) : null}
                        {detail.isClosed ? (
                            <WorldChip>
                                {t('worlddetail.instance_closed')}
                            </WorldChip>
                        ) : null}
                        {detail.ageGate ? (
                            <WorldChip>
                                {t('worlddetail.instance_age_gate')}
                            </WorldChip>
                        ) : null}
                        {detail.queueEnabled ? (
                            <WorldChip>
                                {t('worlddetail.instance_queue_enabled')}
                            </WorldChip>
                        ) : null}
                    </div>
                </div>
            </div>
        </div>
    );
}

/** 房间动作条：自我邀请（必须先过二次确认，由页面负责）。 */
export function InstanceActionBar({
    busy,
    disabled,
    onSelfInvite
}: {
    busy: boolean;
    disabled: boolean;
    onSelfInvite: () => void;
}) {
    const { t } = useTranslation('mobile');
    return (
        <div className="flex flex-col gap-2 px-4 pb-3">
            <button
                type="button"
                disabled={disabled || busy}
                onClick={onSelfInvite}
                className="mobile-pressable bg-primary text-primary-foreground flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-medium disabled:opacity-50"
            >
                {busy ? (
                    <Loader2Icon className="size-4 animate-spin" />
                ) : (
                    <MailIcon className="size-4" />
                )}
                {t('worlddetail.self_invite')}
            </button>
        </div>
    );
}

function CopyRow({
    label,
    value,
    actionLabel,
    onCopy
}: {
    label: string;
    value: string;
    actionLabel: string;
    onCopy: () => void;
}) {
    if (!value) {
        return null;
    }
    return (
        <button
            type="button"
            aria-label={actionLabel}
            onClick={onCopy}
            className="mobile-pressable border-border flex min-h-12 w-full items-start justify-between gap-3 border-b px-4 py-2.5 text-left last:border-b-0"
        >
            <span className="text-muted-foreground shrink-0 text-sm">
                {label}
            </span>
            <span className="min-w-0 text-right text-sm break-all">
                {value}
            </span>
        </button>
    );
}

/**
 * 房间信息卡片（桌面：世界弹窗的房间行 + `useInstanceActionBarController` +
 * 启动弹窗的复制菜单）。
 *
 * 复制项照桌面启动弹窗的「更多复制选项」：位置（实例 ID）/ VRChat 启动链接 /
 * 短名短链接；「分享链接」（VRCX 深链）在手机上不成立，不提供。
 */
export function InstanceDetailFacts({
    detail,
    onCopy,
    onOpenExternal,
    onOpenWorld
}: {
    detail: MobileInstanceDetail;
    onCopy: (request: MobileCopyRequest) => void;
    onOpenExternal: (url: string) => void;
    onOpenWorld: () => void;
}) {
    const { t } = useTranslation('mobile');
    const launchUrl = mobileInstanceLaunchUrl(
        detail.tag,
        detail.shortName || detail.secureName
    );
    const shortUrl = mobileInstanceShortUrl(detail.shortName);
    const occupancy =
        detail.occupants === null
            ? ''
            : detail.capacity
              ? t('worlddetail.instance_occupancy', {
                    count: detail.occupants,
                    capacity: detail.capacity
                })
              : t('worlddetail.instance_occupancy_unknown_capacity', {
                    count: detail.occupants
                });
    const queueText = detail.queueEnabled
        ? detail.queueSize
            ? t('worlddetail.instance_queue_size', {
                  count: detail.queueSize
              })
            : t('worlddetail.instance_queue_enabled')
        : '';

    return (
        <div className="flex flex-col gap-3 px-4 pb-6">
            {detail.description ? (
                <WorldSectionCard title={t('worlddetail.instance_description')}>
                    <p className="max-h-40 overflow-auto px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap">
                        {detail.description}
                    </p>
                </WorldSectionCard>
            ) : null}

            <WorldSectionCard>
                <WorldFactRow
                    label={t('worlddetail.instance_world')}
                    value={detail.worldName || detail.worldId}
                />
                <WorldFactRow
                    label={t('worlddetail.instance_access_type')}
                    value={accessTypeLabel(detail, t)}
                />
                <WorldFactRow
                    label={t('worlddetail.instance_region')}
                    value={detail.region ? regionLabel(detail, t) : ''}
                />
                <WorldFactRow
                    label={t('worlddetail.instance_occupancy_label')}
                    value={occupancy}
                />
                <WorldFactRow
                    label={t('worlddetail.instance_capacity_label')}
                    value={
                        detail.capacity === null ? '' : String(detail.capacity)
                    }
                />
                <WorldFactRow
                    label={t('worlddetail.instance_creator')}
                    value={
                        detail.creatorUserId
                            ? detail.creatorUserName || detail.creatorUserId
                            : ''
                    }
                />
                {detail.creatorGroupId ? (
                    <WorldFactRow
                        label={t('worlddetail.instance_group')}
                        value={detail.creatorGroupName || detail.creatorGroupId}
                    />
                ) : null}
                <WorldFactRow
                    label={t('worlddetail.instance_closed_at')}
                    value={detail.closedAt}
                />
                <WorldFactRow
                    label={t('worlddetail.instance_queue')}
                    value={queueText}
                />
                <WorldFactRow
                    label={t('worlddetail.instance_game_version')}
                    value={detail.gameServerVersion}
                />
                {detail.platforms.length ? (
                    <WorldFactRow label={t('worlddetail.instance_platforms')}>
                        <span className="flex min-w-0 flex-wrap justify-end gap-1.5">
                            {detail.platforms.map((platform) => (
                                <WorldChip key={platform}>{platform}</WorldChip>
                            ))}
                        </span>
                    </WorldFactRow>
                ) : null}
                {detail.languages.length ? (
                    <WorldFactRow label={t('worlddetail.instance_languages')}>
                        <span className="flex min-w-0 flex-wrap justify-end gap-1.5">
                            {detail.languages.map((language) => (
                                <WorldChip key={language}>{language}</WorldChip>
                            ))}
                        </span>
                    </WorldFactRow>
                ) : null}
                {detail.tags.length ? (
                    <WorldFactRow label={t('worlddetail.instance_tags')}>
                        <span className="flex min-w-0 flex-wrap justify-end gap-1.5">
                            {detail.tags.map((tag) => (
                                <WorldChip key={tag}>{tag}</WorldChip>
                            ))}
                        </span>
                    </WorldFactRow>
                ) : null}
            </WorldSectionCard>

            <WorldSectionCard>
                <CopyRow
                    label={t('worlddetail.instance_location')}
                    value={detail.location}
                    actionLabel={t('worlddetail.copy_location')}
                    onCopy={() =>
                        onCopy({
                            label: t('worlddetail.instance_location'),
                            text: detail.location
                        })
                    }
                />
                {detail.shortName ? (
                    <CopyRow
                        label={t('worlddetail.instance_short_name')}
                        value={detail.shortName}
                        actionLabel={t('worlddetail.copy_short_name')}
                        onCopy={() =>
                            onCopy({
                                label: t('worlddetail.instance_short_name'),
                                text: detail.shortName
                            })
                        }
                    />
                ) : null}
                <CopyRow
                    label={t('worlddetail.instance_launch_url')}
                    value={launchUrl}
                    actionLabel={t('worlddetail.copy_launch_url')}
                    onCopy={() =>
                        onCopy({
                            label: t('worlddetail.instance_launch_url'),
                            text: launchUrl
                        })
                    }
                />
                <CopyRow
                    label={t('worlddetail.instance_short_url')}
                    value={shortUrl}
                    actionLabel={t('worlddetail.copy_short_url')}
                    onCopy={() =>
                        onCopy({
                            label: t('worlddetail.instance_short_url'),
                            text: shortUrl
                        })
                    }
                />
                {launchUrl ? (
                    <button
                        type="button"
                        onClick={() => onOpenExternal(launchUrl)}
                        className="mobile-pressable border-border flex min-h-12 w-full items-center justify-between gap-3 border-b px-4 py-2.5 text-left last:border-b-0"
                    >
                        <span className="text-muted-foreground shrink-0 text-sm">
                            {t('worlddetail.open_external')}
                        </span>
                        <span className="flex min-w-0 items-center gap-1 text-sm">
                            {t('worlddetail.open_external')}
                            <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
                        </span>
                    </button>
                ) : null}
                {detail.worldId ? (
                    <button
                        type="button"
                        onClick={onOpenWorld}
                        className="mobile-pressable border-border flex min-h-12 w-full items-center justify-between gap-3 border-b px-4 py-2.5 text-left last:border-b-0"
                    >
                        <span className="text-muted-foreground shrink-0 text-sm">
                            {t('worlddetail.instance_world')}
                        </span>
                        <span className="flex min-w-0 items-center gap-1 text-sm">
                            {t('worlddetail.instance_open_world')}
                            <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
                        </span>
                    </button>
                ) : null}
            </WorldSectionCard>
        </div>
    );
}

/** 短名补拉中的提示（桌面启动弹窗的 `loading` 态）。 */
export function InstanceShortNamePending({
    status
}: {
    status: 'idle' | 'loading' | 'ready' | 'error';
}) {
    const { t } = useTranslation('mobile');
    if (status !== 'loading') {
        return null;
    }
    return (
        <p className="text-muted-foreground flex items-center gap-2 px-4 pb-2 text-xs">
            <Loader2Icon className="size-3.5 animate-spin" />
            {t('worlddetail.short_name_loading')}
        </p>
    );
}

/** 房间详情页的空态提示（位置不是具体房间）。 */
export function InstanceInvalidLocation() {
    const { t } = useTranslation('mobile');
    return (
        <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <GlobeIcon className="size-7" />
            <h2 className="text-foreground text-base font-semibold">
                {t('worlddetail.invalid_location')}
            </h2>
            <p className="max-w-sm text-sm leading-relaxed">
                {t('worlddetail.invalid_location_hint')}
            </p>
        </div>
    );
}
