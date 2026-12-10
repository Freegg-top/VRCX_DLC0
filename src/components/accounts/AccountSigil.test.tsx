import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
    AccountMark,
    AccountSigil,
    accountSlotShapeClassName
} from './AccountSigil';

const identity = {
    slot: 3 as const,
    abbreviation: 'AB',
    abbreviationKind: 'latin' as const
};

describe('AccountMark', () => {
    it('renders an accessible image with a tinted fill, hairline border and same-hue ink', () => {
        const html = renderToStaticMarkup(
            <AccountMark identity={identity} size={16} label="Alice" />
        );

        expect(html).toContain('role="img"');
        expect(html).toContain('aria-label="Alice"');
        expect(html).toContain('data-account-slot="3"');
        expect(html).toContain('data-account-mark-variant="tint"');
        // 淡彩底 + 同色细描边 + 同色墨字：不再是实心色块。
        expect(html).toContain(
            'background-color:color-mix(in oklab, var(--account-slot-3) 18%, transparent)'
        );
        expect(html).toContain(
            'border-color:color-mix(in oklab, var(--account-slot-3) 62%, transparent)'
        );
        expect(html).toContain(
            'color:color-mix(in oklab, var(--account-slot-3) 86%, var(--foreground))'
        );
        expect(html).toContain('>AB<');
    });

    it('falls back to the abbreviation when no label is given', () => {
        const html = renderToStaticMarkup(<AccountMark identity={identity} />);
        expect(html).toContain('aria-label="AB"');
    });

    it('gives every slot its own silhouette (shape is the colour-blind channel)', () => {
        const shapes = [1, 2, 3, 4, 5, 6].map(accountSlotShapeClassName);
        expect(new Set(shapes).size).toBe(6);
        // 越界槽位夹到 1..6（与 accountSlotCssVar 同一条夹取，色与形永远同槽）。
        expect(accountSlotShapeClassName(0)).toBe(accountSlotShapeClassName(1));
        expect(accountSlotShapeClassName(9)).toBe(accountSlotShapeClassName(6));

        const html = renderToStaticMarkup(
            <AccountMark identity={{ ...identity, slot: 3 }} />
        );
        expect(html).toContain('rounded-tl-none');
    });

    it('supports the four size tiers', () => {
        for (const size of [12, 14, 16, 18] as const) {
            expect(
                renderToStaticMarkup(
                    <AccountMark identity={identity} size={size} />
                )
            ).toContain(`data-account-sigil-size="${size}"`);
        }
    });

    it('scales the monogram with the size and keeps CJK larger than latin', () => {
        const cjk = renderToStaticMarkup(
            <AccountMark
                identity={{
                    slot: 1,
                    abbreviation: '张',
                    abbreviationKind: 'cjk'
                }}
                size={14}
            />
        );
        const latin = renderToStaticMarkup(
            <AccountMark identity={identity} size={14} />
        );
        const pip = renderToStaticMarkup(
            <AccountMark identity={identity} size={12} variant="solid" />
        );

        expect(cjk).toContain('font-size:10.5px');
        expect(cjk).toContain('>张<');
        expect(latin).toContain('font-size:9px');
        expect(pip).toContain('font-size:7.5px');
    });

    it('fills the slot colour solid with inverted ink for the avatar pip', () => {
        const html = renderToStaticMarkup(
            <AccountMark identity={identity} size={12} variant="solid" />
        );

        expect(html).toContain('data-account-mark-variant="solid"');
        expect(html).toContain('background-color:var(--account-slot-3)');
        expect(html).toContain('color:var(--account-sigil-ink)');
        expect(html).toContain('border-color:transparent');
    });

    it('keeps AccountSigil as an alias so existing call sites are unchanged', () => {
        expect(AccountSigil).toBe(AccountMark);
        expect(
            renderToStaticMarkup(<AccountSigil identity={identity} size={14} />)
        ).toContain('data-account-sigil-size="14"');
    });
});
