import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileAvatar } from '../MobileAvatar';
import {
    formatGroupCode,
    type MobileMyGroupMembershipKind,
    type MobileMyGroupMembershipRow
} from './myGroupsModel';

export type MyGroupMembershipAction =
    | 'accept'
    | 'decline'
    | 'block'
    | 'cancel'
    | 'unblock';

type MembershipActionButton = {
    action: MyGroupMembershipAction;
    labelKey: string;
    tone: 'primary' | 'outline' | 'destructive';
};

const ACTIONS_BY_KIND: Record<
    MobileMyGroupMembershipKind,
    MembershipActionButton[]
> = {
    invited: [
        { action: 'accept', labelKey: 'groups.accept_invite', tone: 'primary' },
        {
            action: 'decline',
            labelKey: 'groups.decline_invite',
            tone: 'outline'
        },
        { action: 'block', labelKey: 'groups.block', tone: 'destructive' }
    ],
    requested: [
        {
            action: 'cancel',
            labelKey: 'groups.cancel_request',
            tone: 'outline'
        }
    ],
    blocked: [
        { action: 'unblock', labelKey: 'groups.unblock', tone: 'outline' }
    ]
};

const TONE_CLASS_NAMES: Record<MembershipActionButton['tone'], string> = {
    primary: 'border-primary bg-primary text-primary-foreground border',
    outline: 'border-border text-foreground border',
    destructive: 'border-destructive text-destructive border'
};

/**
 * 成员名单的一行（受邀 / 申请中 / 已屏蔽）。
 *
 * 桌面是「卡片 + 一排按钮」，手机上信息行整块可点进群组详情，按钮按触屏尺寸
 * （≥ 44px）排在下方；按钮组合照桌面 `membershipActions`。
 */
export function MyGroupMembershipRow({
    row,
    busy,
    disabled,
    onOpen,
    onAction
}: {
    row: MobileMyGroupMembershipRow;
    /** 这一行正在执行动作。 */
    busy: boolean;
    /** 任何一行正在执行动作（防重复点击）。 */
    disabled: boolean;
    onOpen: (groupId: string) => void;
    onAction: (
        action: MyGroupMembershipAction,
        row: MobileMyGroupMembershipRow
    ) => void;
}) {
    const { t } = useTranslation('mobile');
    const code = formatGroupCode(row);
    const meta = [code, t('groups.members', { count: row.memberCount })]
        .filter(Boolean)
        .join(' · ');

    return (
        <div className="flex h-full w-full flex-col justify-center gap-2 px-3 py-2">
            <button
                type="button"
                onClick={() => onOpen(row.groupId)}
                className="mobile-pressable flex min-w-0 items-center gap-3 rounded-xl px-1 py-1 text-left"
            >
                <MobileAvatar imageUrl={row.iconUrl} name={row.name} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-base font-medium">
                        {row.name}
                    </span>
                    <span className="text-muted-foreground truncate text-sm">
                        {meta}
                    </span>
                </span>
            </button>
            <div className="flex items-center justify-end gap-2">
                {busy ? <Spinner className="size-4" /> : null}
                {ACTIONS_BY_KIND[row.membershipKind].map((button) => (
                    <button
                        key={button.action}
                        type="button"
                        disabled={disabled}
                        onClick={() => onAction(button.action, row)}
                        className={cn(
                            'min-h-11 rounded-full px-4 text-sm disabled:opacity-50',
                            TONE_CLASS_NAMES[button.tone]
                        )}
                    >
                        {t(button.labelKey)}
                    </button>
                ))}
            </div>
        </div>
    );
}
