import { MegaphoneIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { cn } from '@/lib/utils';
import { useRuntimeStore } from '@/state/runtimeStore';
import { IntentTooltip } from '@/ui/hint-tooltip';
import { Button } from '@/ui/shadcn/button';

import { InstanceAnnouncementDialog } from './InstanceAnnouncementDialog';
import { canCreateInstanceAnnouncement } from './instanceAnnouncementModel';

/**
 * 房间公告入口（实例操作区）。
 *
 * 显示条件与旧版 InstanceActionBar 的 `permissions.announce` 一致：
 * 群组房间 + 有 `group-instance-announcement-create` 权限 + **自己当前就在这个房间**。
 * 聚合态只读：按钮可见但禁用，提示「聚焦账号后可用」。
 */
export function InstanceAnnouncementAction({
    location,
    instance,
    className
}: {
    location: string;
    instance: unknown;
    className?: string;
}) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const currentLocation = useRuntimeStore(
        (state) => state.gameState.currentLocation
    );
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();

    if (
        !canCreateInstanceAnnouncement({
            location,
            currentLocation,
            instance
        })
    ) {
        return null;
    }

    const label = t('dialog.instance_announcement.tooltip');
    const button = (
        <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={label}
            title={lockHint || undefined}
            disabled={accountActionsLocked}
            className={cn('text-muted-foreground', className)}
            onClick={() => setOpen(true)}
        >
            <MegaphoneIcon />
        </Button>
    );

    return (
        <>
            {accountActionsLocked ? (
                <AccountBoundActionTooltip locked>
                    {button}
                </AccountBoundActionTooltip>
            ) : (
                <IntentTooltip content={label}>
                    <span>{button}</span>
                </IntentTooltip>
            )}
            <InstanceAnnouncementDialog
                open={open}
                location={location}
                onOpenChange={setOpen}
            />
        </>
    );
}
