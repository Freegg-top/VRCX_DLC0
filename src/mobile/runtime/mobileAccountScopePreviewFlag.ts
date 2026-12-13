/**
 * 本地视觉自检开关（账号范围的假数据）。
 *
 * 与 `src/mobile/preview/mockRuntime.ts` 同一套开关：
 * `VRCX_0_MOBILE_PREVIEW_MOCK=1` 构建 + URL 带 `?mock=1&accounts=mock`。
 *
 * 假数据本身在 `./mobileAccountScopePreviewMock`，**只能被动态 import**：
 * 这里的守卫直接引用构建期常量 `__VRCX_0_MOBILE_PREVIEW_MOCK__`，
 * 正式构建里 `define` 把它折成 false，整个 `import()` 分支是死代码，
 * 产物里既没有那个 chunk，也没有那几百行假数据。
 */

const PREVIEW_MOCK_ENABLED =
    typeof __VRCX_0_MOBILE_PREVIEW_MOCK__ !== 'undefined' &&
    __VRCX_0_MOBILE_PREVIEW_MOCK__;

export function isMobileAccountScopePreviewMockActive(): boolean {
    if (!PREVIEW_MOCK_ENABLED) {
        return false;
    }
    if (typeof window === 'undefined') {
        return false;
    }
    const params = new URLSearchParams(window.location.search);
    return params.has('mock') && params.get('accounts') === 'mock';
}

/** 假数据模式下灌入账号范围镜像；非假数据模式返回 false（调用方继续走真链路）。 */
export async function loadMobileAccountScopePreviewMock(): Promise<boolean> {
    if (!PREVIEW_MOCK_ENABLED || !isMobileAccountScopePreviewMockActive()) {
        return false;
    }
    const mock = await import('./mobileAccountScopePreviewMock');
    mock.installMobileAccountScopePreviewMock();
    return true;
}
