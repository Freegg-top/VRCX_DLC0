/**
 * 「解析链接」弹窗的状态与取数。
 *
 * - 先按链接文本判断类型（`detectLink`），认不出的链接不发请求；
 * - 解析接口都是匿名的，所以一律 `auth: false`，不带网站账号登录态；
 * - 网易云走软件自己的匿名命令，歌单详情与歌曲详情都不需要登录；
 * - 每次解析带一个序号：换了输入、关闭弹窗或又点了一次解析，在途的旧结果不会盖掉新的；
 * - 解析成功后写一条「解析历史」（B站视频 / B站直播 / 抖音直播），写失败不影响结果。
 */

import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    freeggGet,
    freeggPost
} from '@/features/freegg-parse/freeggApiRepository';
import { recordParseHistory } from '@/features/media-library/parseHistory';
import {
    fetchPlaylistInfo,
    fetchTracks
} from '@/features/netease-music/client/neteaseClient';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { toast } from '@/services/toastService';

import {
    BILI_PARSE_PATH,
    buildBiliLiveInfoPath,
    buildBiliParseBody,
    buildDouyinRoomPath,
    buildParseHistoryRow,
    detectLink,
    toBiliLiveResult,
    toBiliVideoResult,
    toDouyinLiveResult,
    type DetectedLink,
    type LinkParseResult,
    type UnsupportedReason
} from './linkParseModel';

export type LinkParseOutcome =
    | { type: 'result'; result: LinkParseResult }
    | { type: 'unsupported'; reason: UnsupportedReason }
    /** 网易云短链：软件里拿不到跳转目标。 */
    | { type: 'shortlink'; url: string }
    | { type: 'error'; message: string };

export type LinkParseController = {
    input: string;
    setInput: (text: string) => void;
    loading: boolean;
    outcome: LinkParseOutcome | null;
    /** 解析一段文本（不经过输入框，带预填值打开时用）。 */
    parse: (text: string) => void;
    /** 解析输入框里的内容；正在解析时忽略。 */
    submit: () => void;
    paste: () => Promise<void>;
    /** 清空结果并作废在途的解析（关闭弹窗时用）。 */
    reset: () => void;
};

type ResolvableLink = Exclude<
    DetectedLink,
    { kind: 'unsupported' } | { kind: 'netease-shortlink' }
>;

/** 网站没给说明、只剩状态码（如网关超时 522）时把状态码附在通用提示后面。 */
function describeError(error: unknown, fallback: string): string {
    const message = userFacingErrorMessage(error, fallback);
    return /^HTTP \d+$/.test(message) ? `${fallback} (${message})` : message;
}

/** 网站返回 400「无法识别的链接」：输入本身没问题，只是它不是这一类。 */
function isUnrecognizedInputError(error: unknown): boolean {
    if (!(error instanceof Error) || error.name !== 'FreeggApiError') {
        return false;
    }
    return (error as { status?: unknown }).status === 400;
}

export function useLinkParse(): LinkParseController {
    const { t } = useTranslation();
    const [input, setInput] = useState('');
    const [loading, setLoading] = useState(false);
    const [outcome, setOutcome] = useState<LinkParseOutcome | null>(null);
    const sequenceRef = useRef(0);

    const reset = useCallback(() => {
        // 递增序号：在途的那次解析作废，迟到的结果不再写进状态。
        sequenceRef.current += 1;
        setLoading(false);
        setOutcome(null);
    }, []);

    const setInputText = useCallback(
        (text: string) => {
            setInput(text);
            // 换了输入：上一次的结果作废，在途的那次解析也作废。
            reset();
        },
        [reset]
    );

    const resolve = useCallback(
        async (detected: ResolvableLink): Promise<LinkParseResult> => {
            switch (detected.kind) {
                case 'bili-video': {
                    const parseVideo = (cid: number | null) =>
                        freeggPost<unknown>(
                            BILI_PARSE_PATH,
                            buildBiliParseBody(detected.requestInput, cid),
                            false
                        );
                    try {
                        const first = toBiliVideoResult(await parseVideo(null));
                        if (!first) {
                            throw new Error(t('view.link_parse.error_generic'));
                        }
                        const wanted =
                            detected.page === null
                                ? null
                                : (first.pages.find(
                                      (page) => page.page === detected.page
                                  ) ?? null);
                        if (!wanted || wanted.cid === first.cid) {
                            return first;
                        }
                        // 链接指定了分P：按那一P的 cid 再解析一次，直链才是那一P的。
                        return (
                            toBiliVideoResult(await parseVideo(wanted.cid)) ??
                            first
                        );
                    } catch (error) {
                        if (
                            !detected.shortLink ||
                            !isUnrecognizedInputError(error)
                        ) {
                            throw error;
                        }
                        // b23.tv 短链也可能指向直播间：点播认不出时按直播间再试一次。
                        const live = toBiliLiveResult(
                            await freeggGet<unknown>(
                                buildBiliLiveInfoPath(detected.requestInput),
                                false
                            )
                        );
                        if (!live) {
                            throw error;
                        }
                        return live;
                    }
                }
                case 'bili-live': {
                    const live = toBiliLiveResult(
                        await freeggGet<unknown>(
                            buildBiliLiveInfoPath(detected.requestInput),
                            false
                        )
                    );
                    if (!live) {
                        throw new Error(t('view.link_parse.error_generic'));
                    }
                    return live;
                }
                case 'douyin-live': {
                    const live = toDouyinLiveResult(
                        await freeggGet<unknown>(
                            buildDouyinRoomPath(detected.requestInput),
                            false
                        ),
                        detected.requestInput
                    );
                    if (!live) {
                        throw new Error(t('view.link_parse.error_generic'));
                    }
                    return live;
                }
                case 'netease-song': {
                    const [track] = await fetchTracks([detected.id]);
                    if (!track) {
                        throw new Error(
                            t('view.link_parse.netease_song_missing')
                        );
                    }
                    return { kind: 'netease-song', id: detected.id, track };
                }
                case 'netease-playlist': {
                    const info = await fetchPlaylistInfo(detected.id);
                    if (!info.name && info.trackCount === 0) {
                        throw new Error(
                            t('view.link_parse.netease_playlist_missing')
                        );
                    }
                    return {
                        kind: 'netease-playlist',
                        id: info.id > 0 ? info.id : detected.id,
                        name: info.name,
                        cover: info.cover || null,
                        creator: info.creator.nickname,
                        trackCount: info.trackCount
                    };
                }
            }
        },
        [t]
    );

    const run = useCallback(
        async (rawText: string) => {
            const text = rawText.trim();
            const sequence = sequenceRef.current + 1;
            sequenceRef.current = sequence;
            if (!text) {
                setLoading(false);
                setOutcome({
                    type: 'error',
                    message: t('view.link_parse.empty_input')
                });
                return;
            }
            const detected = detectLink(text);
            if (detected.kind === 'unsupported') {
                setLoading(false);
                setOutcome({ type: 'unsupported', reason: detected.reason });
                return;
            }
            if (detected.kind === 'netease-shortlink') {
                setLoading(false);
                setOutcome({ type: 'shortlink', url: detected.url });
                return;
            }
            setLoading(true);
            setOutcome(null);
            try {
                const result = await resolve(detected);
                if (sequenceRef.current !== sequence) {
                    return;
                }
                setOutcome({ type: 'result', result });
                // 记一条解析历史：同一条视频 / 直播间再解析就是更新那一条；写失败不影响结果。
                const historyRow = buildParseHistoryRow(result, text);
                if (historyRow) {
                    recordParseHistory(historyRow);
                }
            } catch (error) {
                if (sequenceRef.current !== sequence) {
                    return;
                }
                setOutcome({
                    type: 'error',
                    message: describeError(
                        error,
                        t('view.link_parse.error_generic')
                    )
                });
            } finally {
                if (sequenceRef.current === sequence) {
                    setLoading(false);
                }
            }
        },
        [resolve, t]
    );

    const parse = useCallback(
        (text: string) => {
            void run(text);
        },
        [run]
    );

    const submit = useCallback(() => {
        if (loading) {
            return;
        }
        parse(input);
    }, [input, loading, parse]);

    const paste = useCallback(async () => {
        try {
            const text = await navigator.clipboard.readText();
            if (text.trim()) {
                setInputText(text);
                return;
            }
            toast.add({
                type: 'error',
                title: t('view.link_parse.paste_empty')
            });
            return;
        } catch {
            // WebView 不给读剪贴板：提示用户自己 Ctrl+V。
        }
        toast.add({ type: 'error', title: t('view.link_parse.paste_failed') });
    }, [setInputText, t]);

    return {
        input,
        setInput: setInputText,
        loading,
        outcome,
        parse,
        submit,
        paste,
        reset
    };
}
