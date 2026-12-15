/**
 * 老版安卓 WebView 的运行时接口补齐。
 *
 * Vite 的编译目标只管**语法**（`chrome100`），管不了**运行时接口**：`Object.hasOwn`
 * 要 Chromium 93+、`Array/String.prototype.at` 要 92+。手机自带的「Android System
 * WebView」不更新是常事——2026-12-14 真机实测就是登录时报
 * `Object.hasOwn is not a function`（包体里有 5 处调用）。
 *
 * 这里只补**包体里真的用到**、且实现很小的几个（都有标准写法，不需要引 core-js）：
 * `Object.hasOwn` / `Object.fromEntries` / `Array.prototype.at` / `String.prototype.at` /
 * `Array.prototype.flat` / `flatMap` / `String.prototype.replaceAll`。
 *
 * 必须在任何其它模块之前执行（`main.tsx` 的第一行 import）：模块初始化期就可能用到。
 * 已存在的实现一律不动（`key in target` 判定），新内核上这段是纯空操作。
 */

type AnyRecord = Record<PropertyKey, unknown>;

function define(target: AnyRecord, key: PropertyKey, value: unknown): void {
    if (key in target) {
        return;
    }
    Object.defineProperty(target, key, {
        value,
        configurable: true,
        writable: true,
        enumerable: false
    });
}

function atImpl(this: { length: number }, index: unknown): unknown {
    const length = this.length;
    const relative = Math.trunc(Number(index)) || 0;
    const absolute = relative < 0 ? length + relative : relative;
    if (absolute < 0 || absolute >= length) {
        return undefined;
    }
    return (this as unknown as AnyRecord)[absolute];
}

function flatten(
    source: readonly unknown[],
    depth: number,
    result: unknown[]
): unknown[] {
    for (const item of source) {
        if (depth > 0 && Array.isArray(item)) {
            flatten(item, depth - 1, result);
        } else {
            result.push(item);
        }
    }
    return result;
}

export function installMobilePolyfills(): void {
    const objectCtor = Object as unknown as AnyRecord;
    if (typeof objectCtor.hasOwn !== 'function') {
        define(objectCtor, 'hasOwn', (target: unknown, key: PropertyKey) =>
            Object.prototype.hasOwnProperty.call(target, key)
        );
    }
    if (typeof objectCtor.fromEntries !== 'function') {
        define(
            objectCtor,
            'fromEntries',
            (entries: Iterable<readonly [PropertyKey, unknown]>) => {
                const result: AnyRecord = {};
                for (const [key, value] of entries) {
                    result[key] = value;
                }
                return result;
            }
        );
    }

    const arrayProto = Array.prototype as unknown as AnyRecord;
    if (typeof arrayProto.at !== 'function') {
        define(arrayProto, 'at', atImpl);
    }
    if (typeof arrayProto.flat !== 'function') {
        define(
            arrayProto,
            'flat',
            function flat(this: readonly unknown[], depth: unknown) {
                const levels = Number.isFinite(Number(depth))
                    ? Math.trunc(Number(depth))
                    : 1;
                return flatten(this, Math.max(0, levels), []);
            }
        );
    }
    if (typeof arrayProto.flatMap !== 'function') {
        define(
            arrayProto,
            'flatMap',
            function flatMap(
                this: readonly unknown[],
                callback: (
                    value: unknown,
                    index: number,
                    array: readonly unknown[]
                ) => unknown,
                thisArg?: unknown
            ) {
                const mapped = this.map((value, index, array) =>
                    callback.call(thisArg, value, index, array)
                );
                return flatten(mapped, 1, []);
            }
        );
    }

    const stringProto = String.prototype as unknown as AnyRecord;
    if (typeof stringProto.at !== 'function') {
        define(stringProto, 'at', atImpl);
    }
    if (typeof stringProto.replaceAll !== 'function') {
        define(
            stringProto,
            'replaceAll',
            function replaceAll(
                this: string,
                search: unknown,
                replacement: unknown
            ) {
                const pattern = String(search);
                if (pattern === '') {
                    return this;
                }
                if (search instanceof RegExp) {
                    const flags = search.flags.includes('g')
                        ? search.flags
                        : `${search.flags}g`;
                    return this.replace(
                        new RegExp(search.source, flags),
                        String(replacement)
                    );
                }
                return this.split(pattern).join(String(replacement));
            }
        );
    }
}

// 模块被 import 即生效（`main.tsx` 第一行引入），不依赖调用顺序。
installMobilePolyfills();
