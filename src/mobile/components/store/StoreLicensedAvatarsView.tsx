import { SparklesIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { MobileStoreListSlice } from '../../state/mobileStoreStore';
import { storeImageUrl } from './storeDisplay';
import { StoreImage } from './StoreImage';
import { StoreListShell } from './StoreListShell';
import type { MobileStoreLicensedAvatarRow } from './storeModel';

/**
 * 已授权模型（`app__vrchat_economy_licensed_avatars_get`）。
 *
 * 桌面把这份数据用在「我的模型」页与用户对话框的「已授权模型」页签里；手机端这里
 * 只做只读列表（不做选模型 / 删除等动作，那些属于模型页的波次）。
 */
export function StoreLicensedAvatarsView({
    slice,
    onRetry,
    onShowMore
}: {
    slice: MobileStoreListSlice<MobileStoreLicensedAvatarRow>;
    onRetry: () => void;
    onShowMore: () => void;
}) {
    const { t } = useTranslation('mobile');
    const visible = slice.rows.slice(0, slice.visibleCount);

    return (
        <StoreListShell
            status={slice.status}
            error={slice.error}
            rowCount={slice.rows.length}
            emptyIcon={SparklesIcon}
            emptyTitle={t('store.empty_licensed')}
            errorTitle={t('store.failed_to_load_licensed')}
            onRetry={onRetry}
            hasMore={slice.rows.length > visible.length}
            onShowMore={onShowMore}
        >
            {visible.map((avatar) => (
                <li
                    key={avatar.id}
                    className="flex items-center gap-3 px-3 py-2.5"
                >
                    <StoreImage
                        src={storeImageUrl(
                            avatar.thumbnailImageUrl || avatar.imageUrl,
                            undefined,
                            128
                        )}
                        alt=""
                        className="size-12 shrink-0 rounded-md"
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-sm font-medium">
                            {avatar.name || avatar.id}
                        </span>
                        <span className="text-muted-foreground truncate text-xs">
                            {t('store.author', { name: avatar.authorName })}
                        </span>
                    </div>
                </li>
            ))}
        </StoreListShell>
    );
}
