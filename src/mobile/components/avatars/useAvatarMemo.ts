import { useCallback, useEffect, useState } from 'react';

import type {
    MobileAvatarDetailResult,
    MobileAvatarMemoResult
} from './avatarActionResult';
import type { MobileAvatarRecord } from './avatarRecord';

/** 本地备注的读取 / 保存状态（详情抽屉共用）。 */
export type AvatarMemoState = {
    value: string;
    onChange: (value: string) => void;
    onSave: (value: string) => void;
    saving: boolean;
    status: 'idle' | 'loading' | 'ready' | 'error';
    error: string;
    savedAt: string;
};

/**
 * 本地备注（桌面模型对话框里的「编辑本地备注」）。
 *
 * 打开抽屉时读一次；保存后以后端返回的值为准。失败只影响这一块（内联提示），
 * 不把抽屉 / 页面打成错误态。
 */
export function useAvatarMemo(
    avatarId: string,
    loadMemo: (avatarId: string) => Promise<MobileAvatarMemoResult>,
    saveMemo: (
        avatarId: string,
        memo: string
    ) => Promise<MobileAvatarMemoResult>
): AvatarMemoState {
    const [value, setValue] = useState('');
    const [status, setStatus] = useState<AvatarMemoState['status']>('idle');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [savedAt, setSavedAt] = useState('');

    useEffect(() => {
        const id = avatarId.trim();
        if (!id) {
            setValue('');
            setStatus('idle');
            setError('');
            setSavedAt('');
            return;
        }
        let cancelled = false;
        setStatus('loading');
        setError('');
        void loadMemo(id).then((result) => {
            if (cancelled) {
                return;
            }
            if (result.ok) {
                setValue(result.memo);
                setSavedAt(result.editedAt);
                setStatus('ready');
                return;
            }
            setValue('');
            setSavedAt('');
            setStatus('error');
            setError(result.detail);
        });
        return () => {
            cancelled = true;
        };
    }, [avatarId, loadMemo]);

    const onSave = useCallback(
        (next: string) => {
            const id = avatarId.trim();
            if (!id) {
                return;
            }
            setSaving(true);
            void saveMemo(id, next)
                .then((result) => {
                    if (result.ok) {
                        setValue(result.memo);
                        setSavedAt(result.editedAt);
                        setStatus('ready');
                        setError('');
                        return;
                    }
                    setStatus('error');
                    setError(result.detail);
                })
                .finally(() => {
                    setSaving(false);
                });
        },
        [avatarId, saveMemo]
    );

    return {
        value,
        onChange: setValue,
        onSave,
        saving,
        status,
        error,
        savedAt
    };
}

export type AvatarDetailState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    record: MobileAvatarRecord | null;
    error: string;
};

/**
 * 模型详情（桌面 `getAvatarProfile`：先取完整快照，失败回落本地缓存）。
 *
 * 只在打开详情抽屉时按模型 id 取一次；没有 id（穿过的模型行）时保持 `idle`。
 */
export function useAvatarDetail(
    avatarId: string,
    fetchDetail: (avatarId: string) => Promise<MobileAvatarDetailResult>
): AvatarDetailState {
    const [state, setState] = useState<AvatarDetailState>({
        status: 'idle',
        record: null,
        error: ''
    });

    useEffect(() => {
        const id = avatarId.trim();
        if (!id) {
            setState({ status: 'idle', record: null, error: '' });
            return;
        }
        let cancelled = false;
        setState({ status: 'loading', record: null, error: '' });
        void fetchDetail(id).then((result) => {
            if (cancelled) {
                return;
            }
            if (result.ok) {
                setState({ status: 'ready', record: result.record, error: '' });
                return;
            }
            setState({ status: 'error', record: null, error: result.detail });
        });
        return () => {
            cancelled = true;
        };
    }, [avatarId, fetchDetail]);

    return state;
}
