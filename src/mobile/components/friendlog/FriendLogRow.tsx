import {
    HistoryIcon,
    PencilIcon,
    SendIcon,
    ShieldCheckIcon,
    UserMinusIcon,
    UserPlusIcon,
    XIcon,
    type LucideIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { formatRelativeTime } from '@/lib/dateTime';
import { useMinuteNowMs } from '@/lib/useMinuteNowMs';
import { cn } from '@/lib/utils';
import type { AccountIdentity } from '@/shared/accounts/identity';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileAccountMark } from '../accounts/MobileAccountMark';
import { localizeTrustLevel } from '../friends/friendFormatters';
import {
    isMobileFriendLogType,
    type MobileFriendLogRow
} from './friendLogRowModel';

/** 行高（px）：图标 + 两行文字（虚拟滚动按固定行高定位）。 */
export const FRIEND_LOG_ROW_HEIGHT = 72;
/** 「加载更早」尾行高度（px）。 */
export const FRIEND_LOG_FOOTER_HEIGHT = 72;

const TYPE_META: Record<string, { Icon: LucideIcon; iconClassName: string }> = {
    Friend: { Icon: UserPlusIcon, iconClassName: 'text-emerald-500' },
    Unfriend: { Icon: UserMinusIcon, iconClassName: 'text-muted-foreground' },
    FriendRequest: { Icon: SendIcon, iconClassName: 'text-sky-500' },
    CancelFriendRequest: {
        Icon: XIcon,
        iconClassName: 'text-muted-foreground'
    },
    DisplayName: { Icon: PencilIcon, iconClassName: 'text-muted-foreground' },
    TrustLevel: {
        Icon: ShieldCheckIcon,
        iconClassName: 'text-muted-foreground'
    }
};

/**
 * 好友日志行卡片。
 *
 * 桌面是一行表格（时间 / 类型 / 用户 / 删除按钮）+ 右键筛选菜单；手机端固定为
 * 「类型图标 + 昵称（带账号纹章）+ 类型与变动详情 + 相对时间」，整行可点（≥ 72px）
 * 打开操作面板（查看资料 / 只看这个用户 / 删除）。
 */
export function FriendLogRow({
    row,
    displayName,
    ownerIdentity,
    ownerLabel,
    pending = false,
    onOpenActions
}: {
    row: MobileFriendLogRow;
    /** 解析后的展示名；空串时界面给「未知用户」。 */
    displayName: string;
    /** 聚合态的行归属账号标识（聚焦 / 单账号传 null）。 */
    ownerIdentity?: AccountIdentity | null;
    ownerLabel?: string;
    pending?: boolean;
    onOpenActions: (row: MobileFriendLogRow) => void;
}) {
    const { t } = useTranslation('mobile');
    const nowMs = useMinuteNowMs();

    const meta = TYPE_META[row.type];
    const Icon = meta?.Icon ?? HistoryIcon;
    const typeLabel = isMobileFriendLogType(row.type)
        ? t(`friendlog.type.${row.type}`)
        : row.type || t('friendlog.type.unknown');
    const detail =
        row.type === 'DisplayName' && row.previousDisplayName
            ? t('friendlog.detail.display_name', {
                  previous: row.previousDisplayName,
                  current: displayName || row.displayName || row.userId
              })
            : row.type === 'TrustLevel' &&
                (row.trustLevel || row.previousTrustLevel)
              ? t('friendlog.detail.trust_level', {
                    previous: localizeTrustLevel(row.previousTrustLevel, t),
                    current: localizeTrustLevel(row.trustLevel, t)
                })
              : '';
    const timeLabel = row.createdAt
        ? formatRelativeTime(Date.parse(row.createdAt), {
              nowMs,
              style: 'short',
              minUnit: 'minute'
          })
        : '-';

    return (
        <button
            type="button"
            data-friend-log-row={row.type}
            onClick={() => onOpenActions(row)}
            className="mobile-pressable flex h-full w-full items-center gap-3 px-4 text-left"
        >
            <span className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-full">
                <Icon
                    aria-hidden="true"
                    className={cn(
                        'size-5',
                        meta?.iconClassName ?? 'text-muted-foreground'
                    )}
                />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-base font-medium">
                        {displayName || t('friendlog.unknown_user')}
                    </span>
                    {ownerIdentity ? (
                        <MobileAccountMark
                            identity={ownerIdentity}
                            size={14}
                            label={ownerLabel}
                        />
                    ) : null}
                </span>
                <span className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
                    <span className="shrink-0">{typeLabel}</span>
                    {detail ? (
                        <span className="truncate">· {detail}</span>
                    ) : null}
                </span>
            </span>
            <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
                {pending ? <Spinner className="size-4" /> : null}
                <time dateTime={row.createdAt}>{timeLabel}</time>
            </span>
        </button>
    );
}
