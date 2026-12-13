import { describe, expect, it } from 'vitest';

import { groupdetailEn, groupdetailZhCN } from './groupdetail';

/**
 * 中英两份文案必须键键对应（`mobileStrings.ts` 按中文那份做类型，
 * 少一个键 `en` 就过不了 tsc；这里再挡住「多一个键」的情况）。
 */

type Node = Record<string, unknown>;

function flatten(value: Node, prefix = ''): string[] {
    return Object.entries(value).flatMap(([key, entry]) => {
        const path = prefix ? `${prefix}.${key}` : key;
        return entry && typeof entry === 'object' && !Array.isArray(entry)
            ? flatten(entry as Node, path)
            : [path];
    });
}

describe('groupdetail strings', () => {
    it('has exactly the same keys in zh-CN and en', () => {
        const zh = flatten(groupdetailZhCN as unknown as Node).sort();
        const en = flatten(groupdetailEn as unknown as Node).sort();
        expect(en).toEqual(zh);
    });

    it('has no empty strings', () => {
        for (const [key, value] of Object.entries(
            (groupdetailZhCN as unknown as Node).groupdetail as Node
        )) {
            expect(String(value).trim(), key).not.toBe('');
        }
    });
});
