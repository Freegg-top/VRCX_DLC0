// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    ChatboxConfig,
    ChatboxFormats,
    ChatboxLimits,
    ChatboxPage,
    ChatboxVariable
} from '@/platform/tauri/bindings';

const mocks = vi.hoisted(() => ({
    editorStateGet: vi.fn(),
    configSet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appChatboxEditorStateGet: mocks.editorStateGet,
        appChatboxConfigSet: mocks.configSet
    }
}));

import { useNeteaseChatboxLink } from './useNeteaseChatboxLink';

const LINK_KEY = 'VRCX_0_NeteaseChatboxLink';
const ENABLED_BY_US_KEY = 'VRCX_0_NeteaseChatboxLinkEnabledByUs';

const FORMATS: ChatboxFormats = {
    hour12: false,
    showSeconds: false,
    cpuDecimals: 0,
    memory: 'percent',
    memoryDecimals: 0,
    memoryUnit: 'gb',
    mediaMaxChars: 0,
    gpuDecimals: 0,
    vram: 'percent',
    vramDecimals: 0,
    vramUnit: 'gb',
    temperatureUnit: 'celsius',
    progress: 'line'
};

const LIMITS: ChatboxLimits = {
    maxChars: 144,
    maxPages: 4,
    maxLinesPerPage: 4,
    maxTemplateChars: 100,
    maxDecimals: 2,
    maxAfkTextChars: 100,
    maxQuickPhrases: 10,
    minPageSeconds: 3,
    maxPageSeconds: 30
};

const VARIABLES: ChatboxVariable[] = [
    'time',
    'track',
    'title',
    'artist',
    'album',
    'progress',
    'position',
    'duration',
    'cpu',
    'memory'
];

function page(id: string, overrides: Partial<ChatboxPage> = {}): ChatboxPage {
    return { id, enabled: true, seconds: 8, lines: [], ...overrides };
}

function config(overrides: Partial<ChatboxConfig> = {}): ChatboxConfig {
    return {
        enabled: true,
        statusEnabled: true,
        pages: [],
        afk: { text: '', showDuration: true, autoWhenHeadsetRemoved: true },
        messages: {
            typingIndicator: true,
            notifySound: false,
            quickPhrases: []
        },
        oscHost: '127.0.0.1',
        oscPort: 9000,
        ...overrides
    };
}

function editorState(
    overrides: {
        config?: ChatboxConfig;
        limits?: ChatboxLimits;
        variables?: ChatboxVariable[];
    } = {}
) {
    return {
        config: overrides.config ?? config(),
        limits: overrides.limits ?? LIMITS,
        variables: overrides.variables ?? VARIABLES,
        defaultFormats: FORMATS
    };
}

function renderLink() {
    return renderHook(() => useNeteaseChatboxLink());
}

beforeEach(() => {
    localStorage.clear();
    mocks.editorStateGet.mockReset();
    mocks.configSet.mockReset();
    mocks.configSet.mockImplementation(async (next: ChatboxConfig) => next);
});

afterEach(() => {
    cleanup();
});

describe('useNeteaseChatboxLink 启动同步', () => {
    it('没有存储键：未同步', async () => {
        mocks.editorStateGet.mockResolvedValue(editorState());
        const { result } = renderLink();

        await waitFor(() => expect(result.current.supported).toBe(true));
        expect(result.current.linked).toBe(false);
        expect(result.current.error).toBeNull();
    });

    it('存储键在、配置里也还有这一页：已同步', async () => {
        localStorage.setItem(LINK_KEY, '1');
        mocks.editorStateGet.mockResolvedValue(
            editorState({
                config: config({
                    pages: [page('other'), page('netease-now-playing')]
                })
            })
        );
        const { result } = renderLink();

        await waitFor(() => expect(result.current.linked).toBe(true));
        expect(result.current.supported).toBe(true);
        expect(localStorage.getItem(LINK_KEY)).toBe('1');
    });

    it('存储键在但页面被手动删掉了：未同步，并清掉存储键', async () => {
        localStorage.setItem(LINK_KEY, '1');
        mocks.editorStateGet.mockResolvedValue(
            editorState({ config: config({ pages: [page('other')] }) })
        );
        const { result } = renderLink();

        await waitFor(() => expect(result.current.supported).toBe(true));
        expect(result.current.linked).toBe(false);
        expect(localStorage.getItem(LINK_KEY)).toBeNull();
    });

    it('读不到编辑器状态（不在程序壳里）：不支持，也不抛错', async () => {
        localStorage.setItem(LINK_KEY, '1');
        mocks.editorStateGet.mockRejectedValue(new Error('not in shell'));
        const { result } = renderLink();

        await waitFor(() =>
            expect(mocks.editorStateGet).toHaveBeenCalledTimes(1)
        );
        expect(result.current.supported).toBe(false);
        expect(result.current.linked).toBe(false);
        expect(result.current.error).toBeNull();
    });

    it('模板变量不全：不支持', async () => {
        mocks.editorStateGet.mockResolvedValue(
            editorState({ variables: ['track', 'progress'] })
        );
        const { result } = renderLink();

        await waitFor(() =>
            expect(mocks.editorStateGet).toHaveBeenCalledTimes(1)
        );
        expect(result.current.supported).toBe(false);
    });
});

describe('useNeteaseChatboxLink 打开', () => {
    it('追加「正在播放」页，聊天框原本没开就顺手打开，并记下两个存储键', async () => {
        mocks.editorStateGet.mockResolvedValue(
            editorState({
                config: config({ enabled: false, pages: [page('other')] })
            })
        );
        const { result } = renderLink();
        await waitFor(() => expect(result.current.supported).toBe(true));

        await act(async () => {
            await result.current.setLinked(true);
        });

        expect(result.current.linked).toBe(true);
        expect(result.current.error).toBeNull();
        expect(result.current.busy).toBe(false);

        const saved = mocks.configSet.mock.calls[0][0] as ChatboxConfig;
        expect(saved.enabled).toBe(true);
        expect(saved.pages.map((item) => item.id)).toEqual([
            'other',
            'netease-now-playing'
        ]);
        const added = saved.pages[1];
        expect(added.enabled).toBe(true);
        expect(added.seconds).toBe(10);
        expect(added.lines.map((line) => [line.id, line.template])).toEqual([
            ['netease-now-playing-title', '♪ {track}'],
            ['netease-now-playing-progress', '{progress} {position}/{duration}']
        ]);
        expect(added.lines[0].formats).toEqual(FORMATS);
        expect(added.lines[1].formats).toEqual(FORMATS);

        expect(localStorage.getItem(LINK_KEY)).toBe('1');
        expect(localStorage.getItem(ENABLED_BY_US_KEY)).toBe('1');
    });

    it('聊天框原本就开着：不记「是我们开的」；同 id 的旧页先去掉再追加', async () => {
        mocks.editorStateGet.mockResolvedValue(
            editorState({
                config: config({
                    enabled: true,
                    pages: [page('netease-now-playing', { seconds: 3 })]
                })
            })
        );
        const { result } = renderLink();
        await waitFor(() => expect(result.current.supported).toBe(true));

        await act(async () => {
            await result.current.setLinked(true);
        });

        const saved = mocks.configSet.mock.calls[0][0] as ChatboxConfig;
        expect(saved.pages).toHaveLength(1);
        expect(saved.pages[0].seconds).toBe(10);
        expect(localStorage.getItem(LINK_KEY)).toBe('1');
        expect(localStorage.getItem(ENABLED_BY_US_KEY)).toBeNull();
    });

    it('每页停留秒数夹到编辑器给出的范围内', async () => {
        mocks.editorStateGet.mockResolvedValue(
            editorState({
                limits: { ...LIMITS, minPageSeconds: 12, maxPageSeconds: 20 }
            })
        );
        const { result } = renderLink();
        await waitFor(() => expect(result.current.supported).toBe(true));

        await act(async () => {
            await result.current.setLinked(true);
        });

        const saved = mocks.configSet.mock.calls[0][0] as ChatboxConfig;
        expect(saved.pages[0].seconds).toBe(12);
    });

    it('页数已达上限：不加页、给出说明、保持未同步', async () => {
        mocks.editorStateGet.mockResolvedValue(
            editorState({
                config: config({
                    pages: [page('a'), page('b'), page('c'), page('d')]
                })
            })
        );
        const { result } = renderLink();
        await waitFor(() => expect(result.current.supported).toBe(true));

        await act(async () => {
            await result.current.setLinked(true);
        });

        expect(mocks.configSet).not.toHaveBeenCalled();
        expect(result.current.error).toBe(
            'view.netease_client.chatbox_link_page_limit'
        );
        expect(result.current.linked).toBe(false);
        expect(localStorage.getItem(LINK_KEY)).toBeNull();
    });
});

describe('useNeteaseChatboxLink 关闭', () => {
    it('移除这一页；聊天框是我们开的且没有其它启用的页面时关回去；删除两个存储键', async () => {
        localStorage.setItem(LINK_KEY, '1');
        localStorage.setItem(ENABLED_BY_US_KEY, '1');
        mocks.editorStateGet.mockResolvedValue(
            editorState({
                config: config({
                    enabled: true,
                    pages: [
                        page('other', { enabled: false }),
                        page('netease-now-playing')
                    ]
                })
            })
        );
        const { result } = renderLink();
        await waitFor(() => expect(result.current.linked).toBe(true));

        await act(async () => {
            await result.current.setLinked(false);
        });

        const saved = mocks.configSet.mock.calls[0][0] as ChatboxConfig;
        expect(saved.pages.map((item) => item.id)).toEqual(['other']);
        expect(saved.enabled).toBe(false);
        expect(result.current.linked).toBe(false);
        expect(localStorage.getItem(LINK_KEY)).toBeNull();
        expect(localStorage.getItem(ENABLED_BY_US_KEY)).toBeNull();
    });

    it('还有其它启用的页面：只移除这一页，聊天框保持开着', async () => {
        localStorage.setItem(LINK_KEY, '1');
        localStorage.setItem(ENABLED_BY_US_KEY, '1');
        mocks.editorStateGet.mockResolvedValue(
            editorState({
                config: config({
                    enabled: true,
                    pages: [page('other'), page('netease-now-playing')]
                })
            })
        );
        const { result } = renderLink();
        await waitFor(() => expect(result.current.linked).toBe(true));

        await act(async () => {
            await result.current.setLinked(false);
        });

        const saved = mocks.configSet.mock.calls[0][0] as ChatboxConfig;
        expect(saved.pages.map((item) => item.id)).toEqual(['other']);
        expect(saved.enabled).toBe(true);
        expect(result.current.linked).toBe(false);
    });

    it('聊天框不是我们开的：不改 enabled', async () => {
        localStorage.setItem(LINK_KEY, '1');
        mocks.editorStateGet.mockResolvedValue(
            editorState({
                config: config({
                    enabled: true,
                    pages: [page('netease-now-playing')]
                })
            })
        );
        const { result } = renderLink();
        await waitFor(() => expect(result.current.linked).toBe(true));

        await act(async () => {
            await result.current.setLinked(false);
        });

        const saved = mocks.configSet.mock.calls[0][0] as ChatboxConfig;
        expect(saved.pages).toEqual([]);
        expect(saved.enabled).toBe(true);
    });
});

describe('useNeteaseChatboxLink 失败', () => {
    it('写配置失败：给出说明、保持原来的状态、不写存储键', async () => {
        mocks.editorStateGet.mockResolvedValue(
            editorState({ config: config({ enabled: false }) })
        );
        mocks.configSet.mockRejectedValue(new Error('后端不可用'));
        const { result } = renderLink();
        await waitFor(() => expect(result.current.supported).toBe(true));

        await act(async () => {
            await result.current.setLinked(true);
        });

        expect(result.current.error).toBe(
            'view.netease_client.chatbox_link_failed'
        );
        expect(result.current.linked).toBe(false);
        expect(result.current.busy).toBe(false);
        expect(localStorage.getItem(LINK_KEY)).toBeNull();
        expect(localStorage.getItem(ENABLED_BY_US_KEY)).toBeNull();
    });

    it('读编辑器状态失败：给出说明、保持原来的状态', async () => {
        mocks.editorStateGet.mockRejectedValue(new Error('后端不可用'));
        const { result } = renderLink();

        await act(async () => {
            await result.current.setLinked(true);
        });

        expect(result.current.error).toBe(
            'view.netease_client.chatbox_link_failed'
        );
        expect(result.current.linked).toBe(false);
        expect(mocks.configSet).not.toHaveBeenCalled();
    });
});
