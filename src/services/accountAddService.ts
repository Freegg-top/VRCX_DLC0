import { commands } from '@/platform/tauri/bindings';
import type {
    AddAccountState,
    AddedAccount,
    SavedAuthSnapshot
} from '@/platform/tauri/bindings';

/**
 * 「添加账号」的服务层：Rust 契约（`app__account_add_*`）的薄封装。
 *
 * 添加账号跑在隔离客户端上，不触碰当前活跃会话；所有成功/失败都通过
 * `AddAccountState` 状态返回，只有命令本身出错（序列化 / 运行时异常）才会抛，
 * 由调用方兜底成行内错误。
 *
 * 形态约定：
 * - 密码方式：`start` 直接返回 success / twoFactorRequired / failed；
 * - 设备方式：`start` 立即返回 deviceCode（二维码 + 过期时间），
 *   之后由 `pollAccountAddDeviceCode` 阻塞长轮询到批准 / 过期 / 拒绝；
 * - 取消：`cancelAccountAdd` 会让在途的长轮询立刻以 cancelled 收尾。
 */

export type { AddAccountState, AddedAccount, SavedAuthSnapshot };

/** 两步验证的文案种类：与登录页保持区分。 */
export type AccountAddTwoFactorKind = 'totp' | 'emailOtp';

/**
 * 把 Rust 返回的 2FA method 归一成对话框的两套文案。
 *
 * VRChat 会同时给出 `otp` / `emailOtp` 两种邮箱验证码命名，这里都归到 emailOtp；
 * 未知 method 一律按验证器（totp）展示，避免出现没有文案的空白步骤。
 */
export function resolveAccountAddTwoFactorKind(
    method: string | null | undefined
): AccountAddTwoFactorKind {
    return method === 'emailOtp' || method === 'otp' ? 'emailOtp' : 'totp';
}

/** 发起添加账号的入参：账号密码或设备扫码。 */
export type AccountAddStartRequest =
    | {
          method: 'password';
          username: string;
          password: string;
          saveCredentials: boolean;
      }
    | { method: 'deviceCode' };

export type AccountAddVerifyRequest = {
    attemptId: string;
    /** 来自 `twoFactorRequired.methods` 的首个可用方式。 */
    method: string;
    code: string;
};

/** 发起一次添加账号的登录流程。 */
export async function startAccountAdd(
    request: AccountAddStartRequest
): Promise<AddAccountState> {
    if (request.method === 'deviceCode') {
        return commands.appAccountAddStart({ method: 'deviceCode' });
    }
    return commands.appAccountAddStart({
        method: 'password',
        username: request.username,
        password: request.password,
        saveCredentials: request.saveCredentials
    });
}

/** 提交 6 位验证码；验证码可重试时状态回到 twoFactorRequired 并带 error。 */
export async function verifyAccountAddTwoFactor(
    request: AccountAddVerifyRequest
): Promise<AddAccountState> {
    return commands.appAccountAddVerify2fa({
        attemptId: request.attemptId,
        method: request.method,
        code: request.code
    });
}

/** 阻塞长轮询设备扫码结果，直到批准 / 过期 / 拒绝 / 被取消。 */
export async function pollAccountAddDeviceCode(
    attemptId: string
): Promise<AddAccountState> {
    return commands.appAccountAddDevicePoll({ attemptId });
}

/** 取消进行中的登录流程；留空 attemptId 时取消当前所有添加账号尝试。 */
export async function cancelAccountAdd(
    attemptId?: string
): Promise<AddAccountState> {
    return commands.appAccountAddCancel(attemptId ? { attemptId } : {});
}
