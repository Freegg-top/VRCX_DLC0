import { describe, expect, it } from 'vitest';

import type { WorldProfileRecord } from '@/domain/entities/world';

import {
    buildMobileActiveInstanceRows,
    buildMobileInstanceRows,
    customInstanceDescription,
    instanceCreatorLabel,
    instanceDetailTargets,
    isBlockedInstanceRow,
    isConcreteInstanceLocation,
    isWorldNotFoundError,
    mobileAccessTypeLabelKey,
    mobileInstanceLaunchUrl,
    mobileInstanceRoutePath,
    mobileInstanceShortUrl,
    mobileRegionLabelKey,
    mobileWorldRoutePath,
    mobileWorldTagGroups,
    normalizeMobileActiveInstance,
    normalizeMobileInstanceDetail,
    resolveInstanceInviteLocation,
    resolveInstanceShortName,
    sameLocationTag,
    sortMobileInstanceRows,
    worldInstanceEntries
} from './worldDetailModel';

/**
 * 世界 / 房间详情页的纯模型：行构建（世界资料条目 → 行）、排序、详情归一化、
 * 标签分组、位置 / 短名 / 链接与「找不到世界」的识别。
 */

function world(
    overrides: Partial<WorldProfileRecord> = {}
): WorldProfileRecord {
    return {
        id: 'wrld_a',
        name: 'World A',
        description: 'Base description',
        authorId: 'usr_author',
        authorName: 'Author',
        capacity: 32,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:00.000Z',
        favorites: 10,
        heat: 5,
        imageUrl: '',
        isLabs: false,
        occupants: 12,
        platforms: ['PC', 'Quest'],
        popularity: 6,
        publicationDate: '2026-01-02T00:00:00.000Z',
        recommendedCapacity: 16,
        releaseStatus: 'public',
        tags: [],
        thumbnailImageUrl: '',
        visits: 100,
        ...overrides
    };
}

describe('worldInstanceEntries', () => {
    it('优先 slimInstances，其次 instances', () => {
        expect(
            worldInstanceEntries(
                world({
                    slimInstances: [['12345', 3]],
                    instances: ['99999']
                })
            )
        ).toEqual([['12345', 3]]);
        expect(worldInstanceEntries(world({ instances: ['99999'] }))).toEqual([
            '99999'
        ]);
        expect(worldInstanceEntries(world({}))).toEqual([]);
    });
});

describe('buildMobileInstanceRows', () => {
    it('slimInstances 条目 → 行（占用 / 访问类型 / 区域来自位置）', () => {
        const rows = buildMobileInstanceRows({
            worldId: 'wrld_a',
            worldCapacity: 32,
            entries: [
                ['12345~region(us)', 3],
                ['67890~hidden(usr_x)~region(eu)', 8]
            ]
        });

        expect(rows).toHaveLength(2);
        const [first, second] = rows;
        // 房内人数多的在前。
        expect(first.instanceId.startsWith('67890')).toBe(true);
        expect(first.occupants).toBe(8);
        expect(first.accessType).toBe('friends+');
        expect(first.region).toBe('eu');
        expect(first.creatorUserId).toBe('usr_x');
        expect(second.occupants).toBe(3);
        expect(second.region).toBe('us');
        expect(second.capacity).toBe(32);
    });

    it('详情补全覆盖条目上的旧值（占用 / 容量 / 创建者 / 关闭态）', () => {
        const rows = buildMobileInstanceRows({
            worldId: 'wrld_a',
            worldCapacity: 32,
            entries: [['12345~region(us)', 3]],
            detailsByLocation: {
                'wrld_a:12345~region(us)': {
                    n_users: 20,
                    capacity: 40,
                    ownerId: 'usr_owner',
                    owner: { id: 'usr_owner', displayName: 'Owner' },
                    closedAt: '2026-12-01T00:00:00.000Z'
                }
            }
        });

        expect(rows[0].occupants).toBe(20);
        expect(rows[0].capacity).toBe(40);
        expect(rows[0].creatorUserId).toBe('usr_owner');
        expect(rows[0].creatorUserName).toBe('Owner');
        expect(rows[0].isClosed).toBe(true);
    });

    it('群组房间的创建者是群组 id', () => {
        const rows = buildMobileInstanceRows({
            worldId: 'wrld_a',
            entries: [
                ['12345~group(grp_x)~groupAccessType(plus)~region(us)', 2]
            ]
        });

        expect(rows[0].creatorGroupId).toBe('grp_x');
        expect(rows[0].creatorUserId).toBe('');
        expect(rows[0].accessTypeName).toBe('groupPlus');
    });

    it('重复位置只出一行；空条目直接丢弃', () => {
        const rows = buildMobileInstanceRows({
            worldId: 'wrld_a',
            entries: ['12345~region(us)', '12345~region(us)', '']
        });

        expect(rows).toHaveLength(1);
        expect(instanceDetailTargets(rows)).toEqual([
            {
                location: 'wrld_a:12345~region(us)',
                worldId: 'wrld_a',
                instanceId: '12345~region(us)'
            }
        ]);
    });

    it('没有房间 id 的位置不产出详情目标', () => {
        const rows = buildMobileInstanceRows({
            worldId: 'wrld_a',
            entries: [['1~region(us)', 1]]
        });

        expect(
            instanceDetailTargets([{ ...rows[0], location: 'wrld_a' }])
        ).toEqual([]);
    });

    it('当前所在位置标记（游戏运行时）', () => {
        const rows = buildMobileInstanceRows({
            worldId: 'wrld_a',
            entries: [['12345~region(us)', 1]],
            currentLocation: 'wrld_a:12345~region(us)'
        });

        expect(rows[0].isCurrent).toBe(true);
    });
});

describe('sortMobileInstanceRows / isBlockedInstanceRow', () => {
    const base = buildMobileInstanceRows({
        worldId: 'wrld_a',
        entries: [
            ['1~region(us)', 1],
            ['2~region(us)', 5],
            ['3~region(us)', 3]
        ]
    });

    it('按房内人数降序', () => {
        expect(base.map((row) => row.instanceId)).toEqual([
            '2~region(us)',
            '3~region(us)',
            '1~region(us)'
        ]);
    });

    it('已满 / 已关闭 / 年龄门槛排在后面', () => {
        const rows = buildMobileInstanceRows({
            worldId: 'wrld_a',
            worldCapacity: 4,
            entries: [
                ['1~region(us)', 4],
                ['2~region(us)', 1]
            ],
            detailsByLocation: {}
        });
        // 可进入的在前，已满的在后。
        expect(rows[0].instanceId).toBe('2~region(us)');
        expect(isBlockedInstanceRow(rows[0])).toBe(false);
        expect(isBlockedInstanceRow(rows[1])).toBe(true);

        const ageGated = buildMobileInstanceRows({
            worldId: 'wrld_a',
            entries: [['1~group(grp_x)~ageGate', 9]]
        });
        expect(isBlockedInstanceRow(ageGated[0])).toBe(true);
        expect(sortMobileInstanceRows(ageGated)).toHaveLength(1);
    });
});

describe('normalizeMobileInstanceDetail', () => {
    it('字段口径：占用 / 容量 / 创建者 / 关闭态 / 短名', () => {
        const detail = normalizeMobileInstanceDetail({
            location: 'wrld_a:12345~group(grp_x)~region(jp)',
            json: {
                n_users: 7,
                capacity: 24,
                world: { id: 'wrld_a', name: 'World A', capacity: 32 },
                group: { id: 'grp_x', name: 'Group X', iconUrl: 'i' },
                ownerId: 'grp_x',
                displayName: 'Party',
                shortName: 'shorty',
                closedAt: '',
                queueEnabled: true,
                queueSize: 2,
                gameServerVersion: 123,
                platforms: { standalonewindows: 3, android: 1 },
                tags: ['tag_a'],
                languages: ['eng']
            },
            worldCapacity: 32
        });

        // 位置形态与桌面一致：`worldId:instanceId`（instanceId 含 `~region(...)` 等标记）。
        expect(detail.location).toBe('wrld_a:12345~group(grp_x)~region(jp)');
        expect(detail.worldId).toBe('wrld_a');
        expect(detail.instanceId).toBe('12345~group(grp_x)~region(jp)');
        expect(detail.instanceName).toBe('12345');
        expect(detail.displayName).toBe('Party');
        expect(detail.occupants).toBe(7);
        expect(detail.capacity).toBe(24);
        expect(detail.region).toBe('jp');
        expect(detail.accessTypeName).toBe('group');
        expect(detail.creatorGroupId).toBe('grp_x');
        expect(detail.creatorGroupName).toBe('Group X');
        expect(detail.creatorUserId).toBe('');
        expect(detail.shortName).toBe('shorty');
        expect(detail.queueEnabled).toBe(true);
        expect(detail.queueSize).toBe(2);
        expect(detail.gameServerVersion).toBe('123');
        expect(detail.platforms).toEqual(['standalonewindows', 'android']);
        expect(detail.worldName).toBe('World A');
        expect(detail.isClosed).toBe(false);
    });

    it('个人房间：创建者是用户；容量回退到世界', () => {
        const detail = normalizeMobileInstanceDetail({
            location: 'wrld_a:12345~private(usr_owner)~region(us)',
            json: {
                userCount: 2,
                ownerId: 'usr_owner',
                owner: { id: 'usr_owner', displayName: 'Owner' }
            },
            worldCapacity: 16
        });

        expect(detail.creatorUserId).toBe('usr_owner');
        expect(detail.creatorUserName).toBe('Owner');
        expect(detail.creatorGroupId).toBe('');
        expect(detail.capacity).toBe(16);
        expect(detail.occupants).toBe(2);
        expect(detail.accessType).toBe('invite');
    });
});

describe('位置 / 短名 / 链接', () => {
    it('自我邀请与复制用的位置形态（与桌面 `resolveLaunchLocation` 同口径）', () => {
        expect(resolveInstanceInviteLocation('wrld_a:12345~region(us)')).toBe(
            'wrld_a:12345~region(us)'
        );
        expect(resolveInstanceInviteLocation('wrld_a')).toBe('wrld_a');
        expect(isConcreteInstanceLocation('wrld_a:12345~region(us)')).toBe(
            true
        );
        expect(isConcreteInstanceLocation('offline')).toBe(false);
        expect(isConcreteInstanceLocation('wrld_a')).toBe(false);
    });

    it('短名优先级：shortName → secureName → 位置里的 shortName', () => {
        expect(
            resolveInstanceShortName({
                shortName: 'a',
                secureName: 'b',
                tag: 'wrld_a:1'
            })
        ).toBe('a');
        expect(
            resolveInstanceShortName({
                shortName: '',
                secureName: 'b',
                tag: 'wrld_a:1'
            })
        ).toBe('b');
        expect(
            resolveInstanceShortName({
                shortName: '',
                secureName: '',
                tag: 'wrld_a:1&shortName=zzz'
            })
        ).toBe('zzz');
    });

    it('启动链接 / 短链接 / 路由', () => {
        expect(mobileInstanceLaunchUrl('wrld_a:12345~region(us)', 'sn')).toBe(
            'https://vrchat.com/home/launch?worldId=wrld_a&instanceId=12345~region(us)&shortName=sn'
        );
        expect(mobileInstanceLaunchUrl('wrld_a', '')).toBe('');
        expect(mobileInstanceShortUrl('sn')).toBe('https://vrch.at/sn');
        expect(mobileInstanceShortUrl('')).toBe('');
        expect(mobileWorldRoutePath('wrld_a:12345')).toBe('/worlds/wrld_a');
        expect(mobileInstanceRoutePath('wrld_a:12345~region(us)')).toBe(
            '/instance?location=wrld_a%3A12345~region(us)'
        );
    });

    it('sameLocationTag：同世界 + 同房间（含标记）即同一个房间', () => {
        expect(
            sameLocationTag(
                'wrld_a:12345~region(us)',
                'wrld_a:12345~region(us)'
            )
        ).toBe(true);
        expect(sameLocationTag('wrld_a:12345', 'wrld_b:12345')).toBe(false);
        expect(sameLocationTag('wrld_a:1', 'wrld_a:2')).toBe(false);
        expect(sameLocationTag('', 'wrld_a:1')).toBe(false);
        // 桌面同口径：`instanceId` 含标记，缺标记的位置不算同一个房间。
        expect(sameLocationTag('wrld_a:12345~region(us)', 'wrld_a:12345')).toBe(
            false
        );
    });
});

describe('活跃实例', () => {
    it('normalizeMobileActiveInstance：拿不到真实位置的行丢弃', () => {
        expect(normalizeMobileActiveInstance({ id: 'x' })).toBeNull();
        expect(
            normalizeMobileActiveInstance({
                location: 'wrld_a:12345~region(us)',
                world: { id: 'wrld_a', name: 'World A' },
                userCount: 4,
                capacity: 20,
                ownerId: 'usr_owner',
                ownerName: 'Owner',
                displayName: 'Party'
            })
        ).toEqual({
            location: 'wrld_a:12345~region(us)',
            worldId: 'wrld_a',
            worldName: 'World A',
            occupants: 4,
            capacity: 20,
            displayName: 'Party',
            ownerId: 'usr_owner',
            ownerName: 'Owner',
            shortName: ''
        });
    });

    it('只保留该世界的活跃房间', () => {
        const rows = buildMobileActiveInstanceRows({
            rawRows: [
                { location: 'wrld_a:1~region(us)', userCount: 2 },
                { location: 'wrld_b:2~region(us)', userCount: 9 }
            ],
            worldId: 'wrld_a',
            worldCapacity: 16
        });

        expect(rows).toHaveLength(1);
        expect(rows[0].worldId).toBe('wrld_a');
        expect(rows[0].capacity).toBe(16);
    });
});

describe('标签与文案键', () => {
    it('分组：作者标签 / 内容警告 / 功能限制 / 属性 / 域名', () => {
        const groups = mobileWorldTagGroups(
            world({
                tags: [
                    'author_tag_cool',
                    'content_horror',
                    'content_unknown',
                    'feature_emoji_disabled',
                    'debug_allowed'
                ],
                urlList: ['video.example.com'],
                unityPackageUrl: 'https://example.com/pkg'
            })
        );

        expect(groups.authorTags).toEqual(['cool']);
        expect(groups.warnings.map((chip) => chip.key)).toEqual([
            'content_horror',
            'content_unknown'
        ]);
        expect(groups.warnings[0].labelKey).toBe(
            'worlddetail.tag_content_horror'
        );
        expect(groups.warnings[1].labelKey).toBe('');
        expect(groups.warnings[1].fallbackLabel).toBe('unknown');
        expect(groups.restrictions.map((chip) => chip.labelKey)).toEqual([
            'worlddetail.tag_emoji_disabled'
        ]);
        expect(groups.attributes.map((chip) => chip.key)).toEqual([
            'debug_allowed',
            'future_proofing'
        ]);
        expect(groups.domains).toEqual(['video.example.com']);
    });

    it('访问类型 / 区域文案键', () => {
        expect(mobileAccessTypeLabelKey('groupPlus')).toBe(
            'worlddetail.access_group_plus'
        );
        expect(mobileAccessTypeLabelKey('nope')).toBe('');
        expect(mobileRegionLabelKey('use')).toBe(
            'worlddetail.instance_region_use'
        );
        expect(mobileRegionLabelKey('')).toBe('');
    });
});

describe('杂项', () => {
    it('实例描述是世界描述的前缀时不重复显示', () => {
        expect(customInstanceDescription('Base', 'Base description')).toBe('');
        expect(customInstanceDescription('Other', 'Base description')).toBe(
            'Other'
        );
        expect(customInstanceDescription('', 'Base')).toBe('');
    });

    it('创建者展示名', () => {
        const rows = buildMobileInstanceRows({
            worldId: 'wrld_a',
            entries: [['1~group(grp_x)', 1]]
        });
        expect(instanceCreatorLabel(rows[0])).toBe('grp_x');
    });

    it('找不到世界的错误识别', () => {
        expect(
            isWorldNotFoundError(new Error('World wrld_a not found.'), 'wrld_a')
        ).toBe(true);
        expect(
            isWorldNotFoundError(new Error('World wrld_b not found.'), 'wrld_a')
        ).toBe(false);
        expect(isWorldNotFoundError(new Error('boom'), 'wrld_a')).toBe(false);
    });
});
