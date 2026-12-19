// 频道 → VRChat 聊天框：开关与聊天框配置的读写。
//
// 两个开关都默认关闭，状态记在本地存储里：
//   1. 「同步到 VRChat 聊天框」：往聊天框配置里加一页「频道状态」（一行 {channelstatus}），
//      聊天框原本没开就顺手打开；关掉时把这一页拿掉，只有聊天框是我们打开的、而且拿掉之后
//      没有任何启用的页面时才把它关回去（做法与网易云的「同步到 VRChat 聊天框」一致）。
//   2. 「互动提醒发到聊天框」：只记开关，发送逻辑在 `ChannelChatboxFeed`。
//
// 这里只和聊天框打交道，不碰云端。

import { create } from 'zustand';

import {
    readStoredText,
    removeStored,
    writeStoredText
} from '@/lib/browserStorage';
import { commands } from '@/platform/tauri/bindings';

export const CHANNEL_CHATBOX_KEYS = {
    statusLinked: 'VRCX_0_ChannelChatboxLinked',
    enabledByUs: 'VRCX_0_ChannelChatboxEnabledByUs',
    notify: 'VRCX_0_ChannelChatboxNotify'
} as const;

/** 「频道状态」这一页在聊天框配置里的固定 id。 */
export const CHANNEL_STATUS_PAGE_ID = 'channel-status';
const STATUS_LINE_ID = 'channel-status-line';
const STATUS_TEMPLATE = '{channelstatus}';
const PAGE_SECONDS = 10;

/** 两次互动提醒之间的最小间隔；间隔内的提醒直接丢弃（不排队，避免积压后连发）。 */
export const CHATBOX_NOTIFY_MIN_INTERVAL_MS = 5000;

/** 失败说明的 i18n 键。 */
export const CHANNEL_CHATBOX_TEXT_KEYS = {
    unsupported: 'view.channel.chatbox.unsupported',
    pageLimit: 'view.channel.chatbox.page_limit',
    failed: 'view.channel.chatbox.failed'
} as const;

export type ChannelChatboxCommands = Pick<
    typeof commands,
    'appChatboxEditorStateGet' | 'appChatboxConfigSet'
>;

function readFlag(key: string): boolean {
    try {
        return readStoredText(key) === '1';
    } catch {
        return false;
    }
}

function writeFlag(key: string, on: boolean): void {
    try {
        if (on) {
            writeStoredText(key, '1');
        } else {
            removeStored(key);
        }
    } catch {
        // 本地存储不可用时只影响「下次启动记不住开关」
    }
}

/** 聊天框这一页的停留秒数，夹到编辑器给出的范围内。 */
function pageSeconds(limits: {
    minPageSeconds: number;
    maxPageSeconds: number;
}): number {
    const min = limits.minPageSeconds;
    const max = limits.maxPageSeconds;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
        return PAGE_SECONDS;
    }
    return Math.min(Math.max(PAGE_SECONDS, min), max);
}

/**
 * 打开 / 关闭「频道状态」页。失败时抛出 `CHANNEL_CHATBOX_TEXT_KEYS` 里的一个键。
 */
export async function applyChannelStatusLink(
    channelCommands: ChannelChatboxCommands,
    next: boolean
): Promise<void> {
    const state = await channelCommands.appChatboxEditorStateGet();
    if (next && !state.variables.includes('channelstatus')) {
        throw new Error(CHANNEL_CHATBOX_TEXT_KEYS.unsupported);
    }
    // 同 id 的旧页先去掉，再按需要追加新的
    const pages = state.config.pages.filter(
        (page) => page.id !== CHANNEL_STATUS_PAGE_ID
    );
    if (next) {
        if (pages.length + 1 > state.limits.maxPages) {
            throw new Error(CHANNEL_CHATBOX_TEXT_KEYS.pageLimit);
        }
        pages.push({
            id: CHANNEL_STATUS_PAGE_ID,
            enabled: true,
            seconds: pageSeconds(state.limits),
            lines: [
                {
                    id: STATUS_LINE_ID,
                    template: STATUS_TEMPLATE,
                    formats: { ...state.defaultFormats }
                }
            ]
        });
    }
    let config = { ...state.config, pages };
    // 打开时聊天框原本没开：顺手打开（记不记账在写完之后）
    const enabledByUs = next && !state.config.enabled;
    if (enabledByUs) {
        config = { ...config, enabled: true };
    }
    if (!next && readFlag(CHANNEL_CHATBOX_KEYS.enabledByUs)) {
        // 关闭：只有聊天框是我们开的、而且拿掉这一页后没有启用的页面了，才关回去
        if (!pages.some((page) => page.enabled)) {
            config = { ...config, enabled: false };
        }
    }
    await channelCommands.appChatboxConfigSet(config);
    writeFlag(CHANNEL_CHATBOX_KEYS.statusLinked, next);
    writeFlag(
        CHANNEL_CHATBOX_KEYS.enabledByUs,
        enabledByUs || (next && readFlag(CHANNEL_CHATBOX_KEYS.enabledByUs))
    );
}

export type ChannelChatboxSettingsState = {
    /** 编辑器状态里已有 {channelstatus} 这个变量时才支持「同步」开关。 */
    supported: boolean;
    statusLinked: boolean;
    notifyEnabled: boolean;
    busy: boolean;
    /** 失败说明的 i18n 键；没有失败时为 null。 */
    error: string | null;
    /** 启动时读一次聊天框配置，校正「已同步」状态。 */
    init(): Promise<void>;
    setStatusLinked(next: boolean): Promise<void>;
    setNotifyEnabled(next: boolean): Promise<void>;
};

export const useChannelChatboxSettings = create<ChannelChatboxSettingsState>()(
    (set) => ({
        supported: false,
        statusLinked: readFlag(CHANNEL_CHATBOX_KEYS.statusLinked),
        notifyEnabled: readFlag(CHANNEL_CHATBOX_KEYS.notify),
        busy: false,
        error: null,

        async init() {
            try {
                const state = await commands.appChatboxEditorStateGet();
                const stored = readFlag(CHANNEL_CHATBOX_KEYS.statusLinked);
                const hasPage = state.config.pages.some(
                    (page) => page.id === CHANNEL_STATUS_PAGE_ID
                );
                if (stored && !hasPage) {
                    // 用户在聊天框设置页里手动删掉了这一页：按没打开处理
                    writeFlag(CHANNEL_CHATBOX_KEYS.statusLinked, false);
                }
                set({
                    supported: state.variables.includes('channelstatus'),
                    statusLinked: stored && hasPage
                });
            } catch {
                // 不在程序壳里（单测 / 浏览器预览）：不支持，也不抛错
                set({ supported: false, statusLinked: false });
            }
        },

        async setStatusLinked(next) {
            set({ busy: true, error: null });
            try {
                await applyChannelStatusLink(commands, next);
                set({ statusLinked: next, supported: true });
            } catch (error) {
                const key =
                    error instanceof Error &&
                    Object.values(CHANNEL_CHATBOX_TEXT_KEYS).includes(
                        error.message as (typeof CHANNEL_CHATBOX_TEXT_KEYS)[keyof typeof CHANNEL_CHATBOX_TEXT_KEYS]
                    )
                        ? error.message
                        : CHANNEL_CHATBOX_TEXT_KEYS.failed;
                set({ error: key });
            } finally {
                set({ busy: false });
            }
        },

        async setNotifyEnabled(next) {
            writeFlag(CHANNEL_CHATBOX_KEYS.notify, next);
            set({ notifyEnabled: next });
        }
    })
);

/** 仅测试用。 */
export function resetChannelChatboxSettingsForTests(): void {
    useChannelChatboxSettings.setState({
        supported: false,
        statusLinked: false,
        notifyEnabled: false,
        busy: false,
        error: null
    });
}

/**
 * 互动提醒的节流：两次发送至少间隔 `minIntervalMs`，间隔内的提醒直接丢弃。
 * 返回的函数返回「要不要发这一条」。
 */
export function createNotifyThrottle(
    minIntervalMs: number = CHATBOX_NOTIFY_MIN_INTERVAL_MS,
    now: () => number = () => Date.now()
): (line: string) => boolean {
    let lastAt: number | null = null;
    return (line) => {
        if (!line) {
            return false;
        }
        const at = now();
        if (lastAt !== null && at - lastAt < minIntervalMs) {
            return false;
        }
        lastAt = at;
        return true;
    };
}
