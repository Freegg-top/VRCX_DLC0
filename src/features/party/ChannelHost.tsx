// 「频道」的全局宿主（挂在 `GlobalHosts`，替换旧的 `PartyHost`）。
//
// 负责四件事：
//   1. 生命周期：启动时初始化控制器，卸载时释放；
//   2. 路由：把跳转函数交给控制器（它加入活动后要自己跳页）和界面（网易云页头的胶囊）；
//   3. 账号切换、云端 Token / 卡密变化时通知控制器；
//   4. 频道页可见且已登记在线时，定期刷新在线好友；任何操作失败都弹一次提示；
//   5. 挂上聊天框联动 `ChannelChatboxFeed`（在一起状态行 + 互动提醒）；
//   6. 挂上群组频道的后台宿主 `GroupChannelCardReporter`（卡片上报 + 频道列表定时刷新）；
//   7. 挂上群组频道会话的宿主 `GroupChannelSessionHost`（页面不再自己 close 会话）。
//
// 顶栏胶囊不在这里渲染：它必须待在标题栏那一行里，由 `useTitleBarActions` 挂载
// （`TitleBarChannelCapsule`），状态直接读 `useChannelStore`。

import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { channelController } from '@/features/party/channel/channelController';
import {
    CHANNEL_ROUTE,
    useChannelStore
} from '@/features/party/channel/channelStore';
import { ChannelChatboxFeed } from '@/features/party/chatbox';
import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { GroupChannelCardReporter } from './group/observers/GroupChannelCardReporterHost';
import { GroupChannelSessionHost } from './group/observers/GroupChannelSessionHost';
import { setChannelNavigate } from './shell/navigation';
import { useChannelErrorToast } from './shell/useChannelErrorToast';

/** 频道页可见时每隔这么久重新查一次在线好友。 */
export const CHANNEL_FRIENDS_REFRESH_MS = 60_000;

export function ChannelHost() {
    const navigate = useNavigate();
    const location = useLocation();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const licenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const presenceStatus = useChannelStore((state) => state.presenceStatus);

    useEffect(() => {
        const go = (path: string, state?: unknown) => {
            if (state === undefined) {
                navigate(path);
                return;
            }
            navigate(path, { state });
        };
        channelController.setNavigate(go);
        setChannelNavigate(go);
        return () => {
            channelController.setNavigate(null);
            setChannelNavigate(null);
        };
    }, [navigate]);

    useEffect(() => {
        channelController.init();
        return () => {
            channelController.dispose();
        };
    }, []);

    // 群组频道的控制器：按需加载（界面不静态依赖会话层），启动时初始化、卸载时释放。
    useEffect(() => {
        let disposed = false;
        let dispose: (() => void) | null = null;
        void import('@/features/party/group/ui/core')
            .then((module) => module.loadGroupChannelController())
            .then((controller) => {
                if (!controller || disposed) {
                    return;
                }
                controller.init();
                dispose = () => {
                    controller.dispose();
                };
            })
            .catch((error: unknown) => {
                console.error('[group channel] init failed:', error);
            });
        return () => {
            disposed = true;
            dispose?.();
            dispose = null;
        };
    }, []);

    useEffect(() => {
        channelController.handleIdentityChange();
    }, [currentUserId]);

    // 群组频道控制器也要知道账号换了（频道列表、已核实身份都跟账号走）。
    useEffect(() => {
        void import('@/features/party/group/ui/core')
            .then((module) => module.loadGroupChannelController())
            .then((controller) => controller?.handleIdentityChange())
            .catch((error: unknown) => {
                console.error('[group channel] identity change failed:', error);
            });
    }, [currentUserId]);

    useEffect(() => {
        channelController.refreshConfig();
    }, [licenseKey]);

    const channelPageVisible = location.pathname === CHANNEL_ROUTE;
    const online = presenceStatus === 'online';
    useEffect(() => {
        if (!channelPageVisible || !online) {
            return undefined;
        }
        const refresh = () => {
            void channelController.refreshOnlineFriends();
        };
        refresh();
        const timer = window.setInterval(refresh, CHANNEL_FRIENDS_REFRESH_MS);
        return () => {
            window.clearInterval(timer);
        };
    }, [channelPageVisible, online]);

    useChannelErrorToast();

    // 聊天框联动（在一起状态行 + 互动提醒）不渲染任何东西，只订阅频道状态
    return (
        <>
            <ChannelChatboxFeed />
            {/* 群组频道的后台宿主：卡片上报 + 频道列表定时刷新，同样不渲染任何东西 */}
            <GroupChannelCardReporter />
            {/* 群组频道会话的宿主：按「停在群组频道页 / 还停在活动里」决定会话的寿命 */}
            <GroupChannelSessionHost />
        </>
    );
}
