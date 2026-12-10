import { useEffect, useState } from 'react';

import type { SavedAuthSnapshot } from '@/repositories/authRepository';
import {
    getCachedAuthSnapshot,
    refreshSavedAuthSnapshot
} from '@/services/authSnapshotService';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { useLoginAutoLogin } from './useLoginAutoLogin';

/**
 * 启动时的静默账号恢复（多账号最终形态）。
 *
 * 登录不再是进入主界面的前提：
 * - 有保存凭据 → 后台尝试恢复会话，恢复中界面照常显示（不阻塞、不跳登录页）；
 * - 失败 → 只由 executeReactAutoLogin 走 toast，界面留在主界面；
 * - 没有凭据 → 什么都不做，主界面显示「添加第一个账号」空态；
 * - 后端启动恢复已经给出会话 / 手动登录进行中 → 完全不发起，避免抢同一条会话。
 */
export function useSilentAccountRestore(): void {
    const databaseReady = useSessionStore((state) => state.databaseReady);
    const sessionPhase = useSessionStore((state) => state.sessionPhase);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    // 后端启动恢复的会话投影：比 currentUserId 更早到达，同样视为「已有会话」。
    const hasBackendSession = useRuntimeStore(
        (state) => state.authenticatedSession.session !== null
    );
    // 投影 revision 走过非零即「本进程内曾有过会话」（轮换置空后也不回落）。
    const hasEverHadSession = useRuntimeStore(
        (state) => state.authenticatedSession.revision > 0
    );
    const addDialogOpen = useAccountAddDialogStore((state) => state.open);
    const [snapshot, setSnapshot] = useState<SavedAuthSnapshot | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        let active = true;

        const cachedSnapshot = getCachedAuthSnapshot();
        if (cachedSnapshot) {
            setSnapshot(cachedSnapshot);
            setIsLoading(false);
            return () => {
                active = false;
            };
        }

        refreshSavedAuthSnapshot()
            .then((nextSnapshot) => {
                if (active) {
                    setSnapshot(nextSnapshot);
                }
            })
            .catch((error: unknown) => {
                // 快照读取失败不弹任何东西：无凭据与读取失败都落到空态。
                console.warn('Failed to load the saved auth snapshot:', error);
            })
            .finally(() => {
                if (active) {
                    setIsLoading(false);
                }
            });

        return () => {
            active = false;
        };
    }, []);

    // 已有会话 / 后端已恢复 / 手动登录（含「添加账号」对话框）进行中 → 不发起。
    // 「曾经有过会话」也阻断：多账号形态下内部会话被轮换置空（用户把所有账号
    // 设为离线）是一种常态而非待恢复的掉线——静默自动登录不该对它抢跑，
    // 否则轮换链会取消这次登录并弹出英文取消提示。账号回在线由后端静默
    // 轮换完成，不需要前端补登录。
    const blocked =
        Boolean(currentUserId) ||
        hasBackendSession ||
        hasEverHadSession ||
        sessionPhase === 'authenticating' ||
        sessionPhase === 'bootstrapping' ||
        sessionPhase === 'ready' ||
        addDialogOpen;

    useLoginAutoLogin({
        activeSavedUserId: '',
        applySnapshot: setSnapshot,
        blocked,
        databaseReady,
        isLoading,
        isSubmitting: false,
        snapshot
    });
}
