import { describe, expect, it } from 'vitest';

import {
    MOBILE_NOTHING_OWNED,
    buildPurchaseInput,
    canPurchaseListing,
    collectOwnedIds,
    collectPurchaseTypes,
    countStoreListings,
    dedupePurchasesById,
    filterStoreShelves,
    isListingOwned,
    listingDaysLeft,
    listingPurchasePrice,
    mergeFreeStoreListings,
    mergeStoreShelves,
    normalizeFreeStoreListing,
    normalizeLicensedAvatarRow,
    normalizePurchaseRow,
    normalizeStoreListing,
    normalizeStoreShelf,
    normalizeTransactionRow,
    paginateStoreShelves,
    parseShelfArray,
    profileHasVrcPlus,
    selectPurchaseRows,
    type MobileStoreListing,
    type MobileStoreShelf
} from './storeModel';

/**
 * 商城纯逻辑：货架 / listing 规整（active 过滤、banner / logo 选择、bio 符号替换）、
 * 搜索、分页、已拥有判定、VRC+ 三态下的成交价、购买入参、剩余天数、免费物品合并。
 */

function listing(
    overrides: Partial<MobileStoreListing> = {}
): MobileStoreListing {
    return {
        id: 'lst_1',
        displayName: 'Item',
        description: '',
        subtitle: 'Sub',
        imageId: 'file_1',
        imageUrl: '',
        priceTokens: 100,
        vrcPlusDiscountPrice: null,
        productIds: [],
        listingType: 'permanent',
        whenToExpire: '',
        ...overrides
    };
}

function shelf(overrides: Partial<MobileStoreShelf> = {}): MobileStoreShelf {
    return {
        id: 'shelf_1',
        shelfTitle: 'Shelf',
        shelfDescription: '',
        bannerImageId: '',
        logoImageId: '',
        iconImageId: '',
        listings: [listing()],
        ...overrides
    };
}

describe('storeModel', () => {
    it('parseShelfArray 只保留对象行', () => {
        expect(parseShelfArray([{ id: 'a' }, 'x', 1, null])).toEqual([
            { id: 'a' }
        ]);
        expect(parseShelfArray({ id: 'a' })).toEqual([]);
    });

    it('normalizeStoreListing：没有 id 的条目直接丢弃，bio 符号被替换', () => {
        expect(normalizeStoreListing({ displayName: 'x' })).toBeNull();
        expect(normalizeStoreListing('nope')).toBeNull();

        const parsed = normalizeStoreListing({
            id: ' lst_1 ',
            displayName: 'Hi ＠friend',
            description: '＃tag',
            subtitle: 'Sub',
            imageId: 'file_1',
            priceTokens: '250',
            vrcPlusDiscountPrice: 100,
            productIds: ['prod_1', ' ', 3],
            listingType: 'permanent',
            whenToExpire: '2026-12-31T00:00:00.000Z'
        });
        expect(parsed?.id).toBe('lst_1');
        // `replaceBioSymbols` 把全角 / 特殊符号还原成 ASCII。
        expect(parsed?.displayName).toBe('Hi @friend');
        expect(parsed?.description).toBe('#tag');
        expect(parsed?.priceTokens).toBe(250);
        expect(parsed?.vrcPlusDiscountPrice).toBe(100);
        expect(parsed?.productIds).toEqual(['prod_1']);
    });

    it('normalizeStoreListing：折扣价缺失 → null（不是 0）', () => {
        expect(
            normalizeStoreListing({ id: 'a', vrcPlusDiscountPrice: null })
                ?.vrcPlusDiscountPrice
        ).toBeNull();
        expect(
            normalizeStoreListing({ id: 'a' })?.vrcPlusDiscountPrice
        ).toBeNull();
        expect(
            normalizeStoreListing({ id: 'a', vrcPlusDiscountPrice: 0 })
                ?.vrcPlusDiscountPrice
        ).toBe(0);
    });

    it('normalizeStoreShelf：只保留 active 的 listing，banner / logo 选择照桌面', () => {
        const parsed = normalizeStoreShelf({
            id: 'shelf_1',
            shelfTitle: 'Shelf',
            shelfClientBannerImageId: 'file_client',
            shelfBackgroundImageId: 'file_bg',
            shelfMobileLogoImageId: 'file_logo',
            shelfMobileHeroBannerImageId: 'file_hero',
            shelfIconImageId: 'file_icon',
            listings: [
                { id: 'a', active: true },
                { id: 'b', active: false },
                { id: '', active: true },
                'nope'
            ]
        });
        expect(parsed?.bannerImageId).toBe('file_client');
        // 有 client banner 时不叠 logo。
        expect(parsed?.logoImageId).toBe('');
        expect(parsed?.iconImageId).toBe('file_icon');
        expect(parsed?.listings.map((item) => item.id)).toEqual(['a']);

        const withoutClientBanner = normalizeStoreShelf({
            id: 'shelf_2',
            shelfBackgroundImageId: 'file_bg',
            shelfMobileLogoImageId: '',
            shelfMobileHeroBannerImageId: 'file_hero'
        });
        expect(withoutClientBanner?.bannerImageId).toBe('file_bg');
        expect(withoutClientBanner?.logoImageId).toBe('file_hero');
    });

    it('mergeStoreShelves 按请求顺序合并', () => {
        const merged = mergeStoreShelves([{ id: 'a' }, 'nope', { id: 'b' }]);
        expect(merged.map((item) => item.id)).toEqual(['a', 'b']);
    });

    it('filterStoreShelves：命中名称或副标题，没有命中的货架整条隐藏', () => {
        const shelves = [
            shelf({ id: 'a', listings: [listing({ displayName: 'Alpha' })] }),
            shelf({
                id: 'b',
                listings: [listing({ id: 'lst_2', subtitle: 'Beta pack' })]
            })
        ];
        expect(filterStoreShelves(shelves, '')).toHaveLength(2);
        expect(
            filterStoreShelves(shelves, 'alpha').map((item) => item.id)
        ).toEqual(['a']);
        expect(
            filterStoreShelves(shelves, 'beta').map((item) => item.id)
        ).toEqual(['b']);
        expect(filterStoreShelves(shelves, 'zzz')).toEqual([]);
    });

    it('paginateStoreShelves：按货架顺序累计，截断到 0 条的货架整条隐藏', () => {
        const shelves = [
            shelf({
                id: 'a',
                listings: [listing({ id: '1' }), listing({ id: '2' })]
            }),
            shelf({ id: 'b', listings: [listing({ id: '3' })] }),
            shelf({ id: 'c', listings: [] })
        ];
        expect(countStoreListings(shelves)).toBe(3);

        const firstPage = paginateStoreShelves(shelves, 2);
        expect(firstPage.map((item) => item.id)).toEqual(['a', 'c']);
        expect(firstPage[0].listings).toHaveLength(2);

        const secondPage = paginateStoreShelves(shelves, 3);
        expect(secondPage.map((item) => item.id)).toEqual(['a', 'b', 'c']);
        // 预算用完后的货架被截断成 0 条 → 隐藏。
        expect(paginateStoreShelves(shelves, 2).some((s) => s.id === 'b')).toBe(
            false
        );
        // 本来就空的货架保留。
        expect(paginateStoreShelves(shelves, 0).map((item) => item.id)).toEqual(
            ['c']
        );
    });

    it('collectOwnedIds / isListingOwned：只看本人且生效的记录', () => {
        const rows = [
            normalizePurchaseRow({
                purchaseId: 'p1',
                buyerId: 'usr_self',
                listingId: 'lst_1',
                purchaseActive: true,
                products: [{ id: 'prod_1' }]
            })!,
            normalizePurchaseRow({
                purchaseId: 'p2',
                buyerId: 'usr_other',
                listingId: 'lst_2',
                purchaseActive: true
            })!,
            normalizePurchaseRow({
                purchaseId: 'p3',
                buyerId: 'usr_self',
                listingId: 'lst_3',
                purchaseActive: false
            })!
        ];
        const owned = collectOwnedIds(rows, 'usr_self');
        expect([...owned.listingIds]).toEqual(['lst_1']);
        expect([...owned.productIds]).toEqual(['prod_1']);

        expect(isListingOwned(listing({ id: 'lst_1' }), owned)).toBe(true);
        expect(
            isListingOwned(
                listing({ id: 'lst_x', productIds: ['prod_1'] }),
                owned
            )
        ).toBe(true);
        // 只有全部 productIds 都已拥有才算拥有。
        expect(
            isListingOwned(
                listing({ id: 'lst_x', productIds: ['prod_1', 'prod_2'] }),
                owned
            )
        ).toBe(false);
        expect(
            isListingOwned(listing({ id: 'lst_9' }), MOBILE_NOTHING_OWNED)
        ).toBe(false);
    });

    it('dedupePurchasesById：按 purchaseId 去重（后写覆盖），无 id 的全部保留', () => {
        const rows = [
            normalizePurchaseRow({ purchaseId: 'p1', listingId: 'a' })!,
            normalizePurchaseRow({ purchaseId: 'p1', listingId: 'b' })!,
            normalizePurchaseRow({ listingId: 'c' })!,
            normalizePurchaseRow({ listingId: 'd' })!
        ];
        const deduped = dedupePurchasesById(rows);
        expect(deduped.map((row) => row.listingId)).toEqual(['b', 'c', 'd']);
    });

    it('selectPurchaseRows：只留本人并按购买时间倒序', () => {
        const rows = [
            normalizePurchaseRow({
                purchaseId: 'p1',
                buyerId: 'usr_self',
                purchaseDate: '2026-01-01T00:00:00.000Z'
            })!,
            normalizePurchaseRow({
                purchaseId: 'p2',
                buyerId: 'usr_self',
                purchaseDate: '2026-03-01T00:00:00.000Z'
            })!,
            normalizePurchaseRow({
                purchaseId: 'p3',
                buyerId: 'usr_other',
                purchaseDate: '2026-05-01T00:00:00.000Z'
            })!
        ];
        expect(
            selectPurchaseRows(rows, 'usr_self').map((row) => row.purchaseId)
        ).toEqual(['p2', 'p1']);
    });

    it('collectPurchaseTypes：去重且忽略空类型', () => {
        const rows = [
            normalizePurchaseRow({ listingType: 'permanent' })!,
            normalizePurchaseRow({ listingType: 'permanent' })!,
            normalizePurchaseRow({ listingType: '' })!
        ];
        expect(collectPurchaseTypes(rows)).toEqual(['permanent']);
    });

    it('listingPurchasePrice：VRC+ 三态', () => {
        const discounted = listing({
            priceTokens: 100,
            vrcPlusDiscountPrice: 60
        });
        // 未知 → null（没有可信成交价）。
        expect(listingPurchasePrice(discounted, null)).toBeNull();
        // 非 VRC+ → 原价。
        expect(listingPurchasePrice(discounted, false)).toBe(100);
        // VRC+ → 折扣价（含 0）。
        expect(listingPurchasePrice(discounted, true)).toBe(60);
        expect(
            listingPurchasePrice(
                listing({ priceTokens: 100, vrcPlusDiscountPrice: 0 }),
                true
            )
        ).toBe(0);
        // 没有折扣价 → 原价。
        expect(listingPurchasePrice(listing(), true)).toBe(100);
    });

    it('buildPurchaseInput：quantity 固定 1；VRC+ 未知 → null', () => {
        expect(buildPurchaseInput(listing({ priceTokens: 100 }), true)).toEqual(
            {
                listingId: 'lst_1',
                totalPrice: 100,
                quantity: 1
            }
        );
        expect(buildPurchaseInput(listing(), null)).toBeNull();
    });

    it('canPurchaseListing：余额未知 / 不足 / 正在购买 / VRC+ 未知一律 false', () => {
        const item = listing({ priceTokens: 100, vrcPlusDiscountPrice: 60 });
        const base = {
            listing: item,
            purchasingListingId: '',
            balance: 100,
            vrcPlus: false as boolean | null
        };
        expect(canPurchaseListing(base)).toBe(true);
        expect(canPurchaseListing({ ...base, balance: null })).toBe(false);
        expect(canPurchaseListing({ ...base, balance: 99 })).toBe(false);
        expect(
            canPurchaseListing({ ...base, purchasingListingId: 'lst_1' })
        ).toBe(false);
        expect(canPurchaseListing({ ...base, vrcPlus: null })).toBe(false);
        // VRC+ 折扣后余额够用。
        expect(
            canPurchaseListing({ ...base, balance: 60, vrcPlus: true })
        ).toBe(true);
    });

    it('listingDaysLeft：已过期 / 无法解析 → null', () => {
        const now = Date.parse('2026-12-13T00:00:00.000Z');
        expect(
            listingDaysLeft(
                listing({ whenToExpire: '2026-12-15T00:00:00.000Z' }),
                now
            )
        ).toBe(2);
        expect(
            listingDaysLeft(
                listing({ whenToExpire: '2026-12-01T00:00:00.000Z' }),
                now
            )
        ).toBeNull();
        expect(
            listingDaysLeft(listing({ whenToExpire: 'nope' }), now)
        ).toBeNull();
    });

    it('normalizeTransactionRow / normalizeLicensedAvatarRow 缺失字段兜底', () => {
        expect(normalizeTransactionRow('nope')).toBeNull();
        const transaction = normalizeTransactionRow({
            transactionLineId: ' t1 ',
            listingDisplayName: 'Hi ＠friend',
            amount: '50',
            balance: 'x'
        })!;
        expect(transaction.transactionLineId).toBe('t1');
        expect(transaction.listingDisplayName).toBe('Hi @friend');
        expect(transaction.amount).toBe(50);
        expect(transaction.balance).toBeNull();

        expect(normalizeLicensedAvatarRow({ name: 'x' })).toBeNull();
        const avatar = normalizeLicensedAvatarRow({
            id: 'avtr_1',
            name: ' Avatar ',
            author_id: 'usr_a',
            thumbnail_image_url: 'https://img.test/a.png'
        })!;
        expect(avatar).toEqual({
            id: 'avtr_1',
            name: 'Avatar',
            authorId: 'usr_a',
            authorName: 'usr_a',
            thumbnailImageUrl: 'https://img.test/a.png',
            imageUrl: '',
            releaseStatus: 'unknown'
        });
    });

    it('normalizeFreeStoreListing：没有 id 丢弃，名称过 bio 符号替换', () => {
        expect(normalizeFreeStoreListing({ displayName: 'x' })).toBeNull();
        expect(
            normalizeFreeStoreListing({ id: 'lst_free', displayName: 'Hi ＠x' })
        ).toEqual({
            id: 'lst_free',
            displayName: 'Hi @x',
            subtitle: '',
            imageId: '',
            imageUrl: ''
        });
    });

    it('mergeFreeStoreListings：未开替换、已开 append、按 id 去重', () => {
        const current = [
            {
                id: 'a',
                displayName: 'A',
                subtitle: '',
                imageId: '',
                imageUrl: ''
            }
        ];
        const incoming = [
            {
                id: 'a',
                displayName: 'A',
                subtitle: '',
                imageId: '',
                imageUrl: ''
            },
            {
                id: 'b',
                displayName: 'B',
                subtitle: '',
                imageId: '',
                imageUrl: ''
            }
        ];
        expect(
            mergeFreeStoreListings({
                current,
                incoming,
                dialogOpen: false
            }).map((item) => item.id)
        ).toEqual(['a', 'b']);
        expect(
            mergeFreeStoreListings({
                current,
                incoming,
                dialogOpen: true
            }).map((item) => item.id)
        ).toEqual(['a', 'b']);
        expect(
            mergeFreeStoreListings({
                current,
                incoming: [incoming[0]],
                dialogOpen: true
            }).map((item) => item.id)
        ).toEqual(['a']);
    });

    it('profileHasVrcPlus：三种响应体口径', () => {
        expect(profileHasVrcPlus(null)).toBe(false);
        expect(profileHasVrcPlus({ tags: ['system_supporter'] })).toBe(true);
        expect(profileHasVrcPlus({ $isVRCPlus: true })).toBe(true);
        expect(profileHasVrcPlus({ hasVrcPlus: true })).toBe(true);
        expect(profileHasVrcPlus({ hasVrcPlus: false, tags: [] })).toBe(false);
    });
});
