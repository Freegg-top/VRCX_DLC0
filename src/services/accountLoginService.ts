import authRepository from '@/repositories/authRepository';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';

/**
 * 按账号的登录动作（多账号阶段④）。
 *
 * 单独成模块：账号注册表（accountRegistryService）被登录链（authExecutionService）
 * 引用，而账号切换又依赖登录链 —— 把这条依赖放在这里可以避免形成循环依赖。
 *
 * 「登出（保留凭据）」已按用户定案删除：它与右键菜单的「设为离线」功能重复，
 * 上下线的唯一入口就是那个开关。
 */

/**
 * 「重新登录」：凭据过期（staleCredentials）/ 已下线账号的凭据刷新入口。
 *
 * 打开「添加账号」对话框并预填该账号（用户名锁定、密码可输）：对话框已支持
 * 「重复添加 = 刷新凭据」，登录成功即凭据刷新 + 即时温备同步 + 通道按
 * 「在线」开关自动恢复 —— 整条成功链无需在这里做任何额外操作。
 *
 * 展示资料优先取注册表；注册表缺失（如刚启动尚未载入）时回落 saved
 * credentials 快照。连用户名都拿不到时不预填，仍打开普通添加对话框，
 * 「该账号已在列表中」提示会继续引导用户。
 */
export async function loginAccount(userId: string): Promise<void> {
    const normalized = userId.trim();
    if (!normalized) {
        return;
    }

    let username = '';
    let displayName = '';
    const record =
        useAccountRegistryStore.getState().accountsById[normalized] ?? null;
    if (record) {
        username = record.username || '';
        displayName = record.displayName || '';
    }
    if (!username) {
        try {
            const snapshot = await authRepository.getSavedAuthSnapshot();
            const entry = snapshot.savedCredentialsList.find(
                (candidate) => candidate.user?.id === normalized
            );
            username = entry?.user?.username || '';
            displayName = displayName || entry?.user?.displayName || '';
        } catch (error) {
            console.warn(
                'Failed to read the saved account for prefill:',
                error
            );
        }
    }

    const dialog = useAccountAddDialogStore.getState();
    if (!username) {
        // 拿不到登录用户名：无法锁定预填，退回常规「添加账号」入口。
        dialog.setOpen(true);
        return;
    }
    dialog.openPrefilled({
        userId: normalized,
        displayName: displayName || username || normalized,
        username
    });
}
