// 只给单测用的 Node 内置模块声明（最小签名）。
//
// `tsconfig.app.json` 的 `types` 只有 `vite/client`，不带 `@types/node`；而个别单测要在
// Node 里直接读源码文件（见 `legacyEntryRemoved.test.ts`）。这里只声明那几个用到的函数，
// 不把整套 Node 类型拉进应用工程。

declare module 'node:fs' {
    export function existsSync(path: string): boolean;
    export function readFileSync(path: string, encoding: 'utf8'): string;
    export function readdirSync(path: string): string[];
    export function statSync(path: string): { isDirectory(): boolean };
}

declare module 'node:path' {
    export function join(...parts: string[]): string;
}

declare module 'node:url' {
    export function fileURLToPath(url: string | URL): string;
}
