import avatarProfileRepository from '@/repositories/avatarProfileRepository';
import configRepository from '@/repositories/configRepository';
import i18n from '@/services/i18nService';
import { useLaunchStore } from '@/state/launchStore';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

type AuthTarget = {
    currentUserId: string;
    currentUserEndpoint: string;
    currentUserWebsocket: string;
};

type AvatarSelectionResponse = Awaited<
    ReturnType<typeof avatarProfileRepository.selectAvatar>
>;

type AvatarSelectionResult = {
    applied: boolean;
};

function isCurrentUserResponse(value: unknown): boolean {
    return Boolean(
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        'id' in value &&
        typeof value.id === 'string' &&
        value.id.trim()
    );
}

function isCurrentAuthTarget(target: AuthTarget): boolean {
    const auth = useRuntimeStore.getState().auth;
    return (
        auth.currentUserId?.trim() === target.currentUserId &&
        auth.currentUserEndpoint === target.currentUserEndpoint &&
        auth.currentUserWebsocket === target.currentUserWebsocket
    );
}

function captureAuthTarget(): AuthTarget {
    const runtimeStore = useRuntimeStore.getState();
    const currentUserId = runtimeStore.auth.currentUserId?.trim() || '';
    if (!currentUserId) {
        throw new Error('VRChat avatar selection requires a current user.');
    }
    return {
        currentUserId,
        currentUserEndpoint: runtimeStore.auth.currentUserEndpoint,
        currentUserWebsocket: runtimeStore.auth.currentUserWebsocket
    };
}

async function selectAvatarWithCurrentUserResponse(
    request: () => Promise<AvatarSelectionResponse>,
    target: AuthTarget = captureAuthTarget()
): Promise<AvatarSelectionResult> {
    const response = await request();
    if (!isCurrentAuthTarget(target)) {
        return { applied: false };
    }
    if (!isCurrentUserResponse(response.json)) {
        throw new Error(
            'VRChat avatar selection returned an invalid current user.'
        );
    }
    return { applied: response.applied };
}

/**
 * 「切换模型前确认」（旧版 `VRCX_showConfirmationOnSwitchAvatar`）。
 *
 * 启动对话框里的「切换模型后进房」是用户刚显式选过的，不再二次确认。
 */
async function confirmAvatarSwitch(): Promise<boolean> {
    let enabled = false;
    try {
        enabled = await configRepository.getBool(
            'VRCX_showConfirmationOnSwitchAvatar',
            false
        );
    } catch {
        // 读不到配置时按「不确认」处理，不能因此挡住切换模型。
        return true;
    }
    if (!enabled || useLaunchStore.getState().launchDialog.open) {
        return true;
    }
    const { ok } = await useModalStore.getState().confirm({
        title: i18n.t('dialog.avatar.modal.confirm_switch_avatar_title'),
        description: i18n.t(
            'dialog.avatar.modal.confirm_switch_avatar_description'
        ),
        confirmText: i18n.t(
            'dialog.avatar.modal.confirm_switch_avatar_confirm'
        ),
        cancelText: i18n.t('common.actions.cancel')
    });
    return ok;
}

export async function selectAvatar(avatarId: string) {
    // 先同步锁定认证目标：确认框等待期间切了账号/端点也要判定为未生效。
    const target = captureAuthTarget();
    if (!(await confirmAvatarSwitch())) {
        return { applied: false };
    }
    return selectAvatarWithCurrentUserResponse(
        () => avatarProfileRepository.selectAvatar({ avatarId }),
        target
    );
}

export function selectFallbackAvatar(avatarId: string) {
    return selectAvatarWithCurrentUserResponse(() =>
        avatarProfileRepository.selectFallbackAvatar({ avatarId })
    );
}
