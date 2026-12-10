import { describe, expect, it } from 'vitest';

import {
    buildInfoPushCategories,
    getInfoPushAction,
    getInfoPushArticleBlocks,
    getInfoPushCategory,
    getInfoPushCategoryLabel,
    getInfoPushDescription,
    getInfoPushDomains,
    getInfoPushImageUrl,
    getInfoPushLinkLabel,
    getInfoPushLinks,
    getInfoPushName,
    getInfoPushStatus,
    isInfoPushBannerCategory,
    isInfoPushLinkActionable,
    parseInfoPushList,
    sortInfoPushEntries,
    toPlainText,
    type InfoPushEntry
} from './infoPushModel';

function entry(overrides: Record<string, unknown> = {}): InfoPushEntry {
    const [parsed] = parseInfoPushList([
        {
            id: 'ip_1',
            type: 'HelpArticle',
            tags: ['help-article'],
            data: {},
            isEnabled: true,
            ...overrides
        }
    ]);
    return parsed!;
}

describe('parseInfoPushList', () => {
    it('keeps only object rows and normalizes the known fields', () => {
        const rows = parseInfoPushList([
            {
                id: 'ip_1',
                type: 'HelpArticle',
                tags: ['help-article', 7],
                data: { title: 'Hello' },
                startDate: '2026-01-01T00:00:00.000Z',
                endDate: '2026-02-01T00:00:00.000Z',
                createdAt: '2025-12-01T00:00:00.000Z',
                isEnabled: false,
                priority: 3,
                requireClientTags: ['client-1', null]
            },
            'nope',
            null
        ]);

        expect(rows).toHaveLength(1);
        expect(rows[0]).toEqual({
            id: 'ip_1',
            type: 'HelpArticle',
            tags: ['help-article'],
            data: { title: 'Hello' },
            startDate: '2026-01-01T00:00:00.000Z',
            endDate: '2026-02-01T00:00:00.000Z',
            createdAt: '2025-12-01T00:00:00.000Z',
            isEnabled: false,
            priority: 3,
            requireClientTags: ['client-1']
        });
    });

    it('returns an empty list for non-array payloads', () => {
        expect(parseInfoPushList({ error: 'nope' })).toEqual([]);
        expect(parseInfoPushList(null)).toEqual([]);
    });
});

describe('categories', () => {
    it('uses the first known tag and falls back to other', () => {
        expect(getInfoPushCategory(entry({ tags: ['help-article'] }))).toBe(
            'help-article'
        );
        // 旧版按条目自身 tag 顺序取第一个已知分类（不是 CATEGORY_ORDER 优先级）。
        expect(
            getInfoPushCategory(
                entry({ tags: ['quick-menu-banner', 'help-article'] })
            )
        ).toBe('quick-menu-banner');
        expect(getInfoPushCategory(entry({ tags: ['unknown-tag'] }))).toBe(
            'other'
        );
        expect(getInfoPushCategory(entry({ tags: undefined }))).toBe('other');
    });

    it('orders known categories first, then by count and name', () => {
        const categories = buildInfoPushCategories([
            entry({ id: 'a', tags: ['other-tag'] }),
            entry({ id: 'b', tags: ['other-tag-2'] }),
            entry({ id: 'c', tags: ['loading-screen-banners'] }),
            entry({ id: 'd', tags: ['quick-menu-banner'] }),
            entry({ id: 'e', tags: ['quick-menu-banner'] }),
            entry({ id: 'f', tags: ['help-article'] })
        ]);

        expect(categories).toEqual([
            { name: 'help-article', count: 1 },
            { name: 'quick-menu-banner', count: 2 },
            { name: 'loading-screen-banners', count: 1 },
            { name: 'other', count: 2 }
        ]);
    });

    it('labels only the known categories through i18n', () => {
        const translate = (key: string) => `t:${key}`;
        expect(getInfoPushCategoryLabel('help-article', translate)).toBe(
            't:dialog.info_push.categories.help-article'
        );
        expect(getInfoPushCategoryLabel('other', translate)).toBe('other');
        expect(isInfoPushBannerCategory('quick-menu-banner')).toBe(true);
        expect(isInfoPushBannerCategory('loading-screen-banners')).toBe(true);
        expect(isInfoPushBannerCategory('help-article')).toBe(false);
    });
});

describe('sorting', () => {
    it('sorts by start date descending and falls back to createdAt', () => {
        const rows = sortInfoPushEntries([
            entry({ id: 'old', startDate: '2026-01-01T00:00:00.000Z' }),
            entry({
                id: 'new',
                startDate: '2026-03-01T00:00:00.000Z',
                createdAt: '2026-02-01T00:00:00.000Z'
            }),
            entry({
                id: 'created-only',
                createdAt: '2026-02-01T00:00:00.000Z'
            }),
            entry({ id: 'undated' })
        ]);

        expect(rows.map((row) => row.id)).toEqual([
            'new',
            'created-only',
            'old',
            'undated'
        ]);
    });
});

describe('display fields', () => {
    it('resolves the name through the legacy field priority', () => {
        expect(
            getInfoPushName(entry({ data: { name: { fallback: 'A' } } }))
        ).toBe('A');
        expect(getInfoPushName(entry({ data: { title: 'B' } }))).toBe('B');
        expect(
            getInfoPushName(entry({ data: { contentList: { name: 'C' } } }))
        ).toBe('C');
        expect(getInfoPushName(entry({ data: { finalName: 'D' } }))).toBe('D');
        expect(getInfoPushName(entry({ data: { worldTag: 'E' } }))).toBe('E');
        expect(getInfoPushName(entry({ data: { version: 'F' } }))).toBe('F');
        expect(getInfoPushName(entry({ data: {} }))).toBe('ip_1');
    });

    it('resolves the description through the legacy field priority', () => {
        expect(
            getInfoPushDescription(
                entry({ data: { description: { fallback: 'A' } } })
            )
        ).toBe('A');
        expect(getInfoPushDescription(entry({ data: { subtitle: 'B' } }))).toBe(
            'B'
        );
        expect(
            getInfoPushDescription(entry({ data: { tooltipDescription: 'C' } }))
        ).toBe('C');
        expect(
            getInfoPushDescription(entry({ data: { disclaimerText: 'D' } }))
        ).toBe('D');
        expect(getInfoPushDescription(entry({ data: { body: 'E' } }))).toBe(
            'E'
        );
        expect(
            getInfoPushDescription(
                entry({ data: { search: { searchQuery: 'F' } } })
            )
        ).toBe('F');
        expect(
            getInfoPushDescription(entry({ data: { authorName: 'G' } }))
        ).toBe('G');
        expect(getInfoPushDescription(entry({ data: {} }))).toBe('');
    });

    it('resolves the image through the legacy field priority', () => {
        expect(
            getInfoPushImageUrl(
                entry({
                    data: {
                        imageUrl: 'a',
                        thumbnailImageUrl: 'b',
                        bannerImageUrl: 'c',
                        iconImageUrl: 'd'
                    }
                })
            )
        ).toBe('a');
        expect(
            getInfoPushImageUrl(
                entry({ data: { thumbnailImageUrl: 'b', iconImageUrl: 'd' } })
            )
        ).toBe('b');
        expect(
            getInfoPushImageUrl(
                entry({ data: { bannerImageUrl: 'c', iconImageUrl: 'd' } })
            )
        ).toBe('c');
        expect(
            getInfoPushImageUrl(entry({ data: { iconImageUrl: 'd' } }))
        ).toBe('d');
        expect(getInfoPushImageUrl(entry({ data: {} }))).toBe('');
    });
});

describe('status', () => {
    const now = Date.parse('2026-06-01T00:00:00.000Z');

    it('reports disabled before anything else', () => {
        expect(
            getInfoPushStatus(
                entry({
                    isEnabled: false,
                    endDate: '2020-01-01T00:00:00.000Z'
                }),
                now
            )
        ).toBe('disabled');
    });

    it('reports expired and scheduled windows', () => {
        expect(
            getInfoPushStatus(
                entry({ endDate: '2026-05-01T00:00:00.000Z' }),
                now
            )
        ).toBe('expired');
        expect(
            getInfoPushStatus(
                entry({ startDate: '2026-07-01T00:00:00.000Z' }),
                now
            )
        ).toBe('scheduled');
        expect(
            getInfoPushStatus(
                entry({
                    startDate: '2026-05-01T00:00:00.000Z',
                    endDate: '2026-07-01T00:00:00.000Z'
                }),
                now
            )
        ).toBe('');
    });
});

describe('article blocks', () => {
    it('strips markup and keeps headings, images and videos', () => {
        expect(toPlainText('<b>Hi</b><br/>there&nbsp;you')).toBe(
            'Hi\nthere you'
        );

        const blocks = getInfoPushArticleBlocks(
            entry({
                data: {
                    article: {
                        content: [
                            { imageUrl: 'https://img/1.png' },
                            { videoUrl: 'https://video/1' },
                            { text: '<size=20><b>Heading</b></size>' },
                            { text: 'plain <i>text</i>' },
                            { text: '   ' },
                            { text: '' }
                        ]
                    }
                }
            })
        );

        expect(blocks).toEqual([
            { type: 'image', value: 'https://img/1.png' },
            { type: 'video', value: 'https://video/1' },
            { type: 'heading', value: 'Heading' },
            { type: 'text', value: 'plain text' }
        ]);
    });

    it('returns no blocks without an article payload', () => {
        expect(getInfoPushArticleBlocks(entry({ data: {} }))).toEqual([]);
    });
});

describe('links', () => {
    const itemsById = new Map<string, InfoPushEntry>([
        ['ip_target', entry({ id: 'ip_target', data: { title: 'Target' } })]
    ]);
    const translate = (key: string) => `t:${key}`;

    it('reads the onPressed action', () => {
        expect(
            getInfoPushAction(
                entry({
                    data: {
                        onPressed: {
                            command: 'OpenURL',
                            parameters: ['https://vrchat.com']
                        }
                    }
                })
            )
        ).toEqual({
            command: 'OpenURL',
            target: 'https://vrchat.com',
            name: ''
        });
        expect(
            getInfoPushAction(entry({ data: { onPressed: {} } }))
        ).toBeNull();
        expect(getInfoPushAction(entry({ data: {} }))).toBeNull();
    });

    it('merges article links and drops duplicates and command-less rows', () => {
        const links = getInfoPushLinks(
            entry({
                data: {
                    article: {
                        moreInfoLinks: [
                            {
                                command: 'OpenURL',
                                parameters: ['https://a'],
                                name: 'A'
                            },
                            { command: 'OpenURL', parameters: ['https://a'] },
                            { parameters: ['https://b'] }
                        ],
                        embeddedLinkData: [
                            {
                                command: 'OpenHelpArticle',
                                parameters: ['ip_target']
                            }
                        ]
                    }
                }
            })
        );

        expect(links).toEqual([
            { command: 'OpenURL', target: 'https://a', name: 'A' },
            { command: 'OpenHelpArticle', target: 'ip_target', name: '' }
        ]);
    });

    it('only treats resolvable links as actionable', () => {
        expect(
            isInfoPushLinkActionable(
                { command: 'OpenURL', target: 'https://a', name: '' },
                itemsById
            )
        ).toBe(true);
        expect(
            isInfoPushLinkActionable(
                { command: 'OpenURL', target: '', name: '' },
                itemsById
            )
        ).toBe(false);
        expect(
            isInfoPushLinkActionable(
                { command: 'OpenHelpArticle', target: 'ip_target', name: '' },
                itemsById
            )
        ).toBe(true);
        expect(
            isInfoPushLinkActionable(
                { command: 'OpenHelpArticle', target: 'missing', name: '' },
                itemsById
            )
        ).toBe(false);
        expect(
            isInfoPushLinkActionable(
                { command: 'Unknown', target: 'x', name: '' },
                itemsById
            )
        ).toBe(false);
        expect(isInfoPushLinkActionable(null, itemsById)).toBe(false);
    });

    it('labels links by name, then target article, then command', () => {
        expect(
            getInfoPushLinkLabel(
                { command: 'OpenURL', target: 'https://a', name: 'Named' },
                itemsById,
                translate
            )
        ).toBe('Named');
        expect(
            getInfoPushLinkLabel(
                { command: 'OpenHelpArticle', target: 'ip_target', name: '' },
                itemsById,
                translate
            )
        ).toBe('Target');
        expect(
            getInfoPushLinkLabel(
                { command: 'OpenURL', target: 'https://a', name: '' },
                itemsById,
                translate
            )
        ).toBe('t:dialog.info_push.open_link');
        expect(
            getInfoPushLinkLabel(
                { command: 'OpenHelpArticle', target: 'missing', name: '' },
                itemsById,
                translate
            )
        ).toBe('OpenHelpArticle');
    });
});

describe('domains', () => {
    it('reads the domain list and drops empty entries', () => {
        expect(
            getInfoPushDomains(
                entry({
                    data: {
                        domainList: [
                            { domain: 'vrchat.com' },
                            { domain: '' },
                            'nope'
                        ]
                    }
                })
            )
        ).toEqual(['vrchat.com']);
        expect(getInfoPushDomains(entry({ data: {} }))).toEqual([]);
    });
});
