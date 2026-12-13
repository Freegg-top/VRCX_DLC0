import { create } from 'zustand';

/**
 * 「添加账号」模式的交互态。
 *
 * 添加账号跑在**独立会话**上（`app__account_add_*` 命令，隔离 cookie jar）：
 * 当前活跃账号的会话、聚焦状态与已加载数据全程不受影响。因此这里的交互态
 * 与普通登录（`mobileAuthStore`）**完全分开**，互不覆盖。
 *
 * `active` 为真时登录页切到「添加账号」语境（标题 / 按钮文案换成添加语境、
 * 走添加命令）；退出添加模式后 `active` 落回 false，会话门卫把用户送回原页面。
 */
export type MobileAccountAddChallenge = {
    attemptId: string;
    methods: string[];
    mode: string;
    error: string | null;
};

export type MobileAccountAddDeviceApproval = {
    attemptId: string;
    verificationUrl: string;
    expiresAt: number;
};

type MobileAccountAddState = {
    /** 是否处于添加账号模式。 */
    active: boolean;
    busy: boolean;
    error: string | null;
    challenge: MobileAccountAddChallenge | null;
    deviceApproval: MobileAccountAddDeviceApproval | null;
    setActive: (active: boolean) => void;
    setBusy: (busy: boolean) => void;
    setError: (error: string | null) => void;
    setChallenge: (challenge: MobileAccountAddChallenge | null) => void;
    setDeviceApproval: (
        approval: MobileAccountAddDeviceApproval | null
    ) => void;
    /** 清掉一次尝试的交互态（忙碌 / 错误 / 挑战 / 设备审批），保留 `active`。 */
    resetInteraction: () => void;
    reset: () => void;
};

const initialState = {
    active: false,
    busy: false,
    error: null as string | null,
    challenge: null as MobileAccountAddChallenge | null,
    deviceApproval: null as MobileAccountAddDeviceApproval | null
};

export const useMobileAccountAddStore = create<MobileAccountAddState>(
    (set) => ({
        ...initialState,
        setActive(active) {
            set({ active });
        },
        setBusy(busy) {
            set({ busy });
        },
        setError(error) {
            set({ error });
        },
        setChallenge(challenge) {
            set({ challenge });
        },
        setDeviceApproval(deviceApproval) {
            set({ deviceApproval });
        },
        resetInteraction() {
            set({
                busy: false,
                error: null,
                challenge: null,
                deviceApproval: null
            });
        },
        reset() {
            set(initialState);
        }
    })
);
