// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openExternalLink = vi.fn();

vi.mock('../../platform', () => ({
    openExternalLink: (url: string) => openExternalLink(url)
}));

import { AboutSettingsSection } from './AboutSettingsSection';

beforeEach(() => {
    // 构建期注入的两个全局量（vite define），测试里给个固定值。
    vi.stubGlobal('VERSION', '2.37.3');
    vi.stubGlobal('VRCX_0_BUILD_LABEL', '');
});

afterEach(() => {
    cleanup();
    openExternalLink.mockReset();
    vi.unstubAllGlobals();
});

describe('AboutSettingsSection', () => {
    it('states the fork notice and lists every link', () => {
        render(<AboutSettingsSection />);

        expect(screen.getByText('about.fork_notice')).toBeTruthy();
        expect(screen.getByText('settings.version')).toBeTruthy();
        expect(screen.getByText('2.37.3')).toBeTruthy();
        for (const key of [
            'repository',
            'issues',
            'releases',
            'license',
            'upstream_link'
        ]) {
            expect(screen.getByText(`about.${key}`)).toBeTruthy();
        }
    });

    it('opens our own repository and keeps the upstream credit link', async () => {
        const user = userEvent.setup();
        render(<AboutSettingsSection />);

        await user.click(screen.getByText('about.repository'));
        expect(openExternalLink).toHaveBeenLastCalledWith(
            'https://github.com/Freegg-top/VRCX_DLC0'
        );

        await user.click(screen.getByText('about.license'));
        expect(openExternalLink).toHaveBeenLastCalledWith(
            'https://github.com/Freegg-top/VRCX_DLC0/blob/master/LICENSE'
        );

        await user.click(screen.getByText('about.upstream_link'));
        expect(openExternalLink).toHaveBeenLastCalledWith(
            'https://github.com/Map1en/VRCX-0'
        );
    });

    it('hides the build row when there is no build label', () => {
        render(<AboutSettingsSection />);
        expect(screen.queryByText('settings.build')).toBeNull();

        vi.stubGlobal('VRCX_0_BUILD_LABEL', 'nightly');
        cleanup();
        render(<AboutSettingsSection />);
        expect(screen.getByText('settings.build')).toBeTruthy();
        expect(screen.getByText('nightly')).toBeTruthy();
    });
});
