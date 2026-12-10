// 添加查询目标的输入区 (对应旧版 PlayerInput + 添加目标按钮):
// 支持玩家名称 (从本地已知用户解析)、usr_ ID 与 VRChat 资料链接。

import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useKnownUserOptions } from '@/lib/useKnownUserOptions';
import { toast } from '@/services/toastService';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Label } from '@/ui/shadcn/label';

const PROFILE_URL_PATTERN = /\/home\/user\/(usr_[a-zA-Z0-9-]+)/;

function extractUserId(raw: string): string {
    const value = raw.trim();
    if (!value) {
        return '';
    }
    const direct = value.match(/^(usr_[a-zA-Z0-9-]+)$/);
    if (direct) {
        return direct[1];
    }
    const fromUrl = value.match(PROFILE_URL_PATTERN);
    if (fromUrl) {
        return fromUrl[1];
    }
    return '';
}

export function CloudLookupTargetInput({
    onAdd
}: {
    onAdd: (userId: string) => void;
}) {
    const { t } = useTranslation();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentUserEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const [value, setValue] = useState('');
    const knownUsers = useKnownUserOptions({
        enabled: true,
        endpoint: currentUserEndpoint || ''
    });

    const knownUserByName = useMemo(() => {
        const byName = new Map<string, string[]>();
        for (const user of knownUsers) {
            const name = String(user?.displayName || '')
                .trim()
                .toLowerCase();
            const id = String(user?.id || '');
            if (!name || !id) {
                continue;
            }
            const ids = byName.get(name) ?? [];
            ids.push(id);
            byName.set(name, ids);
        }
        return byName;
    }, [knownUsers]);

    function submit() {
        const raw = value.trim();
        if (!raw) {
            return;
        }
        const directId = extractUserId(raw);
        if (directId) {
            onAdd(directId.toLowerCase());
            setValue('');
            return;
        }
        const matches = knownUserByName.get(raw.toLowerCase()) ?? [];
        if (matches.length === 1) {
            onAdd(matches[0].toLowerCase());
            setValue('');
            return;
        }
        toast.add({
            type: 'error',
            title:
                matches.length > 1
                    ? t('view.feed.cloud_lookup.input_ambiguous')
                    : t('view.feed.cloud_lookup.input_not_found')
        });
    }

    const isSelf = Boolean(
        currentUserId && extractUserId(value).toLowerCase() === currentUserId
    );

    return (
        <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="cloud-lookup-player" className="text-sm">
                {t('view.feed.cloud_lookup.input_label')}
            </Label>
            <div className="flex min-w-0 flex-col items-stretch gap-2 sm:flex-row">
                <Input
                    id="cloud-lookup-player"
                    value={value}
                    className="min-w-0 flex-1"
                    placeholder={t('view.feed.cloud_lookup.input_placeholder')}
                    data-testid="cloud-lookup-player-input"
                    onChange={(event) => setValue(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && value.trim()) {
                            submit();
                        }
                    }}
                />
                <Button
                    className="min-h-6 w-full shrink-0 sm:w-auto"
                    disabled={!value.trim()}
                    data-testid="cloud-lookup-add-target"
                    onClick={submit}
                >
                    <Plus className="size-4" />
                    {t('view.feed.cloud_lookup.add_target')}
                </Button>
            </div>
            <p className="text-muted-foreground text-xs">
                {isSelf
                    ? t('view.feed.cloud_lookup.input_self')
                    : t('view.feed.cloud_lookup.input_hint')}
            </p>
        </div>
    );
}
