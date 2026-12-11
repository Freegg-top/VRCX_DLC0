// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { usePreferencesStore } from '@/state/preferencesStore';

import { AggregateAvatar } from './AggregateAvatar';

afterEach(() => {
    cleanup();
    usePreferencesStore.setState({ reducedMotionAndBlur: false });
});

describe('AggregateAvatar', () => {
    it('draws one translucent disc per merged account inside a 40px box', () => {
        const { container } = render(
            <AggregateAvatar slots={[1, 2, 3]} size={40} />
        );
        const html = container.innerHTML;

        expect(html).toContain('data-aggregate-avatar-count="3"');
        expect(html).toMatch(/width:\s*40px/);
        expect(html).toMatch(/height:\s*40px/);
        // 三个圆各取一个账号色（SVG 样式里用 var()）。
        expect(html).toMatch(/fill:\s*var\(--account-slot-1\)/);
        expect(html).toMatch(/fill:\s*var\(--account-slot-2\)/);
        expect(html).toMatch(/fill:\s*var\(--account-slot-3\)/);
        // 半透明叠色（交集自然叠深）。
        expect(html).toMatch(/fill-opacity:\s*0\.3/);
    });

    it('melts the account hues into a conic ring as the avatar frame', () => {
        const { container } = render(<AggregateAvatar slots={[4, 5]} />);
        const html = container.innerHTML;

        expect(html).toContain('aggregate-avatar-ring');
        expect(html).toContain('conic-gradient');
        expect(html).toContain('var(--account-slot-4) 0.00deg');
        expect(html).toContain('var(--account-slot-5) 180.00deg');
    });

    it('drops the ring when the frame is switched off', () => {
        const { container } = render(
            <AggregateAvatar slots={[1, 2]} frame={false} />
        );
        const html = container.innerHTML;

        expect(html).not.toContain('aggregate-avatar-ring');
        expect(html).not.toContain('conic-gradient');
        // 花结本身仍在。
        expect(html).toContain('data-aggregate-avatar-count="2"');
    });

    it('falls back to a single centred disc without accounts', () => {
        const { container } = render(<AggregateAvatar slots={[]} />);
        const html = container.innerHTML;

        expect(html).toContain('data-aggregate-avatar-count="1"');
        expect(html).toContain('r="12.5"');
    });

    it('caps the rosette at six hues', () => {
        const { container } = render(
            <AggregateAvatar slots={[1, 2, 3, 4, 5, 6, 1, 2]} />
        );

        expect(container.innerHTML).toContain(
            'data-aggregate-avatar-count="6"'
        );
    });

    it('animates the rosette, the discs and the ring when motion is allowed', () => {
        const { container } = render(<AggregateAvatar slots={[1, 2, 3]} />);
        const html = container.innerHTML;

        // 整朵公转 + 单圆错峰呼吸 + 外环旋转。
        expect(html).toContain('aggregate-avatar-orbit');
        expect(html).toContain('aggregate-avatar-disc');
        expect(html).toContain('aggregate-avatar-ring-spin');
        // 负延迟错峰：挂载即处于各自相位。
        expect(html).toMatch(/animation-delay:\s*-0\.9s/);
        expect(html).toMatch(/animation-delay:\s*-1\.8s/);
    });

    it('mounts no animation class under the reduced-motion preference', () => {
        usePreferencesStore.setState({ reducedMotionAndBlur: true });

        const { container } = render(<AggregateAvatar slots={[1, 2, 3]} />);
        const html = container.innerHTML;

        expect(html).not.toContain('aggregate-avatar-orbit');
        expect(html).not.toContain('aggregate-avatar-disc');
        expect(html).not.toContain('aggregate-avatar-ring-spin');
        // 静态花结与外环本身照常渲染。
        expect(html).toContain('data-aggregate-avatar-count="3"');
        expect(html).toContain('aggregate-avatar-ring');
    });
});
