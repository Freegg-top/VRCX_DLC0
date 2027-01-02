import { Toast } from '@base-ui/react/toast';

import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { links } from '@/shared/constants/link';
import type { AppToastData, AppToastRenderData } from '@/shared/toast';

import i18n from './i18nService';

export const appToastManagers = {
    'top-center': Toast.createToastManager<AppToastRenderData>(),
    'bottom-right': Toast.createToastManager<AppToastRenderData>(),
    'bottom-center': Toast.createToastManager<AppToastRenderData>()
};

type ManagerAddOptions = Parameters<
    (typeof appToastManagers)['top-center']['add']
>[0];

export type AppToastOptions = Omit<ManagerAddOptions, 'data'> & {
    data?: AppToastData;
    position?: keyof typeof appToastManagers;
};

const VRCHAT_STATUS_HOST = new URL(links.vrchatStatus).hostname.toLowerCase();
const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/gi;
const VRCHAT_API_UNAVAILABLE_TIMEOUT_MS = 6000;

/**
 * 每条通知的出现时刻（毫秒）。
 *
 * Base UI 的自动收起计时在窗口失焦 / 最小化时是暂停的（见 `AppToaster`），
 * 恢复可见时要靠这份记录判断「按墙上时间它本来该消失了没有」。
 */
const toastCreatedAt = new Map<string, number>();
/** 记录只给「恢复可见」那一下用，封顶并按先后淘汰，免得自然收起的通知把表撑大。 */
const MAX_TRACKED_TOASTS = 256;

function rememberToastCreatedAt(id: string): void {
    // 同 id 再次 add 等于原地更新、计时从头算：出现时刻跟着刷新。
    toastCreatedAt.delete(id);
    toastCreatedAt.set(id, Date.now());
    while (toastCreatedAt.size > MAX_TRACKED_TOASTS) {
        const oldest = toastCreatedAt.keys().next().value;
        if (oldest === undefined) {
            break;
        }
        toastCreatedAt.delete(oldest);
    }
}

/** 某条通知的出现时刻；不是经 `toast.add` 加进来的（或记录已被挤掉）返回 undefined。 */
export function readAppToastCreatedAt(id: string): number | undefined {
    return toastCreatedAt.get(id);
}

function isVrchatApiUnavailableMessage(message: unknown): boolean {
    if (typeof message !== 'string') {
        return false;
    }
    if (message.includes('VRChat API services are currently unavailable')) {
        return true;
    }
    return (message.match(URL_PATTERN) || []).some((url) => {
        try {
            return new URL(url).hostname.toLowerCase() === VRCHAT_STATUS_HOST;
        } catch {
            return false;
        }
    });
}

/**
 * 错误 toast 文案里的命令桥前缀剥离。
 *
 * 平台层会把命令名拼进错误消息（`Tauri command failed: <命令>: <后端文案>`），
 * 而 `userFacingErrorMessage` 会把带该前缀的整串当内部错误换成兜底文案。
 * 后端已经给出可读原因（例如示例账号下的「示例账号不支持这个操作」）时，
 * 这里换成纯后端文案，让错误提示能真正显示出来；剥完为空则保持原样走兜底。
 */
const TAURI_COMMAND_FAILURE_PREFIX = /^Tauri command failed:\s*\S+:\s*/;

export function stripCommandFailurePrefixForToast(text: string): string {
    const trimmed = text.trim();
    if (!trimmed.startsWith('Tauri command failed')) {
        return text;
    }
    const stripped = trimmed.replace(TAURI_COMMAND_FAILURE_PREFIX, '').trim();
    return stripped || text;
}

function add({ position = 'top-center', ...options }: AppToastOptions): string {
    const manager = appToastManagers[position];
    const errorTitle =
        options.type === 'error' && typeof options.title === 'string'
            ? stripCommandFailurePrefixForToast(options.title)
            : options.title;
    const title =
        options.type === 'error' && typeof errorTitle === 'string'
            ? userFacingErrorMessage(
                  errorTitle,
                  i18n.t('common.error.action_failed')
              )
            : errorTitle;
    let timeout = options.timeout;
    if (timeout === undefined) {
        if (options.type === 'loading') {
            timeout = 0;
        } else if (
            options.type === 'error' &&
            isVrchatApiUnavailableMessage(title)
        ) {
            timeout = VRCHAT_API_UNAVAILABLE_TIMEOUT_MS;
        }
    }
    const actionProps = options.actionProps;
    const id = manager.add({
        ...options,
        title,
        timeout,
        actionProps: actionProps
            ? {
                  ...actionProps,
                  onClick(event) {
                      actionProps.onClick?.(event);
                      if (!event.defaultPrevented) {
                          manager.close(id);
                      }
                  }
              }
            : undefined,
        data: {
            ...options.data,
            closeLabel: i18n.t('common.actions.close')
        }
    });
    rememberToastCreatedAt(id);
    return id;
}

function close(id?: string): void {
    if (id === undefined) {
        toastCreatedAt.clear();
    } else {
        toastCreatedAt.delete(id);
    }
    for (const manager of Object.values(appToastManagers)) {
        manager.close(id);
    }
}

export const toast = { add, close };
