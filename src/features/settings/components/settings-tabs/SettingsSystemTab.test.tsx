import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

type ChildrenProps = {
    children?: ReactNode;
};

vi.mock('@/ui/shadcn/badge', () => ({
    Badge: ({ children }: ChildrenProps) => <span>{children}</span>
}));

vi.mock('@/ui/shadcn/button', () => ({
    Button: ({
        children,
        disabled
    }: ChildrenProps & { disabled?: boolean }) => (
        <button disabled={disabled}>{children}</button>
    )
}));

vi.mock('@/ui/shadcn/switch', () => ({
    Switch: ({ disabled }: { disabled?: boolean }) => (
        <input type="checkbox" aria-label="Setting" disabled={disabled} />
    )
}));

vi.mock('@/ui/shadcn/select', () => ({
    Select: ({ children, value }: ChildrenProps & { value?: string }) => (
        <div data-select-value={value}>{children}</div>
    ),
    SelectContent: ({ children }: ChildrenProps) => <div>{children}</div>,
    SelectGroup: ({ children }: ChildrenProps) => <div>{children}</div>,
    SelectItem: ({ children, value }: ChildrenProps & { value: string }) => (
        <span data-value={value}>{children}</span>
    ),
    SelectTrigger: ({ children }: ChildrenProps) => <button>{children}</button>,
    SelectValue: () => <span>selected</span>
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn(async () => 's3'),
        setString: vi.fn(async () => null)
    }
}));

vi.mock('../SettingsField', () => ({
    Field: ({
        children,
        description,
        label,
        disabled
    }: ChildrenProps & {
        description?: ReactNode;
        label?: ReactNode;
        disabled?: boolean;
    }) => (
        <section
            data-setting={typeof label === 'string' ? label : undefined}
            data-disabled={disabled || undefined}
        >
            <span>{label}</span>
            <span>{description}</span>
            {children}
        </section>
    )
}));

vi.mock('../SettingsViewParts', () => ({
    SettingsTabContent: ({ children }: ChildrenProps) => <div>{children}</div>
}));

import { SettingsSystemTabContent as SettingsSystemTab } from './SettingsSystemTab';

function noop() {}

const handlers = {
    onCheckForUpdates: noop,
    onAutoLoginDelayEnabledChange: noop,
    onBackgroundModeDelayEnabledChange: noop,
    onBackgroundModeEnabledChange: noop,
    onCloseToTrayChange: noop,
    onFocusVrchatOnJoinChange: noop,
    onPostUpdateChangelogToastChange: noop,
    onPromptAutoLoginDelaySeconds: noop,
    onPromptBackgroundModeDelayMinutes: noop,
    onProxyEnabledChange: noop,
    onProxySettings: noop,
    onRelaunchVRChatAfterCrashChange: noop,
    onStartAsMinimizedChange: noop,
    onStartAtWindowsStartupChange: noop,
    onSystemWindowFrameChange: noop,
    onVrcQuitFixChange: noop
};

describe('SettingsSystemTab updater policy', () => {
    it.each([false, true])(
        'allows configuring background mode and delay without close-to-tray or a shortcut (background mode: %s)',
        (backgroundModeEnabled) => {
            const html = renderToStaticMarkup(
                <SettingsSystemTab
                    hostPlatform="windows"
                    isCloseToTray={false}
                    backgroundModeEnabled={backgroundModeEnabled}
                    backgroundModeDelayEnabled
                    backgroundModeDelayMinutes={60}
                    {...handlers}
                />
            );
            const sections =
                html.match(/<section\b[^>]*>[\s\S]*?<\/section>/g) ?? [];
            for (const setting of [
                'background_mode',
                'background_mode_delay',
                'background_mode_delay_button'
            ]) {
                const section = sections.find((candidate) =>
                    candidate.startsWith(
                        `<section data-setting="view.settings.general.application.${setting}"`
                    )
                );
                expect(section).toBeDefined();
                expect(section).not.toContain('disabled');
            }
        }
    );

    it('shows global tray shortcut settings only on Windows', () => {
        for (const hostPlatform of ['windows', 'macos', 'linux'] as const) {
            const html = renderToStaticMarkup(
                <SettingsSystemTab hostPlatform={hostPlatform} {...handlers} />
            );
            expect(html.includes('shortcuts.tray.title')).toBe(
                hostPlatform === 'windows'
            );
        }
    });

    it('shows the VRChat focus toggle only on Windows', () => {
        for (const hostPlatform of ['windows', 'macos', 'linux'] as const) {
            const html = renderToStaticMarkup(
                <SettingsSystemTab hostPlatform={hostPlatform} {...handlers} />
            );
            expect(html.includes('behavior.focus_on_join_header')).toBe(
                hostPlatform === 'windows'
            );
        }
    });

    it('shows a disabled status badge instead of an update control', () => {
        const html = renderToStaticMarkup(
            <SettingsSystemTab
                updateCheckDisabled
                hostPlatform="windows"
                {...handlers}
            />
        );

        expect(html).toContain(
            'view.settings.general.application.check_for_updates_and_update'
        );
        expect(html).toContain(
            'view.settings.general.application.update_check_disabled'
        );
        expect(html).toContain(
            'view.settings.general.application.update_check_disabled_build_description'
        );
        expect(html).not.toContain('dialog.vrcx_updater.source.label');
    });

    it('offers the update check entry and the download source selector', () => {
        const html = renderToStaticMarkup(
            <SettingsSystemTab hostPlatform="windows" {...handlers} />
        );

        expect(html).toContain(
            'view.settings.general.application.check_for_updates'
        );
        expect(html).toContain('dialog.vrcx_updater.source.label');
        expect(html).toContain('dialog.vrcx_updater.source.s3');
        expect(html).toContain('dialog.vrcx_updater.source.github');
        expect(html).toContain('data-select-value="s3"');
    });
});

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));
