import { ExternalLinkIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { FriendRecord } from '@/domain/friends/types';

import { openExternalLink } from '../../platform';
import { resolveFriendLocationInfo } from '../friends/friendLocation';
import { FriendLocationLabel } from '../friends/FriendLocationLabel';
import type { ProfileDetailView } from './profileDetailView';

/** 后续波次会接上的写操作入口（本波次只读，不画假按钮）。 */
const FUTURE_ACTIONS = [
    'friends.detail_future_invite',
    'friends.detail_future_favorite',
    'friends.detail_future_memo',
    'friends.detail_future_log',
    'friends.detail_future_block'
] as const;

function DetailRow({ label, value }: { label: string; value: string }) {
    if (!value) {
        return null;
    }
    return (
        <div className="border-border flex min-h-11 items-center justify-between gap-4 border-b px-4 py-2 last:border-b-0">
            <span className="text-muted-foreground shrink-0 text-sm">
                {label}
            </span>
            <span className="min-w-0 truncate text-right text-sm">{value}</span>
        </div>
    );
}

function SectionCard({
    title,
    children
}: {
    title?: string;
    children: ReactNode;
}) {
    return (
        <section className="flex flex-col gap-2">
            {title ? (
                <h3 className="text-muted-foreground px-1 text-xs font-medium">
                    {title}
                </h3>
            ) : null}
            <div className="border-border bg-card overflow-hidden rounded-xl border">
                {children}
            </div>
        </section>
    );
}

/**
 * 「资料」页签：只读资料卡。
 *
 * 字段与第 1 波完全一致（状态 / 位置 / 平台 / 信任等级 / 好友编号 / 时间类 /
 * 年龄验证 / 允许复制形象 / 简介），写操作仍然只列落点、不画假按钮。
 *
 * `readOnly`（聚合态）：连「后续可接入的操作」这组落点也不列 —— 聚合视图是纯只读，
 * 不给任何会按账号执行的写入口。
 */
export function ProfileInfoTab({
    view,
    friend,
    readOnly = false
}: {
    view: ProfileDetailView;
    friend: FriendRecord | undefined;
    readOnly?: boolean;
}) {
    const { t } = useTranslation('mobile');
    const showLocation = friend
        ? resolveFriendLocationInfo(friend).kind !== 'none'
        : false;

    return (
        <div className="flex flex-col gap-4 px-4 py-3">
            <SectionCard>
                <DetailRow
                    label={t('friends.detail_status')}
                    value={view.statusLabel}
                />
                <DetailRow
                    label={t('friends.detail_status_message')}
                    value={view.statusMessage}
                />
                {friend && showLocation ? (
                    <div className="border-border flex min-h-11 items-center justify-between gap-4 border-b px-4 py-2 last:border-b-0">
                        <span className="text-muted-foreground shrink-0 text-sm">
                            {t('friends.detail_location')}
                        </span>
                        <span className="min-w-0 truncate text-right text-sm">
                            <FriendLocationLabel
                                friend={friend}
                                fallbackToTag
                            />
                        </span>
                    </div>
                ) : null}
                <DetailRow
                    label={t('friends.detail_platform')}
                    value={view.platform}
                />
            </SectionCard>

            <SectionCard>
                <DetailRow
                    label={t('friends.detail_trust_level')}
                    value={view.trustLevel}
                />
                <DetailRow
                    label={t('friends.detail_friend_number')}
                    value={view.friendNumber}
                />
                <DetailRow
                    label={t('friends.detail_date_joined')}
                    value={view.dateJoined}
                />
                <DetailRow
                    label={t('friends.detail_friend_duration')}
                    value={view.friendDuration}
                />
                <DetailRow
                    label={t('friends.detail_last_activity')}
                    value={view.lastActivity}
                />
                <DetailRow
                    label={t('friends.detail_last_login')}
                    value={view.lastLogin}
                />
                <DetailRow
                    label={t('friends.detail_last_mobile')}
                    value={view.lastMobile}
                />
                <DetailRow
                    label={t('friends.detail_age_verified')}
                    value={view.ageVerified}
                />
                <DetailRow
                    label={t('friends.detail_allow_avatar_copying')}
                    value={view.allowAvatarCopying}
                />
            </SectionCard>

            {view.bio || view.bioLinks.length ? (
                <SectionCard title={t('friends.detail_bio')}>
                    <div className="flex flex-col gap-2 px-4 py-3">
                        {view.bio ? (
                            <p className="text-sm leading-relaxed whitespace-pre-wrap">
                                {view.bio}
                            </p>
                        ) : null}
                        {view.bioLinks.map((link) => (
                            <button
                                key={link}
                                type="button"
                                onClick={() => void openExternalLink(link)}
                                className="text-primary flex min-h-11 w-full items-center gap-2 text-left text-sm"
                            >
                                <ExternalLinkIcon className="size-4 shrink-0" />
                                <span className="min-w-0 truncate">{link}</span>
                            </button>
                        ))}
                    </div>
                </SectionCard>
            ) : null}

            {readOnly ? (
                <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                    {t('friends.detail_readonly_note')}
                </p>
            ) : friend ? (
                <>
                    <SectionCard title={t('friends.detail_future_title')}>
                        {FUTURE_ACTIONS.map((labelKey) => (
                            <div
                                key={labelKey}
                                aria-disabled="true"
                                className="border-border flex min-h-11 items-center justify-between gap-3 border-b px-4 last:border-b-0"
                            >
                                <span className="text-muted-foreground min-w-0 truncate text-sm">
                                    {t(labelKey)}
                                </span>
                                <span className="border-border text-muted-foreground shrink-0 rounded-full border px-2 py-0.5 text-xs">
                                    {t('friends.detail_future_chip')}
                                </span>
                            </div>
                        ))}
                    </SectionCard>

                    <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                        {t('friends.detail_future_note')}
                    </p>
                </>
            ) : (
                <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                    {t('friends.detail_not_friend_note')}
                </p>
            )}
        </div>
    );
}
