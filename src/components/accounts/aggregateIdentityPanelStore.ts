import { create } from 'zustand';

type AggregateIdentityPanelStore = {
    open: boolean;
    setOpen(open: boolean): void;
};

/**
 * 「聚合身份」面板的开关。
 *
 * 面板本体在 `src/features/accounts-aggregate/**`，触发点在侧栏聚合卡的头像 /
 * 标题（`src/components/**`）。状态放在 components 层，卡片与面板都只读这一份，
 * 侧栏自账号卡因此不需要反向依赖 features。
 */
export const useAggregateIdentityPanelStore =
    create<AggregateIdentityPanelStore>((set) => ({
        open: false,
        setOpen(open) {
            set({ open });
        }
    }));

/** 打开聚合身份面板（聚合卡头像 / 标题点击）。 */
export function openAggregateIdentityPanel() {
    useAggregateIdentityPanelStore.getState().setOpen(true);
}

/** 关闭聚合身份面板。 */
export function closeAggregateIdentityPanel() {
    useAggregateIdentityPanelStore.getState().setOpen(false);
}
