import {
    BanIcon,
    EyeOffIcon,
    HandIcon,
    MessageSquareXIcon,
    ScanEyeIcon,
    SendIcon,
    UserCheckIcon,
    UserPlusIcon,
    VolumeXIcon,
    type LucideIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { UserRelationshipBadgeKey } from '../userRelationshipBadges';

/**
 * 语义分组：只靠字体颜色区分，没有徽标框。
 * - quiet：好友 / 已关注（弱化灰，与上一轮属性排的弱化口径一致）
 * - notice：需要留意的状态（好友请求 / 头像隐藏 / 关闭交互 / 聊天框静音）
 * - negative：负面状态（已拉黑 / 已静音）
 */
type RelationshipTone = 'quiet' | 'notice' | 'negative';

const BADGE_META: Record<
    UserRelationshipBadgeKey,
    {
        icon: LucideIcon;
        labelKey: string;
        tone: RelationshipTone;
    }
> = {
    friend: {
        icon: UserCheckIcon,
        labelKey: 'dialog.user.relationship.friend',
        tone: 'quiet'
    },
    'request-received': {
        icon: UserPlusIcon,
        labelKey: 'dialog.user.relationship.request_received',
        tone: 'notice'
    },
    'request-sent': {
        icon: SendIcon,
        labelKey: 'dialog.user.relationship.request_sent',
        tone: 'notice'
    },
    watched: {
        icon: ScanEyeIcon,
        labelKey: 'dialog.user.relationship.watched',
        tone: 'quiet'
    },
    blocked: {
        icon: BanIcon,
        labelKey: 'dialog.user.error.blocked',
        tone: 'negative'
    },
    muted: {
        icon: VolumeXIcon,
        labelKey: 'dialog.user.label.muted',
        tone: 'negative'
    },
    'avatar-hidden': {
        icon: EyeOffIcon,
        labelKey: 'dialog.user.relationship.avatar_hidden',
        tone: 'notice'
    },
    'interaction-off': {
        icon: HandIcon,
        labelKey: 'dialog.user.relationship.interaction_off',
        tone: 'notice'
    },
    'chatbox-muted': {
        icon: MessageSquareXIcon,
        labelKey: 'dialog.user.relationship.chatbox_muted',
        tone: 'notice'
    }
};

const TONE_CLASS_NAME: Record<RelationshipTone, string> = {
    quiet: 'text-muted-foreground',
    notice: 'text-amber-400',
    negative: 'text-destructive'
};

export function UserRelationshipBadges({
    badges
}: {
    badges: readonly UserRelationshipBadgeKey[];
}) {
    const { t } = useTranslation();
    return badges.map((key) => {
        const { icon: Icon, labelKey, tone } = BADGE_META[key];
        return (
            <span
                key={key}
                data-relationship-badge={key}
                className={cn(
                    // 图标占位与资料头其它行（状态圆点 / 属性排 / 曾用名 / 语言）一致：
                    // 16px 图标槽 + 8px 间距，文字左边界对齐。
                    'inline-flex min-w-0 cursor-default items-center gap-2 text-xs',
                    TONE_CLASS_NAME[tone]
                )}
            >
                <span className="flex size-4 shrink-0 items-center justify-center">
                    <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                </span>
                {t(labelKey)}
            </span>
        );
    });
}
