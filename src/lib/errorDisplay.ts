// 这个文件是底层工具，不能反过来依赖翻译服务（很多测试只替换了 react-i18next 的一部分，
// 在这里 import 翻译服务会让它们加载失败）。翻译函数由翻译服务在加载时注册进来。
type FallbackTranslator = (key: string) => string;

let fallbackTranslator: FallbackTranslator | null = null;

/** 注册「兜底提示」的翻译函数；翻译服务加载时调用一次。 */
export function setUserFacingErrorTranslator(
    translator: FallbackTranslator | null
) {
    fallbackTranslator = translator;
}

const DEFAULT_FALLBACK_MESSAGE = 'This action failed.';

const internalErrorPatterns = [
    /\bSQLite (?:query|non-query) failed\b/i,
    /\bTauri command failed\b/i,
    /\bDatabase error\b/i,
    /\bno such table\b/i
];

function normalizeErrorText(error: unknown) {
    if (typeof error === 'string') {
        return error.trim();
    }
    if (error instanceof Error) {
        return String(error.message || '').trim();
    }
    return String(error ?? '').trim();
}

function isInternalErrorText(value: unknown) {
    const text = normalizeErrorText(value);
    return internalErrorPatterns.some((pattern) => pattern.test(text));
}

export function userFacingErrorMessage(
    error: unknown,
    fallbackMessage?: string
) {
    const fallback = String(
        fallbackMessage ||
            fallbackTranslator?.('common.error.action_failed') ||
            DEFAULT_FALLBACK_MESSAGE
    ).trim();
    const text = normalizeErrorText(error);
    if (!text || isInternalErrorText(text)) {
        return fallback;
    }
    return text;
}
