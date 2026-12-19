// 频道设置里的两项聊天框开关：「同步到 VRChat 聊天框」「互动提醒发到聊天框」。
// 频道页左栏「频道设置」直接渲染这个组件。

import { BellRingIcon, MessageSquareTextIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Switch } from '@/ui/shadcn/switch';

import {
    CHANNEL_CHATBOX_TEXT_KEYS,
    useChannelChatboxSettings
} from './channelChatboxSettingsStore';

function SettingRow({
    icon,
    label,
    description,
    checked,
    disabled,
    testId,
    onCheckedChange
}: {
    icon: React.ReactNode;
    label: string;
    description: string;
    checked: boolean;
    disabled: boolean;
    testId: string;
    onCheckedChange: (next: boolean) => void;
}) {
    return (
        <label
            className={cn(
                'flex items-start gap-2 rounded-md px-1 py-1',
                disabled ? 'opacity-60' : 'cursor-pointer'
            )}
            data-testid={testId}
        >
            <span
                aria-hidden="true"
                className="text-muted-foreground mt-0.5 shrink-0"
            >
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className="block text-xs">{label}</span>
                <span className="text-muted-foreground mt-0.5 block text-[11px] leading-relaxed">
                    {description}
                </span>
            </span>
            <Switch
                size="sm"
                checked={checked}
                disabled={disabled}
                aria-label={label}
                onCheckedChange={onCheckedChange}
            />
        </label>
    );
}

export function ChannelChatboxSettings() {
    const { t } = useTranslation();
    const supported = useChannelChatboxSettings((state) => state.supported);
    const statusLinked = useChannelChatboxSettings(
        (state) => state.statusLinked
    );
    const notifyEnabled = useChannelChatboxSettings(
        (state) => state.notifyEnabled
    );
    const busy = useChannelChatboxSettings((state) => state.busy);
    const error = useChannelChatboxSettings((state) => state.error);
    const init = useChannelChatboxSettings((state) => state.init);
    const setStatusLinked = useChannelChatboxSettings(
        (state) => state.setStatusLinked
    );
    const setNotifyEnabled = useChannelChatboxSettings(
        (state) => state.setNotifyEnabled
    );

    useEffect(() => {
        void init();
    }, [init]);

    return (
        <div
            className="flex flex-col gap-0.5"
            data-testid="channel-chatbox-settings"
        >
            <SettingRow
                icon={<MessageSquareTextIcon className="size-3.5" />}
                label={t('view.channel.chatbox.status_switch')}
                description={t('view.channel.chatbox.status_description')}
                checked={statusLinked}
                disabled={!supported || busy}
                testId="channel-chatbox-status-switch"
                onCheckedChange={(next) => {
                    void setStatusLinked(next);
                }}
            />
            {error ? (
                <p
                    className="text-destructive px-1 text-[11px]"
                    data-testid="channel-chatbox-error"
                >
                    {t(
                        error === CHANNEL_CHATBOX_TEXT_KEYS.unsupported ||
                            error === CHANNEL_CHATBOX_TEXT_KEYS.pageLimit ||
                            error === CHANNEL_CHATBOX_TEXT_KEYS.failed
                            ? error
                            : CHANNEL_CHATBOX_TEXT_KEYS.failed
                    )}
                </p>
            ) : null}
            <SettingRow
                icon={<BellRingIcon className="size-3.5" />}
                label={t('view.channel.chatbox.notify_switch')}
                description={t('view.channel.chatbox.notify_description')}
                checked={notifyEnabled}
                disabled={busy}
                testId="channel-chatbox-notify-switch"
                onCheckedChange={(next) => {
                    void setNotifyEnabled(next);
                }}
            />
        </div>
    );
}
