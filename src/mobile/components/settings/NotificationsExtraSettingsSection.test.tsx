// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    ActivityFilterProfile,
    ActivityTypeDefinition,
    WebhookDeliverySnapshot
} from '../../bindings';
import { NotificationsExtraSettingsSection } from './NotificationsExtraSettingsSection';

const configList = vi.fn();
const configSet = vi.fn();
const webhookSendTest = vi.fn();
const webhookDeliverySnapshot = vi.fn();
const notificationTestSend = vi.fn();
const definitionsGet = vi.fn();
const filtersGet = vi.fn();
const filtersSet = vi.fn();
let hostAvailable = true;

vi.mock('../../bindings', () => ({
    commands: {
        appConfigListValues: (...args: unknown[]) => configList(...args),
        appConfigSetValues: (...args: unknown[]) => configSet(...args),
        appWebhookSendTest: (...args: unknown[]) => webhookSendTest(...args),
        appWebhookDeliverySnapshotGet: (...args: unknown[]) =>
            webhookDeliverySnapshot(...args),
        appNotificationTestSend: (...args: unknown[]) =>
            notificationTestSend(...args),
        appOverlayActivityDefinitionsGet: (...args: unknown[]) =>
            definitionsGet(...args),
        appNotificationActivityFiltersGet: (...args: unknown[]) =>
            filtersGet(...args),
        appNotificationActivityFiltersSet: (...args: unknown[]) =>
            filtersSet(...args)
    }
}));

vi.mock('../../runtime/mobileHost', () => ({
    isMobileHostAvailable: () => hostAvailable,
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '').trim()
}));

// 商城波次交付的行：这里只验证「挂进了通知区块」，不重复测它自己的控制器。
vi.mock('../store/FreeStoreNoticeSettingsRow', () => ({
    FreeStoreNoticeSettingsRow: () => <div>free-store-notice-row</div>
}));

const INVITE: ActivityTypeDefinition = {
    key: 'invite',
    category: 'actionRequired',
    allowedScopes: [
        'off',
        'on',
        'friends',
        'selectedFavorites',
        'allFavorites'
    ],
    wristDefaultScope: 'friends',
    alertDefaultScope: 'friends',
    desktopDefaultScope: 'friends',
    ttsDefaultScope: 'friends',
    widgetDefaultScope: 'friends',
    aliases: []
};

function dbKey(name: string): string {
    return `config:vrcx_${name.toLowerCase()}`;
}

function configRows(entries: Record<string, string>) {
    return Object.entries(entries).map(([key, value]) => ({
        key: dbKey(key),
        value
    }));
}

function profiles(webhook: ActivityFilterProfile) {
    const empty: ActivityFilterProfile = { version: 1, types: {} };
    return {
        wrist: empty,
        vr: empty,
        hmd: empty,
        desktop: empty,
        webhook,
        tts: empty,
        widget: empty
    };
}

const EMPTY_DELIVERY: WebhookDeliverySnapshot = {
    notification: { lastSuccess: null, lastFailure: null, droppedCount: 0 },
    auth: { lastSuccess: null, lastFailure: null, droppedCount: 0 }
};

beforeEach(() => {
    hostAvailable = true;
    configList.mockReset().mockResolvedValue(configRows({}));
    configSet.mockReset().mockResolvedValue(null);
    webhookSendTest.mockReset().mockResolvedValue({ status: 204, attempts: 1 });
    webhookDeliverySnapshot.mockReset().mockResolvedValue(EMPTY_DELIVERY);
    notificationTestSend.mockReset().mockResolvedValue(undefined);
    definitionsGet.mockReset().mockResolvedValue([INVITE]);
    filtersGet
        .mockReset()
        .mockResolvedValue(profiles({ version: 1, types: {} }));
    filtersSet.mockReset();
});

afterEach(() => {
    cleanup();
});

describe('NotificationsExtraSettingsSection', () => {
    it('mounts the free store notice row and reflects the stored config', async () => {
        configList.mockResolvedValue(
            configRows({
                desktopToast: 'Always',
                desktopNotificationSound: 'true',
                queueReadySoundFollowsNotificationSound: 'false',
                busyStatusDoNotDisturb: 'false',
                hideVideoErrorNotifications: 'true',
                webhookEnabled: 'true',
                webhookUrl: 'https://example.test/hook',
                webhookFormat: 'discord'
            })
        );
        render(<NotificationsExtraSettingsSection />);

        expect(screen.getByText('free-store-notice-row')).toBeTruthy();
        await waitFor(() =>
            expect(
                screen
                    .getByRole('switch', {
                        name: 'settings.notifications_extra_sound_title'
                    })
                    .getAttribute('aria-checked')
            ).toBe('true')
        );
        expect(
            screen
                .getByRole('switch', {
                    name: 'settings.notifications_extra_queue_sound_title'
                })
                .getAttribute('aria-checked')
        ).toBe('false');
        expect(
            screen
                .getByRole('switch', {
                    name: 'settings.notifications_extra_busy_dnd_title'
                })
                .getAttribute('aria-checked')
        ).toBe('false');
        expect(
            screen
                .getByRole('switch', {
                    name: 'settings.notifications_extra_hide_video_errors_title'
                })
                .getAttribute('aria-checked')
        ).toBe('true');
        // 「何时显示」按手机上等价的条件展示。
        expect(
            screen
                .getByRole('button', {
                    name: 'settings.notifications_extra_condition_always'
                })
                .getAttribute('aria-pressed')
        ).toBe('true');
        // 载荷格式跟着已落盘的 discord 走。
        expect(
            screen
                .getByRole('button', {
                    name: 'settings.notifications_extra_webhook_format_discord'
                })
                .getAttribute('aria-pressed')
        ).toBe('true');
    });

    it('explains a stored condition that behaves differently on the phone', async () => {
        configList.mockResolvedValue(configRows({ desktopToast: 'Inside VR' }));
        render(<NotificationsExtraSettingsSection />);

        await waitFor(() =>
            expect(
                screen.getByText('settings.notifications_extra_when_never_note')
            ).toBeTruthy()
        );
        // 手机上「VR 内」永远不成立 → 等同于「永不」。
        expect(
            screen
                .getByRole('button', {
                    name: 'settings.notifications_extra_condition_never'
                })
                .getAttribute('aria-pressed')
        ).toBe('true');
    });

    it('writes the config key and updates the row immediately', async () => {
        configList.mockResolvedValue(
            configRows({ desktopNotificationSound: 'false' })
        );
        render(<NotificationsExtraSettingsSection />);

        const sound = await screen.findByRole('switch', {
            name: 'settings.notifications_extra_sound_title'
        });
        await userEvent.click(sound);

        await waitFor(() =>
            expect(configSet).toHaveBeenCalledWith([
                { key: dbKey('desktopNotificationSound'), value: 'true' }
            ])
        );
        expect(sound.getAttribute('aria-checked')).toBe('true');
    });

    it('rolls the row back and shows an expandable failure when the write fails', async () => {
        configList.mockResolvedValue(
            configRows({ busyStatusDoNotDisturb: 'true' })
        );
        configSet.mockRejectedValue(new Error('Tauri command failed: boom'));
        render(<NotificationsExtraSettingsSection />);

        const row = await screen.findByRole('switch', {
            name: 'settings.notifications_extra_busy_dnd_title'
        });
        await userEvent.click(row);

        await waitFor(() =>
            expect(screen.getByText('settings.config_save_failed')).toBeTruthy()
        );
        expect(row.getAttribute('aria-checked')).toBe('true');
        await userEvent.click(
            screen.getByRole('button', {
                name: /settings.config_save_failed/
            })
        );
        expect(screen.getByText('Tauri command failed: boom')).toBeTruthy();
    });

    it('sends a test notification through the backend command', async () => {
        render(<NotificationsExtraSettingsSection />);

        await userEvent.click(
            await screen.findByRole('button', {
                name: 'settings.notifications_extra_test_send'
            })
        );

        await waitFor(() =>
            expect(notificationTestSend).toHaveBeenCalledWith(
                'settings.notifications_extra_test_message'
            )
        );
        expect(
            screen.getByText('settings.notifications_extra_test_sent')
        ).toBeTruthy();
    });

    it('reports a webhook test failure with details', async () => {
        configList.mockResolvedValue(
            configRows({
                webhookEnabled: 'true',
                webhookUrl: 'https://example.test/hook'
            })
        );
        webhookSendTest.mockRejectedValue(new Error('connection refused'));
        render(<NotificationsExtraSettingsSection />);

        await userEvent.click(
            await screen.findByRole('button', {
                name: 'settings.notifications_extra_webhook_send_test'
            })
        );

        await waitFor(() =>
            expect(webhookSendTest).toHaveBeenCalledWith(
                'https://example.test/hook',
                'generic',
                ''
            )
        );
        expect(
            screen.getByText('settings.notifications_extra_webhook_test_failed')
        ).toBeTruthy();
        await userEvent.click(
            screen.getByRole('button', {
                name: /settings.notifications_extra_webhook_test_failed/
            })
        );
        expect(screen.getByText('connection refused')).toBeTruthy();
    });

    it('commits the webhook url on blur and reverts it when the write fails', async () => {
        configList.mockResolvedValue(
            configRows({ webhookEnabled: 'true', webhookUrl: '' })
        );
        render(<NotificationsExtraSettingsSection />);

        const input = (await screen.findByLabelText(
            'settings.notifications_extra_webhook_url_title'
        )) as HTMLInputElement;
        await userEvent.type(input, 'https://hook.test/x');
        fireEvent.blur(input);

        await waitFor(() =>
            expect(configSet).toHaveBeenCalledWith([
                { key: dbKey('webhookUrl'), value: 'https://hook.test/x' }
            ])
        );
        await waitFor(() => expect(input.value).toBe('https://hook.test/x'));

        // 第二次写入失败：输入框回到已落盘的值，失败提示可展开看原文。
        configSet.mockRejectedValue(new Error('write failed'));
        await userEvent.clear(input);
        await userEvent.type(input, 'https://hook.test/y');
        fireEvent.blur(input);

        await waitFor(() =>
            expect(screen.getByText('settings.config_save_failed')).toBeTruthy()
        );
        await waitFor(() => expect(input.value).toBe('https://hook.test/x'));
    });

    it('loads the webhook filters lazily and writes them back to the webhook surface', async () => {
        configList.mockResolvedValue(configRows({ webhookEnabled: 'true' }));
        const webhook: ActivityFilterProfile = {
            version: 1,
            types: {
                invite: { scope: 'friends', favoriteGroupKeys: 'all' }
            }
        };
        filtersGet.mockResolvedValue(profiles(webhook));
        filtersSet.mockImplementation(
            async ({ filters }: { filters: ActivityFilterProfile }) => filters
        );
        render(<NotificationsExtraSettingsSection />);

        const toggle = await screen.findByRole('button', {
            name: /settings.notifications_extra_webhook_filters_title/
        });
        expect(filtersGet).not.toHaveBeenCalled();
        await userEvent.click(toggle);

        await waitFor(() =>
            expect(
                screen.getByText('settings.notifications_activity_types.invite')
            ).toBeTruthy()
        );
        await userEvent.click(
            screen.getByRole('button', {
                name: 'settings.notifications_activity_scopes.off'
            })
        );

        await waitFor(() => expect(filtersSet).toHaveBeenCalledTimes(1));
        expect(filtersSet).toHaveBeenCalledWith({
            surface: 'webhook',
            filters: {
                version: 1,
                types: {
                    invite: { scope: 'off', favoriteGroupKeys: 'all' }
                }
            }
        });
    });

    it('shows a localized load failure and retries', async () => {
        configList.mockRejectedValueOnce(new Error('read failed'));
        render(<NotificationsExtraSettingsSection />);

        await waitFor(() =>
            expect(screen.getByText('settings.load_failed')).toBeTruthy()
        );
        expect(
            screen.queryByRole('switch', {
                name: 'settings.notifications_extra_sound_title'
            })
        ).toBeNull();

        configList.mockResolvedValue(configRows({}));
        await userEvent.click(
            screen.getByRole('button', { name: 'settings.retry' })
        );
        await waitFor(() =>
            expect(
                screen.getByRole('switch', {
                    name: 'settings.notifications_extra_sound_title'
                })
            ).toBeTruthy()
        );
    });

    it('never draws fake switches when the host is unavailable', async () => {
        hostAvailable = false;
        render(<NotificationsExtraSettingsSection />);

        expect(
            screen.getByText('settings.config_host_unavailable')
        ).toBeTruthy();
        expect(screen.queryByRole('switch')).toBeNull();
        expect(configList).not.toHaveBeenCalled();
    });
});
