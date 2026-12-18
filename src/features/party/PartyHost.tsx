// 「一起听 / 一起看」的全局宿主（挂在 `GlobalHosts`）。
//
// 负责三件事：
//   1. 生命周期：启动时按开关登记在线；账号切换 / 云端配置变化 / 卸载时通知编排层；
//   2. 入口：网易云页显示「一起听」、小B站页显示「一起看」，在房间里时换成常显胶囊；
//   3. 面板：点入口打开 `PartyPanel`。
//
// 入口完全由这里渲染，不改网易云 / 小B站目录下的任何文件。

import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { PartyEntryButton, PartyRoomPill } from './PartyEntryButton';
import { PartyPanel } from './PartyPanel';
import { partyController, setPartyNavigate } from './partyService';
import { usePartyStore } from './partyStore';
import type { PartyKind } from './partyTypes';
import { usePartyOnlineFriendsRefresh } from './usePartyFriends';

function routeKindOf(pathname: string): PartyKind | null {
    if (pathname === '/netease-music') {
        return 'listen';
    }
    if (pathname === '/mini-bili') {
        return 'watch';
    }
    return null;
}

export function PartyHost() {
    const navigate = useNavigate();
    const location = useLocation();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const licenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const room = usePartyStore((state) => state.room);
    const panelOpen = usePartyStore((state) => state.panelOpen);
    const enabled = usePartyStore((state) => state.enabled);
    const setPanelOpen = usePartyStore((state) => state.setPanelOpen);

    const routeKind = routeKindOf(location.pathname);

    useEffect(() => {
        setPartyNavigate((path) => {
            navigate(path);
        });
        return () => {
            setPartyNavigate(null);
        };
    }, [navigate]);

    useEffect(() => {
        partyController.init();
        return () => {
            partyController.dispose();
        };
    }, []);

    useEffect(() => {
        partyController.handleIdentityChange();
    }, [currentUserId]);

    useEffect(() => {
        partyController.refreshConfig();
    }, [licenseKey]);

    usePartyOnlineFriendsRefresh(panelOpen && enabled);

    const openPanel = () => setPanelOpen(true);

    return (
        <>
            {room ? (
                <PartyRoomPill onOpen={openPanel} inPage={Boolean(routeKind)} />
            ) : routeKind ? (
                <PartyEntryButton kind={routeKind} onOpen={openPanel} />
            ) : null}
            <PartyPanel defaultKind={room?.kind ?? routeKind ?? 'listen'} />
        </>
    );
}
