// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import { installMobilePolyfills } from './polyfills';

type Mutable = Record<string, unknown>;

const objectCtor = Object as unknown as Mutable;
const arrayProto = Array.prototype as unknown as Mutable;
const stringProto = String.prototype as unknown as Mutable;

/** 记下被删掉的原生实现，测完原样恢复（不污染同一个进程里的其它用例）。 */
const removed = new Map<
    string,
    { target: Mutable; key: string; had: boolean; value: unknown }
>();

function remove(target: Mutable, key: string): void {
    removed.set(`${Object.getOwnPropertyNames(target).join(',')}:${key}`, {
        target,
        key,
        had: key in target,
        value: target[key]
    });
    delete target[key];
}

afterEach(() => {
    for (const entry of removed.values()) {
        if (entry.had) {
            Object.defineProperty(entry.target, entry.key, {
                value: entry.value,
                configurable: true,
                writable: true,
                enumerable: false
            });
        } else {
            delete entry.target[entry.key];
        }
    }
    removed.clear();
    vi.restoreAllMocks();
});

describe('mobile polyfills', () => {
    it('fills Object.hasOwn with the spec behaviour', () => {
        remove(objectCtor, 'hasOwn');
        expect(typeof objectCtor.hasOwn).toBe('undefined');

        installMobilePolyfills();

        const hasOwn = objectCtor.hasOwn as (
            target: unknown,
            key: string
        ) => boolean;
        expect(typeof hasOwn).toBe('function');
        expect(hasOwn({ a: 1 }, 'a')).toBe(true);
        expect(hasOwn({ a: 1 }, 'b')).toBe(false);
        // 继承来的属性不算自有。
        expect(hasOwn(Object.create({ a: 1 }), 'a')).toBe(false);
        expect(hasOwn([1, 2], 'length')).toBe(true);
        // null / undefined 与原生一致：抛 TypeError（`ToObject` 失败）。
        expect(() => hasOwn(null, 'a')).toThrow(TypeError);
        expect(() => hasOwn(undefined, 'a')).toThrow(TypeError);
    });

    it('fills Array.prototype.at and String.prototype.at with negative indexing', () => {
        remove(arrayProto, 'at');
        remove(stringProto, 'at');

        installMobilePolyfills();

        const at = arrayProto.at as (index: number) => unknown;
        expect(at.call([1, 2, 3], -1)).toBe(3);
        expect(at.call([1, 2, 3], 0)).toBe(1);
        expect(at.call([1, 2, 3], 3)).toBeUndefined();
        expect(at.call([1, 2, 3], -4)).toBeUndefined();
        expect(at.call([1, 2, 3], 1.7)).toBe(2);

        const stringAt = stringProto.at as (index: number) => unknown;
        expect(stringAt.call('abc', -1)).toBe('c');
        expect(stringAt.call('abc', 5)).toBeUndefined();
    });

    it('fills Object.fromEntries, flat, flatMap and replaceAll', () => {
        remove(objectCtor, 'fromEntries');
        remove(arrayProto, 'flat');
        remove(arrayProto, 'flatMap');
        remove(stringProto, 'replaceAll');

        installMobilePolyfills();

        const fromEntries = objectCtor.fromEntries as (
            entries: Iterable<[string, unknown]>
        ) => Record<string, unknown>;
        expect(
            fromEntries([
                ['a', 1],
                ['b', 2]
            ])
        ).toEqual({ a: 1, b: 2 });

        const flat = arrayProto.flat as (depth?: number) => unknown[];
        expect(flat.call([1, [2, [3]]])).toEqual([1, 2, [3]]);
        expect(flat.call([1, [2, [3]]], 2)).toEqual([1, 2, 3]);

        const flatMap = arrayProto.flatMap as (
            callback: (value: number, index: number) => unknown
        ) => unknown[];
        expect(flatMap.call([1, 2], (value) => [value, value * 2])).toEqual([
            1, 2, 2, 4
        ]);

        const replaceAll = stringProto.replaceAll as (
            search: unknown,
            replacement: unknown
        ) => string;
        expect(replaceAll.call('a-b-c', '-', '+')).toBe('a+b+c');
        expect(replaceAll.call('a.b', '.', '-')).toBe('a-b');
        expect(replaceAll.call('aaa', /a/g, 'b')).toBe('bbb');
    });

    it('leaves native implementations untouched', () => {
        const nativeHasOwn = Object.hasOwn;
        const nativeAt = Array.prototype.at;
        installMobilePolyfills();
        expect(Object.hasOwn).toBe(nativeHasOwn);
        expect(Array.prototype.at).toBe(nativeAt);
    });
});
