// 「同步到 VRChat 聊天框」开关的状态与动作。
//
// 打开：往聊天框配置里加一页「正在播放」（页面 / 行的 id 和模板都固定），聊天框原本没开就顺手
// 打开，并在本地存储里记两个键——一个表示「已同步」，一个表示「聊天框是我们打开的」。
// 关闭：把这一页拿掉；只有当聊天框是我们打开的、而且拿掉之后没有任何启用的页面时，才把聊天框关回去。
//
// 这里只改聊天框自己的配置，不碰网易云账号，也不发任何聊天框内容。

import { useCallback, useEffect, useState } from 'react';

import {
    readStoredText,
    removeStored,
    writeStoredText
} from '@/lib/browserStorage';
import {
    commands,
    type ChatboxConfig,
    type ChatboxEditorState,
    type ChatboxLimits,
    type ChatboxPage,
    type ChatboxVariable
} from '@/platform/tauri/bindings';

/** 「正在播放」这一页在聊天框配置里的固定 id。 */
export const NETEASE_NOW_PLAYING_PAGE_ID = 'netease-now-playing';
const TITLE_LINE_ID = 'netease-now-playing-title';
const PROGRESS_LINE_ID = 'netease-now-playing-progress';
const TITLE_TEMPLATE = '♪ {track}';
const PROGRESS_TEMPLATE = '{progress} {position}/{duration}';
/** 这一页在聊天框里停留的秒数（会被夹到编辑器给出的范围内）。 */
const PAGE_SECONDS = 10;

const LINK_KEY = 'VRCX_0_NeteaseChatboxLink';
const ENABLED_BY_US_KEY = 'VRCX_0_NeteaseChatboxLinkEnabledByUs';

/** 这一页用到的模板变量；编辑器状态里缺一个就不支持。 */
const REQUIRED_VARIABLES: readonly ChatboxVariable[] = [
    'track',
    'progress',
    'position',
    'duration'
];

/** 失败说明的 i18n 键：组件里再翻译。 */
export const CHATBOX_LINK_TEXT_KEYS = {
    unsupported: 'view.netease_client.chatbox_link_unsupported',
    pageLimit: 'view.netease_client.chatbox_link_page_limit',
    failed: 'view.netease_client.chatbox_link_failed'
} as const;

export type NeteaseChatboxLink = {
    /** 聊天框编辑器状态拿得到、且四个模板变量都在时才支持。 */
    supported: boolean;
    /** 「正在播放」这一页是否已经在聊天框配置里。 */
    linked: boolean;
    /** 正在读 / 写聊天框配置。 */
    busy: boolean;
    /** 失败说明（i18n 键）；没有失败时为 null。 */
    error: string | null;
    setLinked(next: boolean): Promise<void>;
};

/** 每页停留秒数夹到编辑器给出的范围内；范围不可用时按默认的来。 */
function pageSeconds(limits: ChatboxLimits): number {
    const min = limits.minPageSeconds;
    const max = limits.maxPageSeconds;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
        return PAGE_SECONDS;
    }
    return Math.min(Math.max(PAGE_SECONDS, min), max);
}

function isSupported(state: ChatboxEditorState): boolean {
    return REQUIRED_VARIABLES.every((variable) =>
        state.variables.includes(variable)
    );
}

/** 「正在播放」页：两行，格式用编辑器给的默认格式。 */
function buildPage(state: ChatboxEditorState): ChatboxPage {
    return {
        id: NETEASE_NOW_PLAYING_PAGE_ID,
        enabled: true,
        seconds: pageSeconds(state.limits),
        lines: [
            {
                id: TITLE_LINE_ID,
                template: TITLE_TEMPLATE,
                formats: { ...state.defaultFormats }
            },
            {
                id: PROGRESS_LINE_ID,
                template: PROGRESS_TEMPLATE,
                formats: { ...state.defaultFormats }
            }
        ]
    };
}

/**
 * 别的页面里是否已经有「正在播放」的内容（模板里用了 {track}）。
 * 用户自己已经配过的话，打开开关只需要把聊天框打开，不再重复加一页。
 */
function hasOtherNowPlaying(pages: ChatboxPage[]): boolean {
    return pages.some(
        (page) =>
            page.id !== NETEASE_NOW_PLAYING_PAGE_ID &&
            page.enabled &&
            page.lines.some((line) => line.template.includes('{track}'))
    );
}

export function useNeteaseChatboxLink(): NeteaseChatboxLink {
    const [supported, setSupported] = useState(false);
    const [linked, setLinkedState] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // 启动时同步一次：存储键在、配置里也还有这一页才算「已同步」
    useEffect(() => {
        let active = true;
        void (async () => {
            try {
                const state = await commands.appChatboxEditorStateGet();
                const stored = readStoredText(LINK_KEY) !== null;
                const hasPage =
                    state.config.pages.some(
                        (page) => page.id === NETEASE_NOW_PLAYING_PAGE_ID
                    ) ||
                    (state.config.enabled &&
                        hasOtherNowPlaying(state.config.pages));
                if (stored && !hasPage) {
                    // 用户在聊天框设置页里手动删掉了这一页：按没打开处理，把键清掉
                    removeStored(LINK_KEY);
                }
                if (!active) {
                    return;
                }
                setSupported(isSupported(state));
                setLinkedState(stored && hasPage);
            } catch {
                // 不在程序壳里（单测 / 浏览器预览）：不支持，也不抛错
                if (!active) {
                    return;
                }
                setSupported(false);
                setLinkedState(false);
            }
        })();
        return () => {
            active = false;
        };
    }, []);

    const setLinked = useCallback(async (next: boolean) => {
        setBusy(true);
        setError(null);
        try {
            const state = await commands.appChatboxEditorStateGet();
            if (!isSupported(state)) {
                setError(CHATBOX_LINK_TEXT_KEYS.unsupported);
                return;
            }
            // 同 id 的旧页先去掉，再按需要追加新的
            const pages = state.config.pages.filter(
                (page) => page.id !== NETEASE_NOW_PLAYING_PAGE_ID
            );
            if (next && !hasOtherNowPlaying(pages)) {
                if (pages.length + 1 > state.limits.maxPages) {
                    setError(CHATBOX_LINK_TEXT_KEYS.pageLimit);
                    return;
                }
                pages.push(buildPage(state));
            }

            let config: ChatboxConfig = { ...state.config, pages };
            // 打开时聊天框原本没开：顺手打开（记不记账在写完之后）
            const enabledByUs = next && !state.config.enabled;
            if (enabledByUs) {
                config = { ...config, enabled: true };
            }
            if (!next) {
                // 关闭：只有聊天框是我们开的、而且拿掉这一页后没有启用的页面了，才关回去
                const ours = readStoredText(ENABLED_BY_US_KEY) !== null;
                if (ours && !pages.some((page) => page.enabled)) {
                    config = { ...config, enabled: false };
                }
            }

            await commands.appChatboxConfigSet(config);

            if (next) {
                writeStoredText(LINK_KEY, '1');
                if (enabledByUs) {
                    writeStoredText(ENABLED_BY_US_KEY, '1');
                }
            } else {
                removeStored(LINK_KEY);
                removeStored(ENABLED_BY_US_KEY);
            }
            setSupported(true);
            setLinkedState(next);
        } catch {
            // 任何一步失败都只给说明，不动原来的状态
            setError(CHATBOX_LINK_TEXT_KEYS.failed);
        } finally {
            setBusy(false);
        }
    }, []);

    return { supported, linked, busy, error, setLinked };
}
