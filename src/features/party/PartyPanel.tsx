// 「一起听 / 一起看」面板：大厅（没在房间里）或房间视图。

import { useTranslation } from 'react-i18next';

import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';

import { PartyLobby } from './PartyLobby';
import { PartyRoomView } from './PartyRoomView';
import { usePartyStore } from './partyStore';
import type { PartyKind } from './partyTypes';

export function PartyPanel({ defaultKind }: { defaultKind: PartyKind }) {
    const { t } = useTranslation();
    const open = usePartyStore((state) => state.panelOpen);
    const setPanelOpen = usePartyStore((state) => state.setPanelOpen);
    const room = usePartyStore((state) => state.room);
    const kind = room?.kind ?? defaultKind;

    return (
        <Dialog open={open} onOpenChange={setPanelOpen}>
            <DialogContent className="sm:max-w-md" data-testid="party-panel">
                <DialogHeader>
                    <DialogTitle>
                        {room
                            ? room.title
                            : t(
                                  kind === 'listen'
                                      ? 'view.party.panel_title_listen'
                                      : 'view.party.panel_title_watch'
                              )}
                    </DialogTitle>
                    <DialogDescription>
                        {room
                            ? t('view.party.room_subtitle', {
                                  count: room.members.length
                              })
                            : t(
                                  kind === 'listen'
                                      ? 'view.party.panel_description_listen'
                                      : 'view.party.panel_description_watch'
                              )}
                    </DialogDescription>
                </DialogHeader>
                {room ? (
                    <PartyRoomView />
                ) : (
                    <PartyLobby defaultKind={defaultKind} />
                )}
            </DialogContent>
        </Dialog>
    );
}
