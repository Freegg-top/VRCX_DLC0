// 「邀请好友」浮层：在线好友列表 + 每行一个「邀请」按钮。
//
// 两种用法：
//   - 页面里的按钮（频道左栏、成员栏底部、网易云页头）：把按钮作为 `trigger` 传进来；
//   - 顶栏胶囊的下拉菜单项：没有触发按钮，由 `open` / `onOpenChange` 受控，
//     用 `anchor`（胶囊按钮的 ref）定位。

import { RefreshCwIcon } from 'lucide-react';
import { useEffect, useState, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { useChannelStore } from '@/features/party/channel/channelStore';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/shadcn/popover';

import {
    CHANNEL_OVERLAY_SHADOW_CLASS,
    CHANNEL_THEME_VARS
} from './channelTheme';
import { runChannelAction } from './controller';
import { OnlineFriendsList } from './OnlineFriendsList';

type InviteFriendsAnchor = Element | null | RefObject<Element | null>;

export type InviteFriendsPopoverProps = {
    /** 触发按钮；不传时由 `open` / `onOpenChange` 受控。 */
    trigger?: ReactElement;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** 没有触发按钮时的定位锚点。 */
    anchor?: InviteFriendsAnchor;
    align?: 'start' | 'center' | 'end';
    side?: 'top' | 'bottom' | 'left' | 'right';
};

export function InviteFriendsPopover({
    trigger,
    open,
    onOpenChange,
    anchor,
    align = 'end',
    side = 'bottom'
}: InviteFriendsPopoverProps) {
    const { t } = useTranslation();
    const enabled = useChannelStore((state) => state.enabled);
    const loading = useChannelStore((state) => state.onlineFriendsLoading);
    const memberCount = useChannelStore(
        (state) => state.channel?.members.length ?? 0
    );
    const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
    const isOpen = open ?? uncontrolledOpen;

    function handleOpenChange(next: boolean) {
        if (open === undefined) {
            setUncontrolledOpen(next);
        }
        onOpenChange?.(next);
    }

    // 打开时查一次在线好友（之后由频道页的定时刷新维持）。
    useEffect(() => {
        if (!isOpen || !enabled) {
            return;
        }
        void runChannelAction((controller) =>
            controller.refreshOnlineFriends()
        );
    }, [enabled, isOpen]);

    return (
        <Popover open={open} onOpenChange={handleOpenChange}>
            {trigger ? <PopoverTrigger render={trigger} /> : null}
            <PopoverContent
                anchor={trigger ? undefined : anchor}
                align={align}
                side={side}
                sideOffset={8}
                className={cn(
                    'w-[300px] gap-0 rounded-[10px] border border-(--ch-line-strong) bg-(--ch-panel-2) p-0',
                    CHANNEL_OVERLAY_SHADOW_CLASS
                )}
                style={CHANNEL_THEME_VARS}
                data-testid="channel-invite-popover"
            >
                <div className="flex items-center gap-2 px-3 pt-2.5 pb-1">
                    <span className="min-w-0 flex-1 text-[13px] font-medium text-(--ch-text)">
                        {t('view.channel.common.invite_friends')}
                    </span>
                    <span className="text-[11px] text-(--ch-text-3)">
                        {t('view.channel.common.online_count', {
                            count: memberCount
                        })}
                    </span>
                    <button
                        type="button"
                        aria-label={t('view.channel.shell.refresh')}
                        title={t('view.channel.shell.refresh')}
                        data-testid="channel-invite-refresh"
                        disabled={loading}
                        onClick={() => {
                            void runChannelAction((controller) =>
                                controller.refreshOnlineFriends()
                            );
                        }}
                        className="flex size-6 shrink-0 items-center justify-center rounded-[6px] text-(--ch-text-3) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text) disabled:opacity-50"
                    >
                        <RefreshCwIcon
                            className={cn(
                                'size-3.5',
                                loading && 'animate-spin'
                            )}
                        />
                    </button>
                </div>
                <div className="max-h-[280px] overflow-y-auto px-3 pb-2">
                    <OnlineFriendsList variant="popover" />
                </div>
            </PopoverContent>
        </Popover>
    );
}
