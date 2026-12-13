import { describe, expect, it } from 'vitest';

import {
    dedupeMobileCloudPreviousNames,
    extractMobileCloudUserId,
    formatMobileCloudTime,
    isValidMobileCloudLocation,
    mobileCloudHistoryErrorKey,
    mobileCloudLookupErrorKey,
    mobileCloudRosterErrorKey,
    mobileCloudSearchErrorKey,
    mobileCloudStructuredDetails,
    mobileCloudWorldId,
    mergeMobileCloudRows,
    normalizeMobileCloudHistory,
    normalizeMobileCloudNextCursor,
    normalizeMobileCloudTargetId,
    parseMobileCloudTargetIds,
    sanitizeMobileCloudImageUrl,
    selectMobileCloudAvailable
} from './cloudLookupModel';

/**
 * 云端查询页的纯函数：时间口径、历史分段、目标输入解析、不可信输入兜底、错误文案映射。
 */
const t = (key: string) => key;

describe('formatMobileCloudTime', () => {
    it('空值 / 非法值返回空串（界面以 — 兜底）', () => {
        expect(formatMobileCloudTime(null)).toBe('');
        expect(formatMobileCloudTime('')).toBe('');
        expect(formatMobileCloudTime('not a date')).toBe('');
    });

    it('按本地时区格式成 YYYY-MM-DD HH:mm', () => {
        const date = new Date(2026, 0, 2, 9, 5);
        expect(formatMobileCloudTime(date.toISOString())).toBe(
            '2026-01-02 09:05'
        );
    });
});

describe('normalizeMobileCloudHistory', () => {
    it('剔除无效时间戳、按时间倒序、相邻同世界合并成一段', () => {
        const segments = normalizeMobileCloudHistory({
            history: [
                { at: '2026-01-02T09:00:00Z', location: 'wrld_a:1' },
                { at: '2026-01-02T10:00:00Z', location: 'wrld_a:1' },
                { at: 'bogus', location: 'wrld_x:1' },
                { at: '2026-01-01T10:00:00Z', location: 'wrld_b:2' }
            ]
        });

        expect(segments).toHaveLength(2);
        expect(segments[0].at).toBe('2026-01-02T10:00:00Z');
        expect(segments[0].observations).toHaveLength(2);
        // 段内从最新一条到上一段起点算时长。
        expect(segments[0].startAt).toBe('2026-01-02T09:00:00Z');
        expect(segments[0].durationMs).toBeGreaterThan(0);
        expect(segments[1].worldId).toBe('wrld_b');
    });

    it('载荷不是数组 / 缺失 history 时返回空列表', () => {
        expect(normalizeMobileCloudHistory(null)).toEqual([]);
        expect(normalizeMobileCloudHistory({})).toEqual([]);
    });

    it('世界名从 world 对象里取', () => {
        const segments = normalizeMobileCloudHistory([
            {
                at: '2026-01-02T10:00:00Z',
                location: 'wrld_a:1',
                world: { id: 'wrld_a', name: 'World A' }
            }
        ]);
        expect(segments[0].worldName).toBe('World A');
        expect(segments[0].worldId).toBe('wrld_a');
    });
});

describe('目标输入解析', () => {
    it('直接 ID / 资料链接 / 分享文本都能提取', () => {
        expect(extractMobileCloudUserId(' usr_AbC-123 ')).toBe('usr_AbC-123');
        expect(
            extractMobileCloudUserId('https://vrchat.com/home/user/usr_abc123')
        ).toBe('usr_abc123');
        expect(extractMobileCloudUserId('Alice')).toBe('');
        expect(extractMobileCloudUserId('')).toBe('');
    });

    it('目标 ID 规范化：trim + 小写 + usr_ 前缀', () => {
        expect(normalizeMobileCloudTargetId(' USR_Alice ')).toBe('usr_alice');
        expect(normalizeMobileCloudTargetId('alice')).toBe('');
        expect(normalizeMobileCloudTargetId(null)).toBe('');
    });

    it('落库 targets：非法 JSON / 非数组回退空列表，非法项剔除并去重', () => {
        expect(parseMobileCloudTargetIds('not json')).toEqual([]);
        expect(parseMobileCloudTargetIds('{"a":1}')).toEqual([]);
        expect(parseMobileCloudTargetIds('["USR_A","usr_a","nope"]')).toEqual([
            'usr_a'
        ]);
    });

    it('location 宽松校验', () => {
        expect(isValidMobileCloudLocation('wrld_abc:12345')).toBe(true);
        expect(isValidMobileCloudLocation('wrld_abc')).toBe(true);
        expect(isValidMobileCloudLocation('wrld_abc :1')).toBe(false);
        expect(isValidMobileCloudLocation('usr_abc')).toBe(false);
        expect(isValidMobileCloudLocation('')).toBe(false);
    });
});

describe('不可信输入兜底', () => {
    it('云端图片地址只放行 https', () => {
        expect(sanitizeMobileCloudImageUrl('https://img.test/a.png')).toBe(
            'https://img.test/a.png'
        );
        expect(sanitizeMobileCloudImageUrl('http://img.test/a.png')).toBe('');
        expect(sanitizeMobileCloudImageUrl('javascript:alert(1)')).toBe('');
        expect(sanitizeMobileCloudImageUrl('data:text/html,<b>')).toBe('');
        expect(sanitizeMobileCloudImageUrl(undefined)).toBe('');
    });

    it('世界 id 只认 wrld_ 形态', () => {
        expect(mobileCloudWorldId('wrld_abc-1')).toBe('wrld_abc-1');
        expect(mobileCloudWorldId('wrld_a:1')).toBe('');
        expect(mobileCloudWorldId('javascript:1')).toBe('');
    });
});

describe('卡密门', () => {
    it('无卡密 / invalid / expired / offline 不可用；ok / unknown / checking 可用', () => {
        expect(
            selectMobileCloudAvailable({ licenseKey: '', licenseStatus: 'ok' })
        ).toBe(false);
        expect(
            selectMobileCloudAvailable({
                licenseKey: 'k',
                licenseStatus: 'invalid'
            })
        ).toBe(false);
        expect(
            selectMobileCloudAvailable({
                licenseKey: 'k',
                licenseStatus: 'expired'
            })
        ).toBe(false);
        expect(
            selectMobileCloudAvailable({
                licenseKey: 'k',
                licenseStatus: 'offline'
            })
        ).toBe(false);
        expect(
            selectMobileCloudAvailable({ licenseKey: 'k', licenseStatus: 'ok' })
        ).toBe(true);
        expect(
            selectMobileCloudAvailable({
                licenseKey: 'k',
                licenseStatus: 'unknown'
            })
        ).toBe(true);
        expect(
            selectMobileCloudAvailable({
                licenseKey: 'k',
                licenseStatus: 'checking'
            })
        ).toBe(true);
    });
});

describe('历史辅助', () => {
    it('合并两批观测行按 at + location 去重', () => {
        const merged = mergeMobileCloudRows(
            [{ at: 'a', location: 'wrld_a:1' }],
            [
                { at: 'a', location: 'wrld_a:1' },
                { at: 'b', location: 'wrld_b:2' }
            ]
        );
        expect(merged).toHaveLength(2);
    });

    it('游标缺字段时归一为 null', () => {
        expect(normalizeMobileCloudNextCursor(null)).toBeNull();
        expect(normalizeMobileCloudNextCursor({ at: 'a' } as never)).toBeNull();
        expect(
            normalizeMobileCloudNextCursor({ at: 'a', location: 'b' })
        ).toEqual({ at: 'a', location: 'b' });
    });

    it('曾用名去重并排除当前显示名', () => {
        const names = dedupeMobileCloudPreviousNames(
            { display_name: 'Alice' },
            [
                { display_name: 'alice' },
                { display_name: 'Old' },
                { display_name: 'old' },
                { display_name: '  ' }
            ]
        );
        expect(names.map((name) => name.display_name)).toEqual(['Old']);
    });

    it('观测明细：布尔转是 / 否，数组转逗号串，缺值不出现', () => {
        const details = mobileCloudStructuredDetails(
            {
                raw: {
                    display_name: 'Alice',
                    inVR: true,
                    tags: ['a', 'b']
                }
            },
            t
        );
        expect(details).toEqual([
            {
                key: 'nickname',
                label: 'cloudlookup.detail_nickname',
                value: 'Alice'
            },
            {
                key: 'inVR',
                label: 'cloudlookup.detail_inVR',
                value: 'cloudlookup.yes'
            },
            {
                key: 'tags',
                label: 'cloudlookup.detail_tags',
                value: 'a, b'
            }
        ]);
    });
});

describe('错误文案映射', () => {
    it('历史 / 名册：网络与授权单独给文案', () => {
        expect(mobileCloudHistoryErrorKey('network')).toBe(
            'cloudlookup.network_error'
        );
        expect(mobileCloudHistoryErrorKey('unauthorized')).toBe(
            'cloudlookup.authorization_error'
        );
        expect(mobileCloudHistoryErrorKey('server')).toBe(
            'cloudlookup.query_error'
        );
        expect(mobileCloudRosterErrorKey('forbidden')).toBe(
            'cloudlookup.authorization_error'
        );
    });

    it('搜索 / 回溯：逐条对应桌面文案，隔离目标单独一条', () => {
        expect(mobileCloudSearchErrorKey('noQuota')).toBe(
            'cloudlookup.no_quota'
        );
        expect(mobileCloudSearchErrorKey('createBusy')).toBe(
            'cloudlookup.backfill_busy'
        );
        expect(mobileCloudSearchErrorKey('createIsolated')).toBe(
            'cloudlookup.isolated_target'
        );
        expect(mobileCloudSearchErrorKey('whatever')).toBe(
            'cloudlookup.query_error'
        );
        expect(mobileCloudLookupErrorKey('lookupBusy')).toBe(
            'cloudlookup.lookup_busy'
        );
        expect(mobileCloudLookupErrorKey('lookupIsolated')).toBe(
            'cloudlookup.isolated_target'
        );
        expect(mobileCloudLookupErrorKey('other')).toBe(
            'cloudlookup.lookup_failed'
        );
    });
});
