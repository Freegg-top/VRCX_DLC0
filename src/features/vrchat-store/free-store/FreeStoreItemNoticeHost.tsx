import { FreeStoreItemDialog } from './FreeStoreItemDialog';
import { useFreeStoreNotice } from './useFreeStoreNotice';

/**
 * 免费商店物品提示的全局宿主（挂 `src/app/GlobalHosts.tsx`）。
 *
 * 登录后就要开始计时（60 秒首次、之后每 3 小时），所以它常驻挂载，
 * 不走「首次打开才挂」的对话框宿主。
 */
export function FreeStoreItemNoticeHost() {
    const notice = useFreeStoreNotice();

    return (
        <FreeStoreItemDialog
            dialog={notice.dialog}
            isClaiming={notice.isClaiming}
            dontShowAgain={notice.dontShowAgain}
            onDontShowAgainChange={notice.setDontShowAgain}
            onClose={notice.closeDialog}
            onClaim={() => {
                void notice.claim();
            }}
        />
    );
}
