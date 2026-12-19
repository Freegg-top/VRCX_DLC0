// 「群组频道」的后台宿主：把群组里发生的事上报成卡片，并让频道列表保持新鲜。
//
// 挂在 `ChannelHost` 里（与聊天框联动并列），不渲染任何东西。频道控制器按需加载
// （与 `ChannelHost` 现有的群组频道初始化走同一个桥），这里只负责调用。
//
// 文件名故意不叫 `GroupChannelCardReporter.tsx`：Windows 上大小写不敏感，那会和
// 上报器模块 `groupChannelCardReporter.ts` 撞成同一个文件。

import { useEffect, useRef } from 'react';

import { useRuntimeStore } from '@/state/runtimeStore';

import { useChannelStore } from '../../channel/channelStore';
import { useGroupChannelStore } from '../groupChannelStore';
import { loadGroupChannelController } from '../ui/core';
import { groupChannelCardReporter } from './groupChannelCardReporter';
import {
    createGroupChannelListRefresh,
    type GroupChannelListRefresh
} from './groupChannelListRefresh';

export function GroupChannelCardReporter() {
    const enabled = useChannelStore((state) => state.enabled);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const refreshRef = useRef<GroupChannelListRefresh | null>(null);
    const lastUserIdRef = useRef(currentUserId);

    useEffect(() => {
        groupChannelCardReporter.start();
        return () => {
            groupChannelCardReporter.stop();
        };
    }, []);

    useEffect(() => {
        const refresher = createGroupChannelListRefresh({
            async refreshList() {
                const controller = await loadGroupChannelController();
                if (controller) {
                    await controller.refreshList();
                }
            },
            isEnabled: () => useChannelStore.getState().enabled,
            setInterval: (handler, ms) => window.setInterval(handler, ms),
            clearInterval: (handle) =>
                window.clearInterval(handle as ReturnType<typeof setInterval>),
            log: (...args) =>
                console.debug('[group-channel] list refresh:', ...args)
        });
        refreshRef.current = refresher;
        refresher.setEnabled(useChannelStore.getState().enabled);
        const unsubscribe = useGroupChannelStore.subscribe((state) => {
            refresher.handleMembershipState(
                state.joining?.groupId ?? null,
                state.active?.groupId ?? null
            );
        });
        return () => {
            unsubscribe();
            refresher.dispose();
            refreshRef.current = null;
        };
    }, []);

    useEffect(() => {
        refreshRef.current?.setEnabled(enabled);
    }, [enabled]);

    useEffect(() => {
        if (lastUserIdRef.current === currentUserId) {
            return;
        }
        lastUserIdRef.current = currentUserId;
        groupChannelCardReporter.handleIdentityChange();
        refreshRef.current?.handleIdentityChange();
    }, [currentUserId]);

    return null;
}
