import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AggregateAvatar } from './AggregateAvatar';

describe('AggregateAvatar', () => {
    it('draws one translucent disc per merged account inside a 40px box', () => {
        const html = renderToStaticMarkup(
            <AggregateAvatar slots={[1, 2, 3]} size={40} />
        );

        expect(html).toContain('data-aggregate-avatar-count="3"');
        expect(html).toContain('width:40px');
        expect(html).toContain('height:40px');
        // 三个圆各取一个账号色（SVG 样式里用 var()）。
        expect(html).toContain('fill:var(--account-slot-1)');
        expect(html).toContain('fill:var(--account-slot-2)');
        expect(html).toContain('fill:var(--account-slot-3)');
        // 半透明叠色（交集自然叠深）。
        expect(html).toContain('fill-opacity:0.3');
    });

    it('melts the account hues into a conic ring as the avatar frame', () => {
        const html = renderToStaticMarkup(<AggregateAvatar slots={[4, 5]} />);

        expect(html).toContain('aggregate-avatar-ring');
        expect(html).toContain('conic-gradient');
        expect(html).toContain('var(--account-slot-4) 0.00deg');
        expect(html).toContain('var(--account-slot-5) 180.00deg');
    });

    it('drops the ring when the frame is switched off', () => {
        const html = renderToStaticMarkup(
            <AggregateAvatar slots={[1, 2]} frame={false} />
        );

        expect(html).not.toContain('aggregate-avatar-ring');
        expect(html).not.toContain('conic-gradient');
        // 花结本身仍在。
        expect(html).toContain('data-aggregate-avatar-count="2"');
    });

    it('falls back to a single centred disc without accounts', () => {
        const html = renderToStaticMarkup(<AggregateAvatar slots={[]} />);

        expect(html).toContain('data-aggregate-avatar-count="1"');
        expect(html).toContain('r="12.5"');
    });

    it('caps the rosette at six hues', () => {
        const html = renderToStaticMarkup(
            <AggregateAvatar slots={[1, 2, 3, 4, 5, 6, 1, 2]} />
        );

        expect(html).toContain('data-aggregate-avatar-count="6"');
    });
});
