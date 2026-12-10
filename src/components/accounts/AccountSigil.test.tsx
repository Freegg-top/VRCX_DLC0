import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AccountSigil } from './AccountSigil';

const identity = {
    slot: 3 as const,
    abbreviation: 'AB',
    abbreviationKind: 'latin' as const
};

describe('AccountSigil', () => {
    it('renders an accessible image with the slot background and ink colour', () => {
        const html = renderToStaticMarkup(
            <AccountSigil identity={identity} size={16} label="Alice" />
        );

        expect(html).toContain('role="img"');
        expect(html).toContain('aria-label="Alice"');
        expect(html).toContain('data-account-slot="3"');
        expect(html).toContain('var(--account-slot-3)');
        expect(html).toContain('var(--account-sigil-ink)');
        expect(html).toContain('rounded-[4px]');
        expect(html).toContain('>AB<');
    });

    it('falls back to the abbreviation when no label is given', () => {
        const html = renderToStaticMarkup(<AccountSigil identity={identity} />);
        expect(html).toContain('aria-label="AB"');
    });

    it('supports the three size tiers', () => {
        expect(
            renderToStaticMarkup(<AccountSigil identity={identity} size={14} />)
        ).toContain('data-account-sigil-size="14"');
        expect(
            renderToStaticMarkup(<AccountSigil identity={identity} size={16} />)
        ).toContain('data-account-sigil-size="16"');
        expect(
            renderToStaticMarkup(<AccountSigil identity={identity} size={18} />)
        ).toContain('data-account-sigil-size="18"');
    });

    it('uses 11px for a single CJK character and 9.5px for two latin letters', () => {
        const cjk = renderToStaticMarkup(
            <AccountSigil
                identity={{
                    slot: 1,
                    abbreviation: '张',
                    abbreviationKind: 'cjk'
                }}
            />
        );
        const latin = renderToStaticMarkup(
            <AccountSigil identity={identity} />
        );

        expect(cjk).toContain('font-size:11px');
        expect(cjk).toContain('>张<');
        expect(latin).toContain('font-size:9.5px');
    });
});
