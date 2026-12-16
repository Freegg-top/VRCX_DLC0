import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Button } from '@/ui/shadcn/button';

const mocks = vi.hoisted(() => ({
    metadata: {
        currentEndpoint: 'https://api.example.test/api/1',
        region: 'jp',
        instanceName: '12345',
        isClosed: false,
        groupName: '',
        groupNamePending: false,
        worldName: 'Test World',
        worldNameHint: '',
        worldNamePending: false
    },
    preferencesState: {
        preferencesHydrated: true,
        isAgeGatedInstancesVisible: false,
        showInstanceIdInLocation: false
    }
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

vi.mock('@/components/location/LocationContextMenu', async () => {
    const React = await import('react');

    return {
        LocationContextMenu: ({ children }: React.PropsWithChildren) =>
            React.createElement(React.Fragment, null, children)
    };
});

vi.mock('@/components/location/useLocationMetadata', async () => {
    const actual = await vi.importActual(
        '@/components/location/useLocationMetadata'
    );

    return {
        ...actual,
        useLocationMetadata: () => mocks.metadata
    };
});

vi.mock('@/components/location/useLocationPreviousInstancesDialog', () => ({
    useLocationPreviousInstancesDialog: () => ({
        previousInstancesLoading: false,
        showExactPreviousInstanceInfo: vi.fn(),
        showPreviousInstances: vi.fn()
    })
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: <T,>(
        selector: (state: typeof mocks.preferencesState) => T
    ) => selector(mocks.preferencesState)
}));

vi.mock('react-i18next', () => {
    const translations: Record<string, string> = {
        'dialog.new_instance.access_type_public': 'Public',
        'dialog.user.info.instance_age_restricted': 'Age Restricted',
        'dialog.user.info.instance_closed': 'Instance closed',
        'location.offline': 'Offline',
        'location.private': 'Private',
        'location.traveling': 'Traveling'
    };

    return {
        useTranslation: () => ({
            t: (key: string) => translations[key] || key
        })
    };
});

vi.mock('@/ui/shadcn/button', async () => {
    const React = await import('react');

    return {
        Button: ({
            children,
            variant: _variant,
            ...props
        }: React.ComponentProps<'button'> &
            Pick<React.ComponentProps<typeof Button>, 'variant'>) =>
            React.createElement('button', props, children)
    };
});

vi.mock('@/ui/shadcn/spinner', async () => {
    const React = await import('react');

    return {
        Spinner: (props: React.ComponentProps<'span'>) =>
            React.createElement('span', props, 'loading')
    };
});

vi.mock('@/ui/shadcn/tooltip', async () => {
    const ReactRuntime = await import('react');
    type MockRender =
        | React.ReactNode
        | ((props: object, state: object) => React.ReactNode);
    const renderMockSlot = (
        render: MockRender | undefined,
        children: React.ReactNode
    ) => {
        if (typeof render === 'function') {
            return render({}, {});
        }
        return ReactRuntime.isValidElement(render) ? render : children;
    };

    return {
        Tooltip: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement(ReactRuntime.Fragment, null, children),
        TooltipTrigger: ({
            children,
            render
        }: {
            children?: React.ReactNode;
            render?: MockRender;
        }) =>
            ReactRuntime.createElement(
                ReactRuntime.Fragment,
                null,
                renderMockSlot(render, children)
            ),
        TooltipContent: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement(
                'span',
                { 'data-tooltip-content': true },
                children
            )
    };
});

import { Location } from '@/components/Location';
import { LocationDisplay } from '@/components/location/LocationDisplay';

import { FeedLocationLink } from './FeedLocationLink';

const WORLD_NAME_SPAN_CLASS_NAME =
    'text-foreground/85 font-normal group-hover/location:text-content-primary';

describe('FeedLocationLink hover group', () => {
    beforeEach(() => {
        mocks.metadata.worldName = 'Test World';
        mocks.metadata.worldNameHint = '';
        mocks.metadata.worldNamePending = false;
        mocks.metadata.groupName = '';
        mocks.metadata.groupNamePending = false;
        mocks.preferencesState.showInstanceIdInLocation = false;
    });

    it('marks the location trigger as the named hover group', () => {
        const html = renderToStaticMarkup(
            <LocationDisplay
                disableTooltip
                isLocationLink
                text="Test World · Public"
                worldName="Test World"
                worldNameClassName={WORLD_NAME_SPAN_CLASS_NAME}
            />
        );

        // 触发器带命名组，世界名才能用 `group-hover/location:` 跟着整行一起提亮。
        expect(html).toMatch(/<button[^>]*class="[^"]*\bgroup\/location\b/);
        expect(html).toContain(`class="${WORLD_NAME_SPAN_CLASS_NAME}"`);
    });

    it('brightens the world name and the access type to the player link colour', () => {
        const html = renderToStaticMarkup(
            <FeedLocationLink
                disableTooltip
                location="wrld_test:12345~region(jp)"
                worldName="Test World"
            />
        );

        expect(html).toContain('Test World');
        expect(html).toContain(`class="${WORLD_NAME_SPAN_CLASS_NAME}"`);
        expect(html).toMatch(/<button[^>]*class="[^"]*\bgroup\/location\b/);
        // 房间性质继承触发器的悬停色：与「玩家」列名字链接同一枚色令。
        expect(html).toContain('[&amp;_button:hover]:text-content-primary');
        // 非悬停观感不变：整行仍是 muted，世界名仍是 85% 前景。
        expect(html).toContain('text-muted-foreground');
        expect(html).toContain('text-foreground/85');
    });

    it('leaves other callers of the shared location untouched', () => {
        const html = renderToStaticMarkup(
            <Location
                disableTooltip
                location="wrld_test:12345~region(jp)"
                worldNameClassName="text-xs"
            />
        );

        expect(html).toContain('class="text-xs"');
        expect(html).not.toContain('group-hover/location');
    });
});
