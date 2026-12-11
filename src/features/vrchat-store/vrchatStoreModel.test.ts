import { describe, expect, it } from 'vitest';

import {
    buildPurchaseInput,
    canPurchaseListing,
    collectOwnedIds,
    dedupePurchasesById,
    filterStoreShelves,
    isListingOwned,
    listingDaysLeft,
    listingPurchasePrice,
    mergeFreeStoreListings,
    mergeStoreShelves,
    normalizeFreeStoreListing,
    normalizeStoreListing,
    parseShelfArray,
    profileHasVrcPlus,
    type EconomyPurchaseRow,
    type StoreListing
} from './vrchatStoreModel';

function rawShelf(overrides: Record<string, unknown> = {}) {
    return {
        id: 'shl_1',
        shelfTitle: 'Featured',
        shelfDescription: 'Featured items',
        shelfClientBannerImageId: 'file_client',
        shelfBackgroundImageId: 'file_background',
        shelfMobileLogoImageId: 'file_logo',
        shelfMobileHeroBannerImageId: 'file_hero',
        shelfIconImageId: 'file_icon',
        listings: [
            {
                id: 'lst_active',
                active: true,
                displayName: 'Cool ＋ Item',
                description: 'Costs ＄',
                subtitle: 'Subtitle',
                imageId: 'file_image',
                priceTokens: 100,
                vrcPlusDiscountPrice: 80,
                productIds: ['prd_a', 'prd_b'],
                listingType: 'permanent',
                whenToExpire: '2026-12-20T00:00:00.000Z'
            },
            {
                id: 'lst_inactive',
                active: false,
                displayName: 'Hidden',
                priceTokens: 50
            }
        ],
        ...overrides
    };
}

function listing(overrides: Partial<StoreListing> = {}): StoreListing {
    return {
        id: 'lst_1',
        displayName: 'Item',
        description: '',
        subtitle: '',
        imageId: '',
        imageUrl: '',
        priceTokens: 100,
        vrcPlusDiscountPrice: null,
        productIds: [],
        listingType: '',
        whenToExpire: '',
        ...overrides
    };
}

describe('store shelves', () => {
    it('parses only record entries from the shelf array', () => {
        expect(parseShelfArray([{ id: 'a' }, 'nope', 1, null])).toEqual([
            { id: 'a' }
        ]);
        expect(parseShelfArray({ shelves: [] })).toEqual([]);
        expect(parseShelfArray(null)).toEqual([]);
    });

    it('keeps active listings and runs replaceBioSymbols on name and description', () => {
        const shelves = mergeStoreShelves([rawShelf()]);

        expect(shelves).toHaveLength(1);
        expect(shelves[0].listings.map((entry) => entry.id)).toEqual([
            'lst_active'
        ]);
        expect(shelves[0].listings[0].displayName).toBe('Cool + Item');
        expect(shelves[0].listings[0].description).toBe('Costs $');
    });

    it('prefers the client banner and drops the logo when it exists', () => {
        const [shelf] = mergeStoreShelves([rawShelf()]);

        expect(shelf.bannerImageId).toBe('file_client');
        expect(shelf.logoImageId).toBe('');
        expect(shelf.iconImageId).toBe('file_icon');
    });

    it('falls back to background banner and mobile logo / hero banner', () => {
        const [withMobileLogo] = mergeStoreShelves([
            rawShelf({ shelfClientBannerImageId: '' })
        ]);
        expect(withMobileLogo.bannerImageId).toBe('file_background');
        expect(withMobileLogo.logoImageId).toBe('file_logo');

        const [withHeroBanner] = mergeStoreShelves([
            rawShelf({
                shelfClientBannerImageId: '',
                shelfMobileLogoImageId: '',
                shelfBackgroundImageId: ''
            })
        ]);
        expect(withHeroBanner.bannerImageId).toBe('');
        expect(withHeroBanner.logoImageId).toBe('file_hero');
    });

    it('merges the three stores in request order and drops id-less listings', () => {
        const shelves = mergeStoreShelves([
            rawShelf({ id: 'shl_store_0' }),
            rawShelf({
                id: 'shl_store_1',
                listings: [{ active: true, displayName: 'No id' }]
            }),
            'not-a-shelf',
            rawShelf({ id: 'shl_store_2' })
        ]);

        expect(shelves.map((shelf) => shelf.id)).toEqual([
            'shl_store_0',
            'shl_store_1',
            'shl_store_2'
        ]);
        expect(shelves[1].listings).toEqual([]);
    });

    it('filters shelves by listing name or subtitle and hides empty shelves', () => {
        const shelves = mergeStoreShelves([
            rawShelf({ id: 'shl_1' }),
            rawShelf({
                id: 'shl_2',
                listings: [
                    {
                        id: 'lst_other',
                        active: true,
                        displayName: 'Other',
                        subtitle: 'Cool ＋ Limited drop',
                        priceTokens: 10
                    }
                ]
            })
        ]);

        expect(filterStoreShelves(shelves, '')).toHaveLength(2);
        expect(
            filterStoreShelves(shelves, 'cool').map((shelf) => shelf.id)
        ).toEqual(['shl_1', 'shl_2']);
        expect(
            filterStoreShelves(shelves, 'limited').map((shelf) => shelf.id)
        ).toEqual(['shl_2']);
        expect(filterStoreShelves(shelves, 'missing')).toEqual([]);
    });

    it('drops listings without an id', () => {
        expect(normalizeStoreListing({ active: true })).toBeNull();
        expect(normalizeStoreListing('nope')).toBeNull();
    });
});

describe('owned detection', () => {
    const purchases: EconomyPurchaseRow[] = [
        {
            purchaseId: 'pur_1',
            buyerId: 'usr_self',
            purchaseActive: true,
            listingId: 'lst_owned',
            products: [{ id: 'prd_a' }]
        },
        {
            purchaseId: 'pur_2',
            buyerId: 'usr_self',
            purchaseActive: true,
            listingId: 'lst_bundle',
            products: [{ id: 'prd_b' }, { id: 'prd_c' }]
        },
        {
            purchaseId: 'pur_3',
            buyerId: 'usr_self',
            purchaseActive: false,
            listingId: 'lst_expired',
            products: [{ id: 'prd_expired' }]
        },
        {
            purchaseId: 'pur_4',
            buyerId: 'usr_other',
            purchaseActive: true,
            listingId: 'lst_other_buyer',
            products: [{ id: 'prd_other' }]
        }
    ];

    it('only counts active purchases of the viewing account', () => {
        const owned = collectOwnedIds(purchases, 'usr_self');

        expect([...owned.listingIds]).toEqual(['lst_owned', 'lst_bundle']);
        expect([...owned.productIds]).toEqual(['prd_a', 'prd_b', 'prd_c']);
    });

    it('owns by listing id or by every product id', () => {
        const owned = collectOwnedIds(purchases, 'usr_self');

        expect(isListingOwned(listing({ id: 'lst_owned' }), owned)).toBe(true);
        expect(
            isListingOwned(
                listing({ id: 'lst_new', productIds: ['prd_b'] }),
                owned
            )
        ).toBe(true);
        expect(
            isListingOwned(
                listing({ id: 'lst_new', productIds: ['prd_b', 'prd_c'] }),
                owned
            )
        ).toBe(true);
        expect(
            isListingOwned(
                listing({
                    id: 'lst_new',
                    productIds: ['prd_b', 'prd_missing']
                }),
                owned
            )
        ).toBe(false);
        expect(isListingOwned(listing({ id: 'lst_new' }), owned)).toBe(false);
    });

    it('dedupes purchases by purchaseId (last row wins)', () => {
        const rows = dedupePurchasesById([
            { purchaseId: 'pur_1', listingId: 'first' },
            { purchaseId: 'pur_2', listingId: 'second' },
            { purchaseId: 'pur_1', listingId: 'latest' },
            { listingId: 'no-id-a' },
            { listingId: 'no-id-b' }
        ]);

        expect(rows.map((row) => row.listingId)).toEqual([
            'latest',
            'second',
            'no-id-a',
            'no-id-b'
        ]);
    });
});

describe('purchase price and input', () => {
    it('uses the VRC+ discount price for supporters only', () => {
        const discounted = listing({
            priceTokens: 100,
            vrcPlusDiscountPrice: 80
        });

        expect(listingPurchasePrice(discounted, true)).toBe(80);
        expect(listingPurchasePrice(discounted, false)).toBe(100);
        expect(
            listingPurchasePrice(listing({ vrcPlusDiscountPrice: null }), true)
        ).toBe(100);
        expect(
            listingPurchasePrice(
                listing({ priceTokens: 100, vrcPlusDiscountPrice: 0 }),
                true
            )
        ).toBe(0);
    });

    it('builds the purchase payload with quantity 1 and the shown price', () => {
        expect(
            buildPurchaseInput(
                listing({
                    id: 'lst_1',
                    priceTokens: 100,
                    vrcPlusDiscountPrice: 80
                }),
                true
            )
        ).toEqual({ listingId: 'lst_1', totalPrice: 80, quantity: 1 });
        expect(
            buildPurchaseInput(
                listing({ id: 'lst_1', priceTokens: 100 }),
                false
            )
        ).toEqual({ listingId: 'lst_1', totalPrice: 100, quantity: 1 });
    });

    it('never prices, submits or allows buying while the VRC+ status is unknown', () => {
        const discounted = listing({
            priceTokens: 100,
            vrcPlusDiscountPrice: 80
        });

        // 未知 = 没有可信成交价：确认框文案与 totalPrice 同源，一起不放行。
        expect(listingPurchasePrice(discounted, null)).toBeNull();
        expect(buildPurchaseInput(discounted, null)).toBeNull();
        expect(
            canPurchaseListing({
                listing: discounted,
                purchasingListingId: '',
                balance: 500,
                vrcPlus: null
            })
        ).toBe(false);
    });

    it('requires a known balance that covers the price and no purchase in flight', () => {
        const target = listing({ priceTokens: 100 });

        expect(
            canPurchaseListing({
                listing: target,
                purchasingListingId: '',
                balance: 100,
                vrcPlus: false
            })
        ).toBe(true);
        expect(
            canPurchaseListing({
                listing: target,
                purchasingListingId: '',
                balance: 99,
                vrcPlus: false
            })
        ).toBe(false);
        expect(
            canPurchaseListing({
                listing: target,
                purchasingListingId: '',
                balance: null,
                vrcPlus: false
            })
        ).toBe(false);
        expect(
            canPurchaseListing({
                listing: target,
                purchasingListingId: 'lst_other',
                balance: 500,
                vrcPlus: false
            })
        ).toBe(false);
    });

    it('counts remaining days only for future expiry', () => {
        const now = Date.parse('2026-12-11T00:00:00.000Z');

        expect(
            listingDaysLeft(
                listing({ whenToExpire: '2026-12-13T00:00:00.000Z' }),
                now
            )
        ).toBe(2);
        expect(
            listingDaysLeft(
                listing({ whenToExpire: '2026-12-11T00:00:00.000Z' }),
                now
            )
        ).toBeNull();
        expect(
            listingDaysLeft(listing({ whenToExpire: 'nope' }), now)
        ).toBeNull();
        expect(listingDaysLeft(listing(), now)).toBeNull();
    });
});

describe('free store listings', () => {
    it('normalizes free listings with replaceBioSymbols on the name', () => {
        expect(
            normalizeFreeStoreListing({
                id: 'lst_free',
                displayName: 'Free ＋ Hat',
                subtitle: 'Limited',
                imageId: 'file_hat'
            })
        ).toEqual({
            id: 'lst_free',
            displayName: 'Free + Hat',
            subtitle: 'Limited',
            imageId: 'file_hat',
            imageUrl: ''
        });
        expect(normalizeFreeStoreListing({ displayName: 'No id' })).toBeNull();
    });

    it('appends when the dialog is open and replaces when it is closed', () => {
        const first = {
            id: 'lst_a',
            displayName: 'A',
            subtitle: '',
            imageId: '',
            imageUrl: ''
        };
        const second = {
            id: 'lst_b',
            displayName: 'B',
            subtitle: '',
            imageId: '',
            imageUrl: ''
        };

        expect(
            mergeFreeStoreListings({
                current: [first],
                incoming: [second],
                dialogOpen: true
            }).map((entry) => entry.id)
        ).toEqual(['lst_a', 'lst_b']);
        expect(
            mergeFreeStoreListings({
                current: [first],
                incoming: [second],
                dialogOpen: false
            }).map((entry) => entry.id)
        ).toEqual(['lst_b']);
    });

    it('never appends the same listing twice', () => {
        const first = {
            id: 'lst_a',
            displayName: 'A',
            subtitle: '',
            imageId: '',
            imageUrl: ''
        };

        expect(
            mergeFreeStoreListings({
                current: [first],
                incoming: [first, { ...first, id: 'lst_b' }],
                dialogOpen: true
            }).map((entry) => entry.id)
        ).toEqual(['lst_a', 'lst_b']);
        expect(
            mergeFreeStoreListings({
                current: [],
                incoming: [first, first],
                dialogOpen: false
            })
        ).toHaveLength(1);
    });
});

describe('profileHasVrcPlus', () => {
    it('reads the system_supporter tag and the legacy flag', () => {
        expect(profileHasVrcPlus({ tags: ['system_supporter'] })).toBe(true);
        expect(profileHasVrcPlus({ $isVRCPlus: true })).toBe(true);
        expect(profileHasVrcPlus({ tags: ['system_trust_basic'] })).toBe(false);
        expect(profileHasVrcPlus({})).toBe(false);
        expect(profileHasVrcPlus(null)).toBe(false);
    });

    it('reads hasVrcPlus from the self profile response (no tags there)', () => {
        // 实测 `GET profile/{id}?asSelf=true`：44~45 个字段，没有 tags，
        // 只有 hasVrcPlus 布尔 + trustTags。
        expect(
            profileHasVrcPlus({
                id: 'usr_supporter',
                hasVrcPlus: true,
                trustTags: ['system_trust_basic', 'system_trust_legend']
            })
        ).toBe(true);
        expect(
            profileHasVrcPlus({
                id: 'usr_plain',
                hasVrcPlus: false,
                trustTags: ['system_trust_basic', 'system_trust_known']
            })
        ).toBe(false);
        // trustTags 里的 system_supporter 不算（旧版口径只看 tags）。
        expect(profileHasVrcPlus({ trustTags: ['system_supporter'] })).toBe(
            false
        );
    });
});
