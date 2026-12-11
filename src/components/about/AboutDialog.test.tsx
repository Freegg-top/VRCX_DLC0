// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    openExternalLink: vi.fn<(url: string) => void>()
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: (selector: (state: unknown) => unknown) =>
        selector({ hostCapabilities: { platform: 'windows' } })
}));

vi.mock('./useAboutContributors', () => ({
    useAboutContributors: () => ({
        data: [],
        isPending: false,
        isError: false
    })
}));

import { AboutVrcxDialog } from './AboutDialog';

const REPOSITORY_URL = 'https://github.com/Freegg-top/VRCX_DLC0';

function renderDialog() {
    return render(
        <AboutVrcxDialog
            open
            onOpenChange={() => {}}
            onOpenLicenses={() => {}}
        />
    );
}

describe('AboutVrcxDialog', () => {
    beforeEach(() => {
        vi.stubGlobal('VERSION', '2.36.0');
        mocks.openExternalLink.mockClear();
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('states that VRCX_DLC0 is a modified edition of VRCX-0', () => {
        renderDialog();

        expect(screen.getByText('view.about.fork_notice')).toBeTruthy();

        fireEvent.click(screen.getByText('view.about.upstream_link'));
        expect(mocks.openExternalLink).toHaveBeenCalledWith(
            'https://github.com/Map1en/VRCX-0'
        );
    });

    it('links to our own repository instead of the upstream author pages', () => {
        renderDialog();

        fireEvent.click(screen.getByText('view.about.link_github'));
        fireEvent.click(screen.getByText('view.about.link_issues'));
        fireEvent.click(screen.getByText('view.about.link_releases'));

        expect(mocks.openExternalLink.mock.calls.map(([url]) => url)).toEqual([
            REPOSITORY_URL,
            `${REPOSITORY_URL}/issues`,
            `${REPOSITORY_URL}/releases`
        ]);

        expect(screen.queryByText('GitHub Sponsors')).toBeNull();
        expect(screen.queryByText('Ko-fi')).toBeNull();
        expect(screen.queryByText('爱发电')).toBeNull();
    });
});
