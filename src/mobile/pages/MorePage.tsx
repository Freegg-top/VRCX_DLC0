import {
    CloudIcon,
    EyeIcon,
    FlameIcon,
    FolderIcon,
    GlobeIcon,
    HistoryIcon,
    LanguagesIcon,
    LogOutIcon,
    NetworkIcon,
    PackageIcon,
    PersonStandingIcon,
    SettingsIcon,
    Share2Icon,
    ShieldBanIcon,
    SparklesIcon,
    StarIcon,
    StoreIcon,
    TelescopeIcon,
    UsersRoundIcon
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { MoreEntryRow } from '../components/more/MoreEntryRow';
import { MOBILE_LANGUAGE_OPTIONS, getMobileLanguage } from '../i18n';
import { logoutMobile } from '../runtime/mobileAuthController';
import { useMobileAuthStore } from '../state/mobileAuthStore';

/**
 * 「更多」页。
 *
 * - 内容区：探索实例 / 收藏 / 我的模型 / 好友模型 / 商城 / 物品栏（第 4 波，全部是真页面）；
 * - 社交区：关注玩家 / 好友日志 / 好友分组 / 好友的世界 / 共同好友 / 拉黑与举报 / 我的群组；
 * - 应用区：设置 / 界面语言（语言切换在设置页里，这里只是带当前值的入口）/ 退出登录。
 */
export function MorePage() {
    const { t } = useTranslation('mobile');
    const busy = useMobileAuthStore((state) => state.busy);
    const currentUserDisplayName = useRuntimeStore(
        (state) => state.auth.currentUserDisplayName
    );
    const [confirmLogout, setConfirmLogout] = useState(false);
    const language = getMobileLanguage();
    const languageLabel =
        MOBILE_LANGUAGE_OPTIONS.find((option) => option.code === language)
            ?.label ?? language;

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col gap-6 px-4 py-4">
            <section className="flex flex-col gap-2">
                <h2 className="text-muted-foreground px-1 text-xs font-medium">
                    {t('more.section_content')}
                </h2>
                <div className="border-border bg-card overflow-hidden rounded-xl border">
                    <MoreEntryRow
                        to="/explore-instances"
                        icon={TelescopeIcon}
                        label={t('explore.title')}
                    />
                    <MoreEntryRow
                        to="/favorites"
                        icon={StarIcon}
                        label={t('favorites.title')}
                    />
                    <MoreEntryRow
                        to="/avatars"
                        icon={SparklesIcon}
                        label={t('avatars.title')}
                    />
                    <MoreEntryRow
                        to="/friend-avatars"
                        icon={PersonStandingIcon}
                        label={t('avatars.friend_title')}
                    />
                    <MoreEntryRow
                        to="/store"
                        icon={StoreIcon}
                        label={t('store.title')}
                    />
                    <MoreEntryRow
                        to="/inventory"
                        icon={PackageIcon}
                        label={t('inventory.title')}
                    />
                    <MoreEntryRow
                        to="/cloud-lookup"
                        icon={CloudIcon}
                        label={t('cloudlookup.title')}
                    />
                </div>
            </section>

            <section className="flex flex-col gap-2">
                <h2 className="text-muted-foreground px-1 text-xs font-medium">
                    {t('more.section_social')}
                </h2>
                <div className="border-border bg-card overflow-hidden rounded-xl border">
                    <MoreEntryRow
                        to="/watched-users"
                        icon={EyeIcon}
                        label={t('watched.title')}
                    />
                    <MoreEntryRow
                        to="/friend-log"
                        icon={HistoryIcon}
                        label={t('friendlog.title')}
                    />
                    <MoreEntryRow
                        to="/friend-groups"
                        icon={FolderIcon}
                        label={t('friendgroups.title')}
                    />
                    <MoreEntryRow
                        to="/friend-worlds"
                        icon={GlobeIcon}
                        label={t('friendworlds.title')}
                    />
                    <MoreEntryRow
                        to="/hot-worlds"
                        icon={FlameIcon}
                        label={t('hotworlds.title')}
                    />
                    <MoreEntryRow
                        to="/mutual-friends"
                        icon={Share2Icon}
                        label={t('mutualfriends.title')}
                    />
                    <MoreEntryRow
                        to="/friend-network"
                        icon={NetworkIcon}
                        label={t('friendnetwork.title')}
                    />
                    <MoreEntryRow
                        to="/moderation"
                        icon={ShieldBanIcon}
                        label={t('moderation.title')}
                    />
                    <MoreEntryRow
                        to="/groups"
                        icon={UsersRoundIcon}
                        label={t('groups.title')}
                    />
                </div>
            </section>

            <section className="flex flex-col gap-2">
                <h2 className="text-muted-foreground px-1 text-xs font-medium">
                    {t('more.section_app')}
                </h2>
                <div className="border-border bg-card overflow-hidden rounded-xl border">
                    <MoreEntryRow
                        to="/settings"
                        icon={SettingsIcon}
                        label={t('more.settings')}
                    />
                    <MoreEntryRow
                        to="/settings"
                        icon={LanguagesIcon}
                        label={t('more.language')}
                        hint={languageLabel}
                    />
                </div>
            </section>

            <section className="mt-auto flex flex-col gap-3 pb-2">
                {currentUserDisplayName ? (
                    <p className="text-muted-foreground px-1 text-xs">
                        {t('more.current_account')}：{currentUserDisplayName}
                    </p>
                ) : null}

                {confirmLogout ? (
                    <div className="border-border bg-card flex flex-col gap-3 rounded-xl border p-4">
                        <div className="flex flex-col gap-1">
                            <h3 className="text-base font-semibold">
                                {t('more.logout_confirm_title')}
                            </h3>
                            <p className="text-muted-foreground text-sm">
                                {t('more.logout_confirm_body')}
                            </p>
                        </div>
                        <div className="flex gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                className="h-11 flex-1 rounded-xl"
                                disabled={busy}
                                onClick={() => setConfirmLogout(false)}
                            >
                                {t('common.cancel')}
                            </Button>
                            <Button
                                type="button"
                                variant="destructive"
                                className="h-11 flex-1 rounded-xl"
                                disabled={busy}
                                onClick={() => void logoutMobile()}
                            >
                                {busy ? <Spinner /> : null}
                                {busy
                                    ? t('more.logging_out')
                                    : t('more.logout')}
                            </Button>
                        </div>
                    </div>
                ) : (
                    <Button
                        type="button"
                        variant="outline"
                        className="h-12 w-full rounded-xl"
                        onClick={() => setConfirmLogout(true)}
                    >
                        <LogOutIcon />
                        {t('more.logout')}
                    </Button>
                )}

                <p className="text-muted-foreground text-center text-xs">
                    {t('more.version', { version: VERSION })}
                </p>
            </section>
        </div>
    );
}
