// 面板的「大厅」：隐私开关、云端配置提示、创建房间、在线好友。

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Switch } from '@/ui/shadcn/switch';

import { PartyOnlineFriends } from './PartyOnlineFriends';
import { partyController } from './partyService';
import { usePartyStore } from './partyStore';
import type { PartyKind } from './partyTypes';
import {
    getWatchPlayerAdapter,
    subscribeWatchPlayerAdapter
} from './watchPlayerAdapter';

const PRESENCE_STATUS_KEYS = {
    off: '',
    connecting: 'view.party.presence_connecting',
    online: 'view.party.presence_online',
    error: 'view.party.presence_error',
    conflict: 'view.party.error_conflict'
} as const;

export function PartyLobby({ defaultKind }: { defaultKind: PartyKind }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const enabled = usePartyStore((state) => state.enabled);
    const presenceStatus = usePartyStore((state) => state.presenceStatus);
    const busy = usePartyStore((state) => state.busy);
    const licenseReady = useDLCXSettingsStore((state) =>
        Boolean(String(state.licenseKey || '').trim())
    );
    const loggedIn = useRuntimeStore((state) =>
        Boolean(state.auth.currentUserId)
    );
    const [watchReady, setWatchReady] = useState(
        () => getWatchPlayerAdapter() !== null
    );

    useEffect(
        () =>
            subscribeWatchPlayerAdapter(() => {
                setWatchReady(getWatchPlayerAdapter() !== null);
            }),
        []
    );

    const statusKey = PRESENCE_STATUS_KEYS[presenceStatus];
    const statusText = !loggedIn
        ? t('view.party.not_logged_in')
        : statusKey
          ? t(statusKey)
          : '';

    return (
        <div className="flex min-w-0 flex-col gap-4">
            <section className="flex items-start justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                    <p className="text-sm font-medium" id="party-privacy-label">
                        {t('view.party.privacy_switch')}
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                        {t('view.party.privacy_description')}
                    </p>
                </div>
                <Switch
                    checked={enabled}
                    aria-labelledby="party-privacy-label"
                    data-testid="party-discoverable-switch"
                    onCheckedChange={(checked) => {
                        partyController.setEnabled(checked);
                    }}
                />
            </section>

            {!licenseReady ? (
                <section
                    className="flex flex-col items-start gap-2 rounded-lg border border-dashed p-3"
                    data-testid="party-not-configured"
                >
                    <p className="text-xs leading-relaxed">
                        {t('view.party.not_configured')}
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="party-open-settings"
                        onClick={() => navigate('/settings?tab=dlcx')}
                    >
                        {t('view.party.open_settings')}
                    </Button>
                </section>
            ) : null}

            {enabled ? (
                <>
                    {statusText ? (
                        <p
                            className="text-muted-foreground text-xs"
                            data-testid="party-presence-status"
                            data-status={presenceStatus}
                        >
                            {statusText}
                        </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            type="button"
                            size="sm"
                            variant={
                                defaultKind === 'listen' ? 'default' : 'outline'
                            }
                            data-testid="party-create-listen"
                            disabled={busy !== null || !loggedIn}
                            onClick={() => {
                                void partyController.createRoom('listen');
                            }}
                        >
                            {busy === 'creating'
                                ? t('view.party.creating')
                                : t('view.party.create_listen')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={
                                defaultKind === 'watch' ? 'default' : 'outline'
                            }
                            data-testid="party-create-watch"
                            disabled={busy !== null || !loggedIn || !watchReady}
                            onClick={() => {
                                void partyController.createRoom('watch');
                            }}
                        >
                            {busy === 'creating'
                                ? t('view.party.creating')
                                : t('view.party.create_watch')}
                        </Button>
                    </div>

                    {!watchReady ? (
                        <p
                            className="text-muted-foreground text-xs"
                            data-testid="party-watch-adapter-missing"
                        >
                            {t('view.party.watch_adapter_missing')}
                        </p>
                    ) : null}

                    <PartyOnlineFriends />
                </>
            ) : null}
        </div>
    );
}
