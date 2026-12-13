import { useTranslation } from 'react-i18next';

import { BottomSheet } from '../feed/BottomSheet';
import { AvatarFacts } from './AvatarFacts';
import { AvatarMemoField } from './AvatarMemoField';
import type { MobileAvatarRecord } from './avatarRecord';
import type { AvatarMemoState } from './useAvatarMemo';

/**
 * 我的模型详情抽屉（桌面「查看详情」→ 模型对话框的只读部分）。
 *
 * 行本身已经是完整的模型记录（`app__my_avatars_get`），这里直接展示事实块 +
 * 本地备注（桌面模型对话框里的「编辑本地备注」）。写动作（换图 / 编辑详情 /
 * 内容标签 / impostor / 审核）不移植，见报告。
 */
export function MyAvatarDetailSheet({
    row,
    memo,
    onClose
}: {
    row: MobileAvatarRecord | null;
    memo: AvatarMemoState;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <BottomSheet
            open={Boolean(row)}
            title={row?.name || t('avatars.untitled')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pb-2">
                {row ? (
                    <>
                        <AvatarFacts record={row} />
                        <AvatarMemoField memo={memo} />
                    </>
                ) : null}
            </div>
        </BottomSheet>
    );
}
