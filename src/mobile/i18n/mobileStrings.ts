import { aboutEn, aboutZhCN } from './strings/about';
import { authEn, authZhCN } from './strings/auth';
import { avatarsEn, avatarsZhCN } from './strings/avatars';
import { cloudlookupEn, cloudlookupZhCN } from './strings/cloudlookup';
import { commonEn, commonZhCN } from './strings/common';
// 第 4 波（内容页）：各代理只填自己的 `strings/<域>.ts`，这里由主会话统一接线，
// 避免并行的页面波次抢同一个文件。
import { exploreEn, exploreZhCN } from './strings/explore';
import { favoritesEn, favoritesZhCN } from './strings/favorites';
import { feedEn, feedZhCN } from './strings/feed';
/**
 * 移动端自有文案（命名空间 `mobile`）的**聚合器**。
 *
 * 不改任何既有 locale 文件：这里的中英文案在运行时用
 * `i18n.addResourceBundle(lang, 'mobile', …)` 挂到桌面那套 i18next 实例上，
 * 页面统一 `useTranslation('mobile')`。
 *
 * 各域文案放在 `./strings/<域>.ts`（common / auth / friends / more / settings / feed /
 * notifications / search，以及各功能页自己的域），页面波次各改各的域文件；
 * **不要在这个文件里直接加键**，否则并行的页面波次会抢同一个文件。
 */
import { friendgroupsEn, friendgroupsZhCN } from './strings/friendgroups';
import { friendlogEn, friendlogZhCN } from './strings/friendlog';
import { friendnetworkEn, friendnetworkZhCN } from './strings/friendnetwork';
import { friendsEn, friendsZhCN } from './strings/friends';
import { friendworldsEn, friendworldsZhCN } from './strings/friendworlds';
import { groupdetailEn, groupdetailZhCN } from './strings/groupdetail';
import { groupsEn, groupsZhCN } from './strings/groups';
// 第 5 波（数据与外观）：同样由主会话统一接线。
import { hotworldsEn, hotworldsZhCN } from './strings/hotworlds';
import { inventoryEn, inventoryZhCN } from './strings/inventory';
import { mobileimportEn, mobileimportZhCN } from './strings/mobileimport';
import { mobileupdateEn, mobileupdateZhCN } from './strings/mobileupdate';
import { moderationEn, moderationZhCN } from './strings/moderation';
import { moreEn, moreZhCN } from './strings/more';
import { mutualfriendsEn, mutualfriendsZhCN } from './strings/mutualfriends';
import { notificationsEn, notificationsZhCN } from './strings/notifications';
import { onboardingEn, onboardingZhCN } from './strings/onboarding';
import { searchEn, searchZhCN } from './strings/search';
import { settingsEn, settingsZhCN } from './strings/settings';
import {
    settingsinterfaceEn,
    settingsinterfaceZhCN
} from './strings/settingsinterface';
import { storeEn, storeZhCN } from './strings/store';
import { themesEn, themesZhCN } from './strings/themes';
import { watchedEn, watchedZhCN } from './strings/watched';
import { worlddetailEn, worlddetailZhCN } from './strings/worlddetail';

export const MOBILE_NAMESPACE = 'mobile';

const zhCN = {
    ...commonZhCN,
    ...authZhCN,
    ...friendsZhCN,
    ...moreZhCN,
    ...settingsZhCN,
    ...feedZhCN,
    ...notificationsZhCN,
    ...searchZhCN,
    ...watchedZhCN,
    ...friendlogZhCN,
    ...friendgroupsZhCN,
    ...friendworldsZhCN,
    ...mutualfriendsZhCN,
    ...moderationZhCN,
    ...groupsZhCN,
    ...groupdetailZhCN,
    ...mobileupdateZhCN,
    ...mobileimportZhCN,
    ...exploreZhCN,
    ...worlddetailZhCN,
    ...favoritesZhCN,
    ...avatarsZhCN,
    ...storeZhCN,
    ...inventoryZhCN,
    ...aboutZhCN,
    ...hotworldsZhCN,
    ...friendnetworkZhCN,
    ...themesZhCN,
    ...settingsinterfaceZhCN,
    ...cloudlookupZhCN,
    ...onboardingZhCN
};

export type MobileStrings = typeof zhCN;

const en: MobileStrings = {
    ...commonEn,
    ...authEn,
    ...friendsEn,
    ...moreEn,
    ...settingsEn,
    ...feedEn,
    ...notificationsEn,
    ...searchEn,
    ...watchedEn,
    ...friendlogEn,
    ...friendgroupsEn,
    ...friendworldsEn,
    ...mutualfriendsEn,
    ...moderationEn,
    ...groupsEn,
    ...groupdetailEn,
    ...mobileupdateEn,
    ...mobileimportEn,
    ...exploreEn,
    ...worlddetailEn,
    ...favoritesEn,
    ...avatarsEn,
    ...storeEn,
    ...inventoryEn,
    ...aboutEn,
    ...hotworldsEn,
    ...friendnetworkEn,
    ...themesEn,
    ...settingsinterfaceEn,
    ...cloudlookupEn,
    ...onboardingEn
};

export const mobileStrings: Record<string, MobileStrings> = {
    'zh-CN': zhCN,
    en
};
