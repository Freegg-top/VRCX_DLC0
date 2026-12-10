import { describe, expect, it } from 'vitest';

import {
    createRemappedFriendNumbers,
    getRemappedFriendNumber,
    parseOfficialFriendNumber
} from './friendNumberRemap';

describe('createRemappedFriendNumbers', () => {
    it('压缩官方号空档并保持官方顺序（不按加好友时间重排）', () => {
        // 官方号 1、4、9 → 压缩为 1、2、3；friend log 日期不参与排序。
        const friends = [
            { id: 'usr_new', friendNumber: 1 },
            { id: 'usr_old', friendNumber: 9 },
            { id: 'usr_middle', friendNumber: 4 }
        ];
        const snapshot = friends.map((friend) => ({ ...friend }));

        const result = createRemappedFriendNumbers(friends);

        expect(Object.fromEntries(result)).toEqual({
            usr_new: 1,
            usr_middle: 2,
            usr_old: 3
        });
        // 纯显示层：不写回好友数据。
        expect(friends).toEqual(snapshot);
    });

    it('加好友日期乱序/缺失/非法时结果不变（顺序保真回归测试）', () => {
        const friends = [
            { id: 'usr_missing_later', friendNumber: 8 },
            { id: 'usr_dated', friendNumber: 7 },
            { id: 'usr_invalid', friendNumber: 2 },
            { id: 'usr_missing_first', friendNumber: 3 }
        ];

        const result = createRemappedFriendNumbers(friends);

        expect(Object.fromEntries(result)).toEqual({
            usr_invalid: 1,
            usr_missing_first: 2,
            usr_dated: 3,
            usr_missing_later: 4
        });
    });

    it('零、非法与重复官方号回退到按用户 ID 字典序的确定性平局', () => {
        const friends = [
            { id: 'usr_b', friendNumber: 5 },
            { id: 'usr_a', friendNumber: 5 },
            { id: 'usr_zero', friendNumber: 0 },
            { id: 'usr_invalid', friendNumber: 'not-a-number' },
            { id: 'usr_negative', friendNumber: -2 }
        ];

        expect(Array.from(createRemappedFriendNumbers(friends))).toEqual([
            ['usr_invalid', 1],
            ['usr_negative', 2],
            ['usr_zero', 3],
            ['usr_a', 4],
            ['usr_b', 5]
        ]);
    });

    it('序号连续：1..N 无跳号且覆盖全部有效行', () => {
        const friends = Array.from({ length: 120 }, (_, index) => ({
            id: `usr_${String(index).padStart(3, '0')}`,
            friendNumber: (index + 1) * 3
        }));

        const result = createRemappedFriendNumbers(friends);

        expect(result.size).toBe(friends.length);
        const numbers = Array.from(result.values()).sort((a, b) => a - b);
        expect(numbers).toEqual(
            Array.from({ length: friends.length }, (_, index) => index + 1)
        );
        // 官方顺序（号小的在前）与压缩序号一致。
        const byOfficialOrder = [...friends].sort(
            (left, right) => left.friendNumber - right.friendNumber
        );
        expect(byOfficialOrder.map((friend) => result.get(friend.id))).toEqual(
            numbers
        );
    });

    it('跳过没有 ID 的行，并容忍空输入', () => {
        expect(createRemappedFriendNumbers([]).size).toBe(0);
        expect(
            createRemappedFriendNumbers([
                { friendNumber: 3 },
                { id: '  ', friendNumber: 4 },
                { id: 'usr_ok', friendNumber: 5 }
            ]).size
        ).toBe(1);
    });

    it('$friendNumber 优先于 friendNumber 读取，与列表页一致', () => {
        const result = createRemappedFriendNumbers([
            { id: 'usr_a', friendNumber: 99, $friendNumber: 2 },
            { id: 'usr_b', friendNumber: 1 }
        ]);

        expect(Object.fromEntries(result)).toEqual({
            usr_b: 1,
            usr_a: 2
        });
    });
});

describe('parseOfficialFriendNumber', () => {
    it('把字符串号解析为整数并过滤非法值', () => {
        expect(parseOfficialFriendNumber({ friendNumber: '12' })).toBe(12);
        expect(parseOfficialFriendNumber({ $friendNumber: '7' })).toBe(7);
        expect(parseOfficialFriendNumber({ friendNumber: 0 })).toBe(0);
        expect(parseOfficialFriendNumber({ friendNumber: -3 })).toBe(0);
        expect(parseOfficialFriendNumber({ friendNumber: 'x' })).toBe(0);
        expect(parseOfficialFriendNumber(null)).toBe(0);
    });
});

describe('getRemappedFriendNumber', () => {
    it('读取压缩序号并对未知用户返回 0', () => {
        const remapped = new Map([
            ['usr_a', 1],
            ['usr_b', 2]
        ]);

        expect(getRemappedFriendNumber(remapped, 'usr_a')).toBe(1);
        expect(getRemappedFriendNumber(remapped, ' usr_b ')).toBe(2);
        expect(getRemappedFriendNumber(remapped, 'usr_missing')).toBe(0);
        expect(getRemappedFriendNumber(remapped, '')).toBe(0);
        expect(getRemappedFriendNumber(null, 'usr_a')).toBe(0);
    });
});
