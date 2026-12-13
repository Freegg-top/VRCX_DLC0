import fs from 'node:fs';
import { resolve } from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import browserslist from 'browserslist';
import { browserslistToTargets } from 'lightningcss';
import { defineConfig, type Plugin } from 'vite';

/**
 * 移动端（安卓 WebView）构建配置。
 *
 * 与桌面 `vite.config.mts` 的差异：
 * - 入口是 `mobile.html`，产物在 `dist-mobile/`（桌面仍是 `dist/`）；
 * - 编译目标固定为安卓 WebView（Chromium 内核），不再按构建机平台选 Edge/Safari；
 * - 不打包任何字体文件（桌面为还原观感打包 Inter / Noto CJK，约 +21.7MB），
 *   改用系统字体栈，由 `createMobileCssPolicyPlugin` 在构建期剥掉字体入口；
 * - Tailwind 扫描源收窄到 `src/mobile` + 共享 UI/工具模块，避免把桌面整站的
 *   工具类（桌面 CSS 约 410KB）带进手机包。
 *
 * 桌面配置与桌面源码一律不改：主题变量体系仍然只有 `src/styles/globals.css` 一份来源，
 * 手机端只是在构建期把它内联进 `src/mobile/styles/mobile.css` 并改写三处（见下）。
 */

const MOBILE_HTML_ENTRY = 'mobile.html';
const MOBILE_OUT_DIR = 'dist-mobile';
const MOBILE_DEV_PORT = 9100;

/** 安卓 System WebView 是可更新的 Chromium；chrome100 覆盖 Android 7+ 的现役机型。 */
const DEFAULT_ANDROID_WEBVIEW_TARGET = 'chrome100';

const DESKTOP_GLOBALS_CSS_PATH = resolve(
    import.meta.dirname,
    'src/styles/globals.css'
);
const MOBILE_ENTRY_CSS_ID = /[\\/]src[\\/]mobile[\\/]styles[\\/]mobile\.css$/;
const GLOBALS_IMPORT_STATEMENT = `@import '../../styles/globals.css';`;
const DESKTOP_TAILWIND_IMPORT = `@import 'tailwindcss' source("../");`;

/**
 * 只给移动端保留的 Tailwind 扫描源：shadcn 组件（src/ui）与其余被移动端复用的
 * 纯工具模块。桌面组件（src/components、src/features、src/app）不进手机包。
 *
 * 路径基准是**内联后**的入口 `src/mobile/styles/mobile.css`：
 * `../` = `src/mobile`，`../../ui` = `src/ui`。
 */
const MOBILE_TAILWIND_IMPORT = [
    `@import 'tailwindcss' source("../");`,
    '@source "../../ui/shadcn/button.tsx";',
    '@source "../../ui/shadcn/spinner.tsx";',
    '@source "../../lib";',
    '@source "../../shared";',
    '@source "../../domain";'
].join('\n');

function getAndroidWebViewBuildTarget() {
    const override = process.env['VRCX_0_MOBILE_WEBVIEW_TARGET']?.trim();
    const viteTarget = override || DEFAULT_ANDROID_WEBVIEW_TARGET;
    const match = /^chrome(\d+)$/.exec(viteTarget);
    if (!match) {
        throw new Error(
            `Unsupported VRCX_0_MOBILE_WEBVIEW_TARGET: ${viteTarget}`
        );
    }
    return {
        vite: viteTarget,
        browserslist: `Chrome ${match[1]}`
    };
}

/**
 * 把桌面 `globals.css` 改写成手机端可用的版本（构建期，不落地任何文件）。
 *
 * 1. 去掉两条字体入口（`@fontsource-variable/geist` / `./fonts.css`），
 *    手机端不打包字体，字体栈由 `mobile.css` 的系统字体变量提供；
 * 2. Tailwind 扫描源从整个 `src/` 收窄到 `src/mobile` + 共享 UI/工具模块；
 * 3. 内联之后相对路径的基准从 `src/styles` 变成 `src/mobile/styles`，
 *    因此 `./x` / `../x` 统一改成 `../../styles/x` / `../../x`。
 *
 * 主题变量、暗色 token、shadcn 映射一字不改，仍然只有一份来源。
 */
function rewriteDesktopGlobalsCss(source: string): string {
    const rewritten = source
        .replace(/^@import\s+'@fontsource[^']*';\s*$/gm, '')
        .replace(/^@import\s+'\.\/fonts\.css';\s*$/gm, '')
        .replace(DESKTOP_TAILWIND_IMPORT, MOBILE_TAILWIND_IMPORT)
        .replace(/@import\s+'\.\//g, `@import '../../styles/`)
        .replace(/url\(\s*(['"]?)\.\.\//g, 'url($1../../');

    assertNoUnhandledRelativeReferences(rewritten);
    return rewritten;
}

/** 安全网：内联后不允许再出现基准不明的相对引用，否则直接失败而不是悄悄产出坏 CSS。 */
function assertNoUnhandledRelativeReferences(css: string): void {
    for (const match of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
        const reference = match[2];
        if (
            reference.startsWith('data:') ||
            reference.startsWith('/') ||
            /^[a-z][a-z0-9+.-]*:/i.test(reference)
        ) {
            continue;
        }
        if (!reference.startsWith('../../')) {
            throw new Error(
                `[vrcx-0-mobile-css] unhandled relative url() after inlining desktop globals.css: ${JSON.stringify(reference)}`
            );
        }
    }
    for (const match of css.matchAll(/@import\s+(['"])([^'"]+)\1/g)) {
        const reference = match[2];
        if (reference.startsWith('../../') || !reference.startsWith('.')) {
            continue;
        }
        throw new Error(
            `[vrcx-0-mobile-css] unhandled relative @import after inlining desktop globals.css: ${reference}`
        );
    }
}

/**
 * 移动端样式入口的构建期改写。
 *
 * 为什么不直接 `@import '../../styles/globals.css'`：
 * Tailwind 的 Vite 插件自己解析并读取 CSS `@import`（不走 `resolveId` / `transform`），
 * 所以既拦不到字体入口，也收窄不了扫描源。这里在 Tailwind 之前把入口 CSS 里的
 * 那条 `@import` 换成改写后的 globals 内容，其余流程照旧。
 */
function createMobileCssPolicyPlugin(): Plugin {
    return {
        name: 'vrcx-0-mobile-css-policy',
        enforce: 'pre',
        transform(code, id) {
            const fileId = id.replace(/\?.*$/, '');
            if (!MOBILE_ENTRY_CSS_ID.test(fileId)) {
                return null;
            }
            if (!code.includes(GLOBALS_IMPORT_STATEMENT)) {
                return null;
            }
            const globalsCss = fs.readFileSync(
                DESKTOP_GLOBALS_CSS_PATH,
                'utf-8'
            );
            const next = code.replace(
                GLOBALS_IMPORT_STATEMENT,
                rewriteDesktopGlobalsCss(globalsCss)
            );
            return { code: next, map: null };
        }
    };
}

/**
 * 额外产出一份 `index.html`（内容与 `mobile.html` 完全相同）。
 *
 * Tauri 默认从 `frontendDist` 里的 `index.html` 起窗口；安卓侧如果直接把
 * `frontendDist` 指到 `dist-mobile` 而没有把窗口 URL 改成 `mobile.html`，
 * 没有这个文件就是白屏。两份入口指向同一套 `assets/`，不会重复打包任何资源。
 */
function createMobileIndexHtmlPlugin(): Plugin {
    return {
        name: 'vrcx-0-mobile-index-html',
        apply: 'build',
        // HTML 资源由 vite:build-html 在它自己的 generateBundle 里产出，必须排在它之后。
        enforce: 'post',
        generateBundle(_options, bundle) {
            const entry = Object.values(bundle).find(
                (chunk) =>
                    chunk.type === 'asset' && chunk.fileName === 'mobile.html'
            );
            if (!entry || entry.type !== 'asset') {
                return;
            }
            this.emitFile({
                type: 'asset',
                fileName: 'index.html',
                source: entry.source
            });
        }
    };
}

export default defineConfig(() => {
    const tauriConf = JSON.parse(
        fs.readFileSync(
            new URL('./src-tauri/tauri.conf.json', import.meta.url),
            'utf-8'
        )
    );
    const version = tauriConf.version;
    const buildTarget = getAndroidWebViewBuildTarget();
    const enablePreviewMock = process.env['VRCX_0_MOBILE_PREVIEW_MOCK'] === '1';

    return {
        base: '',
        plugins: [
            createMobileCssPolicyPlugin(),
            createMobileIndexHtmlPlugin(),
            react(),
            tailwindcss()
        ],
        resolve: {
            alias: {
                '@': resolve(import.meta.dirname, 'src')
            }
        },
        css: {
            transformer: 'lightningcss',
            lightningcss: {
                targets: browserslistToTargets(
                    browserslist(buildTarget.browserslist)
                )
            }
        },
        define: {
            VERSION: JSON.stringify(version),
            VRCX_0_BUILD_LABEL: JSON.stringify(
                process.env['VRCX_0_BUILD_LABEL'] || ''
            ),
            VRCX_0_BUILD_BADGE: JSON.stringify(
                process.env['VRCX_0_BUILD_BADGE'] || ''
            ),
            VRCX_0_DISABLE_UPDATE_CHECK: JSON.stringify(
                process.env['VRCX_0_DISABLE_UPDATE_CHECK'] === '1'
            ),
            // 桌面才有的 macOS 系统字体开关；手机端恒为 false。
            VRCX_0_MACOS_SYSTEM_FONTS_ENABLED: JSON.stringify(false),
            // 仅用于本地视觉自检的假数据开关（默认关闭，产物里会被摇掉）。
            __VRCX_0_MOBILE_PREVIEW_MOCK__: JSON.stringify(enablePreviewMock)
        },
        server: {
            port: MOBILE_DEV_PORT,
            strictPort: true,
            watch: {
                ignored: [
                    '**/.github/**',
                    '**/.husky/**',
                    '**/.vscode/**',
                    '**/coverage/**',
                    '**/crates/**',
                    '**/docs/**',
                    '**/images/**',
                    '**/scripts/**',
                    '**/signatures/**',
                    '**/src-tauri/**',
                    '**/target/**',
                    '**/dist/**',
                    '**/dist-mobile/**'
                ]
            }
        },
        preview: {
            port: MOBILE_DEV_PORT,
            strictPort: true
        },
        build: {
            target: buildTarget.vite,
            outDir: MOBILE_OUT_DIR,
            emptyOutDir: true,
            license: {
                fileName: 'licenses/frontend-licenses.json'
            },
            copyPublicDir: false,
            reportCompressedSize: false,
            chunkSizeWarningLimit: 700,
            assetsInlineLimit: 0,
            rolldownOptions: {
                input: resolve(import.meta.dirname, MOBILE_HTML_ENTRY)
            }
        }
    };
});
