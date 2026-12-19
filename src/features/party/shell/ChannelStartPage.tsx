// 频道起始页（设计稿 a1）：没在频道里时 `/channel` 显示这一页。
//
// 居中一张卡片：创建频道 / 邀请码加入 → 在线好友 | 最近频道 → 「允许好友找到我」开关。
// 没登录 VRChat 账号、没配置云端 Token / 卡密时，沿用旧面板的提示与「打开设置」。

import { HashIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useChannelStore } from '@/features/party/channel/channelStore';
import { MyGroupsChannelSection } from '@/features/party/group/ui/MyGroupsChannelSection';
import { cn } from '@/lib/utils';
import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Switch } from '@/ui/shadcn/switch';

import {
    CHANNEL_ICON_GRADIENT_CLASS,
    CHANNEL_MINI_BUTTON_CLASS,
    CHANNEL_THEME_VARS
} from './channelTheme';
import { runChannelAction } from './controller';
import {
    INVITE_CODE_LENGTH,
    InviteCodeInput,
    normalizeInviteCode
} from './InviteCodeInput';
import { OnlineFriendsList } from './OnlineFriendsList';

// 邀请码位数与规范化函数随输入控件一起住在 `InviteCodeInput` 里，这里照旧导出。
export { INVITE_CODE_LENGTH, normalizeInviteCode };

export function ChannelStartPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const enabled = useChannelStore((state) => state.enabled);
    const busy = useChannelStore((state) => state.busy);
    const loading = useChannelStore((state) => state.onlineFriendsLoading);
    const failed = useChannelStore((state) => state.onlineFriendsError);
    const recentChannels = useChannelStore((state) => state.recentChannels);
    const loggedIn = useRuntimeStore((state) =>
        Boolean(state.auth.currentUserId)
    );
    const licenseReady = useDLCXSettingsStore((state) =>
        Boolean(String(state.licenseKey || '').trim())
    );
    // 邀请码按格子存：六格都填满才算一个完整的邀请码。
    const [chars, setChars] = useState<string[]>(() =>
        Array.from({ length: INVITE_CODE_LENGTH }, () => '')
    );
    const code = chars.join('');
    const canJoin = chars.every((char) => char !== '');

    function join(value: string) {
        const next = normalizeInviteCode(value);
        if (next.length !== INVITE_CODE_LENGTH) {
            return;
        }
        void runChannelAction((controller) => controller.joinByCode(next));
    }

    return (
        <div
            className="flex h-full min-h-0 w-full overflow-y-auto p-6"
            style={CHANNEL_THEME_VARS}
            data-testid="channel-start-page"
        >
            <div className="m-auto w-[720px] max-w-full shrink-0 rounded-[12px] border border-(--ch-line) bg-(--ch-panel) px-8 pt-7 pb-6">
                <div className="flex items-start gap-4">
                    <div
                        className={cn(
                            'flex size-12 shrink-0 items-center justify-center rounded-[12px] text-white',
                            CHANNEL_ICON_GRADIENT_CLASS
                        )}
                    >
                        <HashIcon className="size-6" strokeWidth={1.75} />
                    </div>
                    <div className="min-w-0">
                        <h1 className="text-[20px] leading-[1.3] font-semibold text-(--ch-text)">
                            {t('view.channel.common.channel')}
                        </h1>
                        <p className="mt-1 text-[13px] leading-[1.6] text-(--ch-text-2)">
                            {t('view.channel.shell.start_description')}
                        </p>
                    </div>
                </div>

                <div className="mt-[22px] flex flex-wrap items-center gap-3">
                    <Button
                        type="button"
                        data-testid="channel-create"
                        disabled={busy !== null || !loggedIn}
                        onClick={() => {
                            void runChannelAction((controller) =>
                                controller.createChannel()
                            );
                        }}
                        className="h-9 gap-1.5 rounded-[8px] bg-[#4f8cff] px-[18px] text-[13px] font-medium text-white hover:bg-[#4f8cff]/90"
                    >
                        <PlusIcon className="size-4" />
                        {busy === 'creating'
                            ? t('view.channel.shell.creating')
                            : t('view.channel.shell.create_channel')}
                    </Button>
                    {/* 邀请码与「加入」绑成一组：窄的时候一起换行、一起收窄，不拆开。 */}
                    <div className="flex min-w-0 items-center gap-3">
                        <InviteCodeInput
                            value={chars}
                            onChange={setChars}
                            onSubmit={() => join(code)}
                            className="w-[240px] max-w-full"
                        />
                        <button
                            type="button"
                            data-testid="channel-join"
                            disabled={!canJoin || busy !== null || !loggedIn}
                            onClick={() => join(code)}
                            className="h-9 shrink-0 rounded-[8px] bg-(--ch-fill-strong) px-4 text-[13px] text-(--ch-text) transition-colors hover:bg-(--ch-hover) disabled:pointer-events-none disabled:opacity-50"
                        >
                            {busy === 'joining'
                                ? t('view.channel.shell.joining')
                                : t('view.channel.shell.join')}
                        </button>
                    </div>
                </div>

                {!loggedIn || !licenseReady ? (
                    <div
                        className="mt-3.5 flex items-center gap-3 rounded-[8px] border border-dashed border-(--ch-line-strong) px-3.5 py-2.5"
                        data-testid="channel-start-notice"
                    >
                        <p className="min-w-0 flex-1 text-[12px] leading-[1.6] text-(--ch-text-2)">
                            {loggedIn
                                ? t('view.channel.errors.not_configured')
                                : t('view.channel.errors.not_logged_in')}
                        </p>
                        {!licenseReady ? (
                            <button
                                type="button"
                                data-testid="channel-start-open-settings"
                                onClick={() => navigate('/settings?tab=dlcx')}
                                className={CHANNEL_MINI_BUTTON_CLASS}
                            >
                                {t('view.party.open_settings')}
                            </button>
                        ) : null}
                    </div>
                ) : null}

                <div className="mt-[22px] mb-4 h-px bg-(--ch-line)" />

                <div className="flex">
                    <section className="min-w-0 flex-1 pr-6">
                        <div className="mb-1.5 flex h-6 items-center justify-between text-[12px] text-(--ch-text-2)">
                            <span>
                                {t('view.channel.shell.online_friends')}
                            </span>
                            <button
                                type="button"
                                data-testid="channel-friends-refresh"
                                disabled={loading}
                                onClick={() => {
                                    void runChannelAction((controller) =>
                                        controller.refreshOnlineFriends()
                                    );
                                }}
                                className="text-[12px] text-(--ch-text-2) transition-colors hover:text-(--ch-text) disabled:opacity-50"
                            >
                                {t('view.channel.shell.refresh')}
                            </button>
                        </div>
                        {!enabled ? (
                            <p
                                className="px-1 py-6 text-center text-[12px] leading-[1.6] text-(--ch-text-3)"
                                data-testid="channel-friends-disabled"
                            >
                                {t('view.channel.shell.friends_disabled')}
                            </p>
                        ) : (
                            <>
                                {failed ? (
                                    <p
                                        className="mb-1 text-[11px] leading-[1.5] text-(--ch-danger)"
                                        data-testid="channel-friends-error"
                                    >
                                        {t('view.channel.shell.friends_error')}
                                    </p>
                                ) : null}
                                <div className="max-h-[200px] overflow-y-auto">
                                    <OnlineFriendsList variant="start" />
                                </div>
                            </>
                        )}
                    </section>
                    <section className="min-w-0 flex-1 border-l border-(--ch-line-soft) pl-6">
                        <div className="mb-1.5 flex h-6 items-center text-[12px] text-(--ch-text-2)">
                            {t('view.channel.shell.recent_channels')}
                        </div>
                        {recentChannels.length === 0 ? (
                            <div
                                className="flex h-[160px] flex-col items-center justify-center text-center"
                                data-testid="channel-recent-empty"
                            >
                                <div className="mb-2.5 flex size-11 items-center justify-center rounded-[12px] border border-dashed border-(--ch-line-strong) text-(--ch-text-5)">
                                    <HashIcon
                                        className="size-[22px]"
                                        strokeWidth={1.75}
                                    />
                                </div>
                                <div className="text-[13px] text-(--ch-text-2)">
                                    {t('view.channel.shell.recent_empty_title')}
                                </div>
                                <div className="mt-1 max-w-[210px] text-[11px] leading-[1.6] text-(--ch-text-4)">
                                    {t(
                                        'view.channel.shell.recent_empty_description'
                                    )}
                                </div>
                            </div>
                        ) : (
                            <ul
                                className="max-h-[200px] overflow-y-auto"
                                data-testid="channel-recent-list"
                            >
                                {recentChannels.map((recent) => (
                                    <li key={recent.id}>
                                        <button
                                            type="button"
                                            data-testid={`channel-recent-${recent.id}`}
                                            disabled={
                                                busy !== null || !loggedIn
                                            }
                                            onClick={() => join(recent.code)}
                                            className="flex h-10 w-full min-w-0 items-center gap-2.5 rounded-[8px] px-1 text-left transition-colors hover:bg-(--ch-hover) disabled:pointer-events-none disabled:opacity-50"
                                        >
                                            <span className="flex size-[26px] shrink-0 items-center justify-center rounded-[8px] bg-(--ch-fill-strong) text-(--ch-text-2)">
                                                <HashIcon
                                                    className="size-3.5"
                                                    strokeWidth={1.75}
                                                />
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-[13px] text-(--ch-text)">
                                                    {recent.title}
                                                </span>
                                                <span className="block truncate text-[11px] text-(--ch-text-3)">
                                                    {t(
                                                        'view.channel.shell.recent_meta',
                                                        {
                                                            count: recent.memberCount,
                                                            code: recent.code
                                                        }
                                                    )}
                                                </span>
                                            </span>
                                            <span
                                                className={
                                                    CHANNEL_MINI_BUTTON_CLASS
                                                }
                                            >
                                                {t(
                                                    'view.channel.shell.recent_rejoin'
                                                )}
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                </div>

                {/* 我的群组：每个群一个长期频道（进入 / 加入 / 创建）。 */}
                <MyGroupsChannelSection />

                <div className="mt-5 flex items-start gap-3 rounded-[8px] border border-(--ch-line-soft) bg-(--ch-fill) px-3.5 py-3">
                    <Switch
                        checked={enabled}
                        aria-labelledby="channel-privacy-label"
                        data-testid="channel-discoverable-switch"
                        className="mt-px"
                        onCheckedChange={(checked: boolean) => {
                            void runChannelAction((controller) =>
                                controller.setEnabled(checked)
                            );
                        }}
                    />
                    <div className="min-w-0">
                        <div
                            id="channel-privacy-label"
                            className="text-[13px] text-(--ch-text)"
                        >
                            {t('view.party.privacy_switch')}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-[1.6] text-(--ch-text-3)">
                            {t('view.party.privacy_description')}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
