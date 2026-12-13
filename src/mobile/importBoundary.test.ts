import { describe, expect, it } from 'vitest';

/**
 * 移动端 import 边界。
 *
 * 手机端界面按触屏重做，因此移动入口**只允许**依赖共享的状态镜像 / 领域模型 /
 * 共享工具 / 共享 UI 原子（`src/state`、`src/domain`、`src/shared`、`src/lib`、
 * `src/ui`）以及与宿主无关的服务；桌面专属的东西一律不得进 `src/mobile`：
 *
 * - `src/components/layout/**`：标题栏 / 侧栏 / 底栏 / 缩放手柄 / 托盘快捷键；
 * - `src/app/**`：桌面外壳（App、路由、providers、bootstrap）；
 * - `src/components/**` 与 `src/features/**`：桌面组件树与桌面页面；
 * - `src/platform/tauri/bindings(.mobile).ts`：必须经由 `src/mobile/bindings` 取命令；
 * - `src/platform/tauri/webview.ts`：窗口外观 / 缩放 / 拖拽（收敛到 `src/mobile/platform`）；
 * - 桌面专属服务（见 `DESKTOP_ONLY_SERVICES`）；
 * - 打包字体（`@fontsource/**`、`src/styles/fonts.css`）；
 * - 桌面入口 `src/main.ts`。
 *
 * 失败信息会指出「哪个文件引入了什么、命中哪条规则」。
 */

const mobileSources = import.meta.glob<string>(
    ['./**/*.ts', './**/*.tsx', '!./**/*.test.ts', '!./**/*.test.tsx'],
    { query: '?raw', import: 'default', eager: true }
);

const IMPORT_SPECIFIER_PATTERNS = [
    /(?:^|\n)\s*import\s+(?:[\s\S]*?\sfrom\s*)?['"]([^'"]+)['"]/g,
    /(?:^|\n)\s*export\s+[\s\S]*?\sfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g
];

const DESKTOP_ONLY_SERVICES = [
    'appLauncherSnapshotService',
    'deepLinkService',
    'desktopNotificationActivationService',
    'gameIsolationService',
    'screenshotExportService',
    'screenshotLibraryScanService',
    'shellIntegrationService',
    'shellNotificationDotService',
    'sidebarAutoHideService',
    'sidebarTabService',
    'systemFontsService',
    'themeService',
    'trayShortcutService',
    'vrOverlayTestService',
    'windowModeService',
    'zoomPreferenceService'
];

/** `src/mobile/bindings.ts` 是唯一被允许再导出桌面 bindings 的文件。 */
const BINDINGS_REEXPORT_ALLOWLIST = new Set(['./bindings.ts']);

type Rule = {
    id: string;
    reason: string;
    matches: (
        modulePath: string,
        repoPath: string,
        specifier: string
    ) => boolean;
};

const RULES: Rule[] = [
    {
        id: 'desktop-layout',
        reason: '桌面布局模块（标题栏 / 侧栏 / 底栏 / 缩放手柄 / 托盘快捷键）在安卓上无意义',
        matches: (_modulePath, repoPath) =>
            repoPath.startsWith('src/components/layout/')
    },
    {
        id: 'desktop-app-shell',
        reason: '桌面外壳（App / 路由 / providers / bootstrap）不得被移动入口引入',
        matches: (_modulePath, repoPath) => repoPath.startsWith('src/app/')
    },
    {
        id: 'desktop-components',
        reason: '桌面组件树按鼠标 / 键盘设计，移动端界面按触屏重做，不复用',
        matches: (_modulePath, repoPath) =>
            repoPath.startsWith('src/components/')
    },
    {
        id: 'desktop-features',
        reason: '桌面页面 / 特性模块不得被移动端直接复用',
        matches: (_modulePath, repoPath) => repoPath.startsWith('src/features/')
    },
    {
        id: 'desktop-bindings',
        reason: '移动端必须经由 src/mobile/bindings 取命令',
        matches: (modulePath) =>
            modulePath === 'src/platform/tauri/bindings' ||
            modulePath === 'src/platform/tauri/bindings.mobile'
    },
    {
        id: 'desktop-window-chrome',
        reason: '窗口外观 / 缩放 / 拖拽调用必须收敛到 src/mobile/platform',
        matches: (modulePath) => modulePath === 'src/platform/tauri/webview'
    },
    {
        id: 'desktop-service',
        reason: '桌面专属服务（窗口 / 托盘 / 缩放 / 深链 / 桌面通知 / 截图库）',
        matches: (modulePath) => {
            if (!modulePath.startsWith('src/services/')) {
                return false;
            }
            const base = modulePath.split('/').pop() ?? '';
            return DESKTOP_ONLY_SERVICES.includes(base);
        }
    },
    {
        id: 'bundled-fonts',
        reason: '手机端不打包字体，使用系统字体栈',
        matches: (modulePath, _repoPath, specifier) =>
            specifier.startsWith('@fontsource') ||
            modulePath === 'src/styles/fonts'
    },
    {
        id: 'desktop-entry',
        reason: '移动入口不得引入桌面入口 src/main.ts',
        matches: (modulePath) => modulePath === 'src/main'
    }
];

function stripComments(source: string): string {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/[^\n]*/g, '$1');
}

function extractImportSpecifiers(source: string): string[] {
    const specifiers = new Set<string>();
    const code = stripComments(source);
    for (const pattern of IMPORT_SPECIFIER_PATTERNS) {
        pattern.lastIndex = 0;
        let match = pattern.exec(code);
        while (match) {
            specifiers.add(match[1]);
            match = pattern.exec(code);
        }
    }
    return [...specifiers];
}

/** 把 glob key（`./pages/LoginPage.tsx`）与 specifier 归一成仓库相对路径。 */
function normalizeSegments(segments: string[]): string[] {
    const result: string[] = [];
    for (const segment of segments) {
        if (!segment || segment === '.') {
            continue;
        }
        if (segment === '..') {
            result.pop();
            continue;
        }
        result.push(segment);
    }
    return result;
}

function toRepoPath(mobileFile: string, specifier: string): string {
    if (specifier.startsWith('@/')) {
        return [
            'src',
            ...normalizeSegments(specifier.slice(2).split('/'))
        ].join('/');
    }
    if (!specifier.startsWith('.')) {
        // bare specifier（包名 / 包内路径），原样交给规则判断。
        return specifier;
    }
    const directory = mobileFile.split('/').slice(0, -1);
    return normalizeSegments([
        'src',
        'mobile',
        ...directory,
        ...specifier.split('/')
    ]).join('/');
}

/** 去掉扩展名后的模块路径，用于「按模块名」判断（specifier 通常不带扩展名）。 */
function toModulePath(repoPath: string): string {
    return repoPath.replace(/\.(?:ts|tsx|js|jsx|css|mts)$/, '');
}

describe('mobile import boundary', () => {
    const files = Object.keys(mobileSources).sort();

    it('scans the mobile sources (guards against an empty scan)', () => {
        expect(files.length).toBeGreaterThan(5);
        expect(files).toContain('./main.tsx');
        expect(files).toContain('./bindings.ts');
    });

    it('never imports desktop layout, desktop shell, desktop bindings or bundled fonts', () => {
        const violations: string[] = [];

        for (const file of files) {
            const source = mobileSources[file];
            for (const specifier of extractImportSpecifiers(source)) {
                const repoPath = toRepoPath(file, specifier);
                const modulePath = toModulePath(repoPath);
                for (const rule of RULES) {
                    if (!rule.matches(modulePath, repoPath, specifier)) {
                        continue;
                    }
                    if (
                        rule.id === 'desktop-bindings' &&
                        BINDINGS_REEXPORT_ALLOWLIST.has(file)
                    ) {
                        continue;
                    }
                    violations.push(
                        `src/mobile/${file.replace(/^\.\//, '')} imports "${specifier}" → ${rule.id}: ${rule.reason}`
                    );
                }
            }
        }

        expect(violations.join('\n')).toBe('');
    });
});
