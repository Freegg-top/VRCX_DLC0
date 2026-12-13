/**
 * 本地视觉自检开关（关注玩家页的假数据）。
 *
 * 与 `src/mobile/preview/mockRuntime.ts` 同一套开关：
 * `VRCX_0_MOBILE_PREVIEW_MOCK=1` 构建 + URL 带 `?mock=1&watched=mock`
 * （想同时核对聚合态账号纹章再带 `&accounts=mock`）。
 *
 * 假数据本身在 `./mobileWatchedPreviewMock`，**只能被动态 import**：
 * 这里的守卫直接引用构建期常量 `__VRCX_0_MOBILE_PREVIEW_MOCK__`，
 * 正式构建里 `define` 把它折成 false，整个 `import()` 分支是死代码，
 * 产物里既没有那个 chunk，也没有那几百行假数据。
 */

const PREVIEW_MOCK_ENABLED =
    typeof __VRCX_0_MOBILE_PREVIEW_MOCK__ !== 'undefined' &&
    __VRCX_0_MOBILE_PREVIEW_MOCK__;

export function isMobileWatchedPreviewMockActive(): boolean {
    if (!PREVIEW_MOCK_ENABLED) {
        return false;
    }
    if (typeof window === 'undefined') {
        return false;
    }
    const params = new URLSearchParams(window.location.search);
    return params.has('mock') && params.get('watched') === 'mock';
}

/** 假数据模式下的命令替身；非假数据模式返回 null（调用方继续走真链路）。 */
export async function readMobileWatchedPreviewApi(): Promise<
    | (typeof import('./mobileWatchedPreviewMock'))['mobileWatchedPreviewApi']
    | null
> {
    if (!isMobileWatchedPreviewMockActive()) {
        return null;
    }
    return (await import('./mobileWatchedPreviewMock')).mobileWatchedPreviewApi;
}
