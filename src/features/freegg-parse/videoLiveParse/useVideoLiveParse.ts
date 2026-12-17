import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { recordParseHistory } from '@/features/media-library/parseHistory';
import { consumeParsePrefill } from '@/features/media-library/parsePrefillStore';
import { userFacingErrorMessage } from '@/lib/errorDisplay';

import { freeggGet, freeggPost } from '../freeggApiRepository';
import {
    buildParseHistoryRow,
    buildParseRequest,
    detectTarget,
    resolvePlatform,
    toParseResult,
    unwrapData,
    type ParseMode,
    type ParsePlatform,
    type ParseResult,
    type ParseTarget
} from './VideoLiveParseModel';

export type VideoLiveParseController = {
    input: string;
    platform: ParsePlatform;
    mode: ParseMode;
    loading: boolean;
    result: ParseResult | null;
    error: string | null;
    setInputText: (text: string) => void;
    selectPlatform: (platform: ParsePlatform) => void;
    selectMode: (mode: ParseMode) => void;
    submit: () => void;
    selectPage: (cid: number) => void;
    paste: () => Promise<void>;
};

/**
 * 「视频/直播解析」页的状态与取数。
 *
 * - 输入变化时按链接预选平台 / 模式（`detectTarget`），手动点按钮后不再改写；
 * - 解析接口都是匿名的，所以一律 `auth: false`，不带网站账号登录态；
 * - 换输入或平台会作废在途的解析，慢响应不会盖掉新结果；
 * - 切换分P时用「产出当前结果的那次输入」重新解析，而不是输入框里的新文本；
 * - 解析成功后写一条「解析历史」，写失败不影响当前结果；
 * - 挂载时取走「下载管理」带过来的预填输入，填进输入框并直接解析一次。
 */
export function useVideoLiveParse(): VideoLiveParseController {
    const { t } = useTranslation();
    const [input, setInput] = useState('');
    const [platform, setPlatform] = useState<ParsePlatform>('bili');
    const [mode, setMode] = useState<ParseMode>('video');
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState<ParseResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const sequenceRef = useRef(0);
    const prefillAppliedRef = useRef(false);

    const resetResult = useCallback(() => {
        // 换了输入或平台后，在途的那次解析作废：它的结果不该再落进界面。
        sequenceRef.current += 1;
        setLoading(false);
        setResult(null);
        setError(null);
    }, []);

    const run = useCallback(
        async (target: ParseTarget, rawInput: string, cid: number | null) => {
            const sequence = sequenceRef.current + 1;
            sequenceRef.current = sequence;
            setLoading(true);
            setError(null);
            try {
                const request = buildParseRequest(target, rawInput, cid);
                // 解析接口不需要登录态：网站对匿名请求开放这四个路径。
                const response =
                    request.method === 'POST'
                        ? await freeggPost<unknown>(
                              request.path,
                              request.body,
                              false
                          )
                        : await freeggGet<unknown>(request.path, false);
                if (sequenceRef.current !== sequence) {
                    return;
                }
                const next = toParseResult(
                    target,
                    unwrapData(response),
                    rawInput
                );
                if (!next) {
                    setResult(null);
                    setError(t('view.freegg_video.unknown_error'));
                    return;
                }
                setResult(next);
                const historyRow = buildParseHistoryRow(next);
                if (historyRow) {
                    recordParseHistory(historyRow);
                }
            } catch (requestError) {
                if (sequenceRef.current !== sequence) {
                    return;
                }
                setResult(null);
                const fallback = t('view.freegg_video.unknown_error');
                const message = userFacingErrorMessage(requestError, fallback);
                // 网站没有给出说明（只剩状态码，如网关超时 522）时用通用提示，状态码附在后面。
                setError(
                    /^HTTP \d+$/.test(message)
                        ? `${fallback} (${message})`
                        : message
                );
            } finally {
                if (sequenceRef.current === sequence) {
                    setLoading(false);
                }
            }
        },
        [t]
    );

    useEffect(() => {
        if (prefillAppliedRef.current) {
            return;
        }
        prefillAppliedRef.current = true;
        // 「下载管理 → 重新解析」带过来的输入：填进输入框并直接解析一次。
        const text = consumeParsePrefill()?.trim();
        if (!text) {
            return;
        }
        const detected = detectTarget(text, {
            platform: 'bili',
            mode: 'video'
        });
        setInput(text);
        setPlatform(detected.platform);
        setMode(detected.mode);
        void run(detected, text, null);
    }, [run]);

    const setInputText = useCallback(
        (text: string) => {
            setInput(text);
            resetResult();
            const detected = detectTarget(text, { platform, mode });
            setPlatform(detected.platform);
            setMode(detected.mode);
        },
        [mode, platform, resetResult]
    );

    const selectPlatform = useCallback(
        (next: ParsePlatform) => {
            setPlatform(next);
            resetResult();
        },
        [resetResult]
    );

    const selectMode = useCallback(
        (next: ParseMode) => {
            setMode(next);
            setPlatform((current) => resolvePlatform(current, next));
            resetResult();
        },
        [resetResult]
    );

    const submit = useCallback(() => {
        // 粘贴来的分享文案常带首尾空白，去掉再发，否则服务端认不出链接。
        const text = input.trim();
        if (!text || loading) {
            return;
        }
        void run({ platform, mode }, text, null);
    }, [input, loading, mode, platform, run]);

    const selectPage = useCallback(
        (cid: number) => {
            if (loading || result?.kind !== 'bili-video') {
                return;
            }
            void run({ platform: 'bili', mode: 'video' }, result.input, cid);
        },
        [loading, result, run]
    );

    const paste = useCallback(async () => {
        try {
            const text = await navigator.clipboard.readText();
            if (text) {
                setInputText(text);
            }
        } catch {
            // WebView 不给读剪贴板时静默失败，用户自己 Ctrl+V 即可。
        }
    }, [setInputText]);

    return {
        input,
        platform,
        mode,
        loading,
        result,
        error,
        setInputText,
        selectPlatform,
        selectMode,
        submit,
        selectPage,
        paste
    };
}
