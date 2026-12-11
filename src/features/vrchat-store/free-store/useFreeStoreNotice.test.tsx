// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatEconomyFreeStoreListingsCheck: vi.fn(),
    appVrchatEconomyPurchaseListingPost: vi.fn(),
    appVrchatEconomyFreeStoreListingFailuresAdd: vi.fn(),
    appVrchatEconomyPurchasesGet: vi.fn()
}));

const preferenceMocks = vi.hoisted(() => ({
    value: true,
    set: vi.fn()
}));

const toastMocks = vi.hoisted(() => ({ add: vi.fn() }));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));
vi.mock('@/services/toastService', () => ({
    toast: toastMocks
}));
vi.mock('@/lib/useConfigPreference', () => ({
    useConfigBoolPreference: () => [preferenceMocks.value, preferenceMocks.set]
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { useFreeStoreNotice } from './useFreeStoreNotice';

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function freeListing(id: string) {
    return {
        id,
        displayName: `Free ${id}`,
        subtitle: '',
        imageId: '',
        imageUrl: ''
    };
}

function checkResult(listingIds: string[], ownerUserId = 'usr_self') {
    return {
        ownerUserId,
        vrcPlus: false,
        listings: listingIds.map(freeListing)
    };
}

function Probe() {
    const notice = useFreeStoreNotice();
    return (
        <div>
            <span data-testid="visible">{String(notice.dialog.visible)}</span>
            <span data-testid="ids">
                {notice.dialog.listings.map((listing) => listing.id).join(',')}
            </span>
            <span data-testid="dont-show">{String(notice.dontShowAgain)}</span>
            <button type="button" onClick={notice.closeDialog}>
                close
            </button>
            <button
                type="button"
                onClick={() => {
                    void notice.claim();
                }}
            >
                claim
            </button>
            <button type="button" onClick={() => notice.setDontShowAgain(true)}>
                dont-show
            </button>
        </div>
    );
}

async function advance(ms: number) {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
        await Promise.resolve();
    });
}

async function flush() {
    await act(async () => {
        for (let index = 0; index < 20; index += 1) {
            await Promise.resolve();
        }
    });
}

function visibleIds() {
    return screen.getByTestId('ids').textContent;
}

describe('useFreeStoreNotice', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        preferenceMocks.value = true;
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: { id: 'usr_self' }
            }
        }));
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult([])
        );
        commandMocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue(
            okResponse({})
        );
        commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd.mockResolvedValue(
            1
        );
        commandMocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            okResponse([])
        );
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
        vi.restoreAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('checks 60 seconds after login and then every 3 hours', async () => {
        render(<Probe />);

        await advance(59_000);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();

        await advance(1_000);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledWith(null);

        await advance(THREE_HOURS_MS - 1);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);

        await advance(1);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(2);
    });

    it('stays silent when the check command rejects', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockRejectedValue(
            new Error('boom')
        );

        render(<Probe />);
        await advance(60_000);

        expect(screen.getByTestId('visible').textContent).toBe('false');
        expect(visibleIds()).toBe('');
        expect(console.error).toHaveBeenCalled();
    });

    it('appends while the dialog is open and replaces after it was closed', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck
            .mockResolvedValueOnce(checkResult(['lst_a']))
            .mockResolvedValueOnce(checkResult(['lst_b']))
            .mockResolvedValueOnce(checkResult(['lst_c']));

        render(<Probe />);
        await advance(60_000);
        expect(screen.getByTestId('visible').textContent).toBe('true');
        expect(visibleIds()).toBe('lst_a');

        await advance(THREE_HOURS_MS);
        expect(visibleIds()).toBe('lst_a,lst_b');

        fireEvent.click(screen.getByRole('button', { name: 'close' }));
        await flush();
        expect(screen.getByTestId('visible').textContent).toBe('false');

        await advance(THREE_HOURS_MS);
        expect(screen.getByTestId('visible').textContent).toBe('true');
        expect(visibleIds()).toBe('lst_c');
    });

    it('never calls the check command while the setting is off', async () => {
        preferenceMocks.value = false;

        render(<Probe />);
        await advance(60_000 + THREE_HOURS_MS);

        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();
    });

    it('hides an open dialog when the setting turns off and checks at once when it turns on', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck
            .mockResolvedValueOnce(checkResult(['lst_a']))
            .mockResolvedValueOnce(checkResult(['lst_b']));

        const { rerender } = render(<Probe />);
        await advance(60_000);
        expect(visibleIds()).toBe('lst_a');

        preferenceMocks.value = false;
        rerender(<Probe />);
        await flush();
        expect(screen.getByTestId('visible').textContent).toBe('false');
        expect(visibleIds()).toBe('');

        preferenceMocks.value = true;
        rerender(<Probe />);
        await flush();
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('visible').textContent).toBe('true');
        expect(visibleIds()).toBe('lst_b');
    });

    it('claims every listing for 0 credits, records failures and refreshes purchases', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a', 'lst_b'])
        );
        commandMocks.appVrchatEconomyPurchaseListingPost
            .mockResolvedValueOnce(okResponse({}))
            .mockResolvedValueOnce({
                status: 400,
                data: JSON.stringify({ error: { message: 'Already owned' } })
            });

        render(<Probe />);
        await advance(60_000);
        fireEvent.click(screen.getByRole('button', { name: 'claim' }));
        await flush();

        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost.mock.calls
        ).toEqual([
            [{ listingId: 'lst_a', totalPrice: 0, quantity: 1 }, null],
            [{ listingId: 'lst_b', totalPrice: 0, quantity: 1 }, null]
        ]);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).toHaveBeenCalledWith({ listingIds: ['lst_b'] }, null);
        expect(toastMocks.add).toHaveBeenCalledWith({
            type: 'success',
            title: 'dialog.free_store_item_dialog.claim_success'
        });
        expect(screen.getByTestId('visible').textContent).toBe('false');
        expect(commandMocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledWith(
            { buyerId: 'usr_self', n: 50, offset: 0 },
            null
        );
    });

    it('does not toast when every claim fails and still records the failures', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        commandMocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue({
            status: 400,
            data: JSON.stringify({ error: { message: 'Nope' } })
        });

        render(<Probe />);
        await advance(60_000);
        fireEvent.click(screen.getByRole('button', { name: 'claim' }));
        await flush();

        expect(toastMocks.add).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).toHaveBeenCalledWith({ listingIds: ['lst_a'] }, null);
    });

    it('turns the whole feature off when "dont show again" was checked', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );

        render(<Probe />);
        await advance(60_000);
        fireEvent.click(screen.getByRole('button', { name: 'dont-show' }));
        await flush();
        expect(screen.getByTestId('dont-show').textContent).toBe('true');

        fireEvent.click(screen.getByRole('button', { name: 'close' }));
        await flush();

        expect(preferenceMocks.set).toHaveBeenCalledWith(false);
        expect(screen.getByTestId('visible').textContent).toBe('false');
        expect(screen.getByTestId('dont-show').textContent).toBe('false');
    });

    it('never checks in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<Probe />);
        await advance(60_000 + THREE_HOURS_MS);

        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();
    });

    it('checks and claims as the focused account and hides the dialog for other views', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'], 'usr_other')
        );

        render(<Probe />);
        await advance(60_000);

        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledWith('usr_other');
        expect(screen.getByTestId('visible').textContent).toBe('true');

        fireEvent.click(screen.getByRole('button', { name: 'claim' }));
        await flush();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_a', totalPrice: 0, quantity: 1 },
            'usr_other'
        );
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).not.toHaveBeenCalled();
    });

    it('hides a dialog that belongs to another account', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'], 'usr_other')
        );

        render(<Probe />);
        await advance(60_000);

        expect(screen.getByTestId('visible').textContent).toBe('false');
    });

    it('drops an open dialog when the session rotates to another account', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'], 'usr_self')
        );

        const { rerender } = render(<Probe />);
        await advance(60_000);
        expect(screen.getByTestId('visible').textContent).toBe('true');
        expect(visibleIds()).toBe('lst_a');

        // 会话从 S1 轮换到 S2（不是登出），用户随后聚焦旧 owner（此时它是副号）。
        await act(async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            useRuntimeStore.setState((state) => ({
                auth: {
                    ...state.auth,
                    currentUserId: 'usr_other',
                    currentUserSnapshot: { id: 'usr_other' }
                }
            }));
            focusOwnerScopeAccount('usr_self');
        });
        rerender(<Probe />);
        await flush();

        expect(screen.getByTestId('visible').textContent).toBe('false');
        expect(visibleIds()).toBe('');

        fireEvent.click(screen.getByRole('button', { name: 'claim' }));
        await flush();

        // 旧账号的物品绝不能用新会话（S2）的凭据去领。
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).not.toHaveBeenCalled();
    });

    it('refuses to claim when the acting identity changed after the check', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'], 'usr_self')
        );

        render(<Probe />);
        await advance(60_000);
        expect(screen.getByTestId('visible').textContent).toBe('true');

        // 后端把会话轮换到另一个账号（会话态镜像），前端 auth 快照还是旧账号：
        // 对话框在视角内仍然可见，但检查时固化的动作身份（null = 当时的会话）已失效。
        await act(async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            focusOwnerScopeAccount('usr_self');
            useRuntimeSessionStateStore.getState().setRuntimeSessionState({
                activeAccountUserId: 'usr_other',
                onlineAccountIds: ['usr_self', 'usr_other'],
                source: 'command'
            });
        });
        await flush();
        expect(screen.getByTestId('visible').textContent).toBe('true');

        fireEvent.click(screen.getByRole('button', { name: 'claim' }));
        await flush();

        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyPurchasesGet
        ).not.toHaveBeenCalled();
        expect(screen.getByTestId('visible').textContent).toBe('false');
    });

    it('drops the dialog on logout and restarts the schedule on the next login', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck
            .mockResolvedValueOnce(checkResult(['lst_a']))
            .mockResolvedValueOnce(checkResult(['lst_b']));

        const { rerender } = render(<Probe />);
        await advance(60_000);
        expect(screen.getByTestId('visible').textContent).toBe('true');

        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: '',
                currentUserSnapshot: null
            }
        }));
        rerender(<Probe />);
        await flush();
        expect(screen.getByTestId('visible').textContent).toBe('false');

        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: { id: 'usr_self' }
            }
        }));
        rerender(<Probe />);
        await flush();
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);

        await advance(60_000);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(2);
        expect(visibleIds()).toBe('lst_b');
    });
});
