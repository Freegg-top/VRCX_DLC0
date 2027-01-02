import { AVTRDB_AVATAR_SEARCH_URL } from '@/shared/constants/link';
import { DEFAULT_TABLE_PAGE_SIZE } from '@/shared/constants/settings';
import { DEFAULT_GENERIC_WEBHOOK_FIELDS } from '@/shared/constants/webhook';

type ConfigValueType = 'string' | 'int' | 'bool' | 'float';
export type ConfigDefaultValue = string | number | boolean | null;

export interface ConfigKeyDefinition {
    type: ConfigValueType;
    default: ConfigDefaultValue;
}

const defineConfigKeys = <T extends Record<string, ConfigKeyDefinition>>(
    keys: T
): T => keys;

export const ConfigKeys = defineConfigKeys({
    // ── App Core ─────────────────────────────────────
    databaseVersion: { type: 'int', default: 0 },
    appLanguage: { type: 'string', default: null },
    maxTableSize_v2: { type: 'int', default: 500 },
    searchLimit: { type: 'int', default: 50000 },
    // 更新下载源：'s3' = 本站源（默认）| 'github'。落库键 config:vrcx_updatesource。
    updateSource: { type: 'string', default: 's3' },
    id: { type: 'string', default: '' },
    branch: { type: 'string', default: '' },
    telemetryInstallId: { type: 'string', default: null },
    telemetryBasicInfoReportedVersion: { type: 'string', default: '' },
    telemetryConfigReportedVersion: { type: 'string', default: '' },
    lastUserLoggedIn: { type: 'string', default: null },
    savedCredentials: { type: 'string', default: '{}' },

    // ── Accounts ─────────────────────────────────────
    // 多账号身份：userId → { slot, abbreviation }，以及侧栏账号区的显示顺序。
    accountIdentity: { type: 'string', default: '{}' },
    accountOrder: { type: 'string', default: '[]' },

    // ── Sidebar ──────────────────────────────────────
    isFriendsGroupFavorites: { type: 'bool', default: true },
    isFriendsGroupOnline: { type: 'bool', default: true },
    isFriendsGroupActive: { type: 'bool', default: false },
    isFriendsGroupOffline: { type: 'bool', default: true },
    sidebarGroupByInstance: { type: 'bool', default: true },
    sidebarGroupByInstanceCollapsed: { type: 'bool', default: false },
    sidebarFavoriteGroups: { type: 'string', default: null },
    isHideFriendsInSameInstance: { type: 'bool', default: true },
    isSameInstanceAboveFavorites: { type: 'bool', default: false },
    isSidebarDivideByFriendGroup: { type: 'bool', default: false },
    sidebarCompactRows: { type: 'bool', default: false },
    rightSidebarOpen: { type: 'bool', default: true },
    // 排序链默认值 = 老版 appearance.js:80-83 的默认链。新装用户与「没有任何
    // 排序配置」时用它；已落库的新键不受影响，老链的继承见
    // services/sidebarSortMethodService.ts。
    // （上游把默认链改成了 Private to Bottom / by Status / Alphabetically，这里保持我们的老版口径。）
    sidebarSortMethod1: { type: 'string', default: 'Sort Private to Bottom' },
    sidebarSortMethod2: {
        type: 'string',
        default: 'Sort by Time in Instance'
    },
    sidebarSortMethod3: { type: 'string', default: 'Sort by Last Active' },
    sidebarFavoriteGroupOrder: { type: 'string', default: null },
    sidebarTabLayout: { type: 'string', default: null },

    // ── Nav ──────────────────────────────────────────
    navIsCollapsed: { type: 'bool', default: false },
    // 简洁模式总开关：隐藏低频功能与纯装饰。落库键 config:vrcx_simplemode。
    // 只影响「模式生效时」的渲染覆盖，不改写用户保存的其它偏好
    // （导航 hiddenKeys、状态条 visibility、侧栏装扮开关等）。
    simpleMode: { type: 'bool', default: false },

    // ── Settings - General ───────────────────────────
    StartAtWindowsStartup: { type: 'bool', default: false },
    CloseToTray: { type: 'bool', default: false },
    autoLoginDelayEnabled: { type: 'bool', default: false },
    autoLoginDelaySeconds: { type: 'int', default: 0 },
    backgroundModeDelayEnabled: { type: 'bool', default: false },
    backgroundModeDelayMinutes: { type: 'int', default: 60 },
    weekStartsOn: { type: 'int', default: 1 },

    // ── Settings - Appearance ────────────────────────
    ThemeMode: { type: 'string', default: null },
    themeColor: { type: 'string', default: 'default' },
    lastDarkTheme: { type: 'string', default: null },
    ZoomLevel: { type: 'int', default: 100 },
    fontFamily: { type: 'string', default: 'geist' },
    customFontFamily: { type: 'string', default: '' },
    customFontPrimary: { type: 'string', default: '' },
    customFontSecondary: { type: 'string', default: '' },
    customFontOverride: { type: 'string', default: '' },
    cjkFontPack: { type: 'string', default: 'noto' },
    dtHour12: { type: 'bool', default: false },
    dtIsoFormat: { type: 'bool', default: false },
    hideNicknames: { type: 'bool', default: false },
    showInstanceIdInLocation: { type: 'bool', default: false },
    isAgeGatedInstancesVisible: { type: 'bool', default: true },
    // 旧版 VRCX_isClosedInstancesVisible：关闭后隐藏世界的已关闭实例。
    isClosedInstancesVisible: { type: 'bool', default: true },
    // 旧版 VRCX_instanceUsersSortAlphabetical：用户/世界/群组对话框里的实例用户列表按显示名排序
    // （默认按进房时间）；不作用于房内玩家列表（老版 PlayerList 表格恒按图标权重排序）。
    instanceUsersSortAlphabetical: { type: 'bool', default: false },
    showUserDialogProfileBackground: { type: 'bool', default: true },
    // 旧版 VRCX_displayVRCProfileThemes：用户对话框是否套用 VRC+ 资料主题配色。
    displayVRCProfileThemes: { type: 'bool', default: true },
    // 旧版 VRCX_profileBackgroundOpacity：资料背景可见度（1 = 背景完全透出，0 = 全遮罩）。
    profileBackgroundOpacity: { type: 'float', default: 0.5 },
    showUserDialogAvatarFrame: { type: 'bool', default: true },
    showUserDialogProfileEffect: { type: 'bool', default: true },
    showUserDialogNameplateEffect: { type: 'bool', default: true },
    showSidebarAvatarFrame: { type: 'bool', default: true },
    showSidebarNameplate: { type: 'bool', default: true },
    showHoverCardAvatarFrame: { type: 'bool', default: true },
    showHoverCardProfileEffect: { type: 'bool', default: false },
    showHoverCardNameplate: { type: 'bool', default: false },
    showFriendsLocationsPeopleAvatarFrame: { type: 'bool', default: true },
    showFriendsLocationsPeopleNameplate: { type: 'bool', default: false },
    showFriendsLocationsWorldsAvatarFrame: { type: 'bool', default: true },
    showFriendsLocationsWorldsNameplate: { type: 'bool', default: true },
    showActivityJourneyAvatarFrame: { type: 'bool', default: true },
    showActivityJourneyNameplate: { type: 'bool', default: true },
    hideUserMemos: { type: 'bool', default: false },
    hideUserNotes: { type: 'bool', default: false },
    compactTableMode: { type: 'bool', default: false },
    dataTableStriped: { type: 'bool', default: false },
    tableDensity: { type: 'string', default: 'standard' },
    reducedMotionAndBlur: { type: 'bool', default: false },
    ctrlWheelZoom: { type: 'bool', default: false },
    tablePageSize: { type: 'int', default: DEFAULT_TABLE_PAGE_SIZE },
    randomUserColours: { type: 'bool', default: false },
    randomUserColourStyle: { type: 'string', default: 'classic' },
    backgroundImageEnabled: { type: 'bool', default: false },
    backgroundImageMode: { type: 'string', default: 'off' },
    backgroundImageProviderId: { type: 'string', default: 'nasa-epic' },
    backgroundImageSnapshots: { type: 'string', default: '{}' },
    backgroundImageCustomSource: { type: 'string', default: '{}' },
    backgroundImageDecorationUrl: { type: 'string', default: '' },
    backgroundImageScrim: { type: 'string', default: 'balanced' },
    officialBackgroundEnabled: { type: 'bool', default: false },
    officialBackgroundProviderId: { type: 'string', default: 'nasa-epic' },
    officialBackgroundSnapshots: { type: 'string', default: '{}' },
    communityThemeEnabled: { type: 'bool', default: false },
    communityThemeId: { type: 'string', default: '' },
    communityThemeVersion: { type: 'string', default: '' },
    communityThemeCssSnapshot: { type: 'string', default: '' },
    communityThemeOverrideCss: { type: 'string', default: '' },
    communityThemeOverrideEnabled: { type: 'bool', default: true },
    communityThemeInstallMetadata: { type: 'string', default: '{}' },
    communityThemeInstalledThemes: { type: 'string', default: '[]' },
    themeMarketplaceCatalogUrl: { type: 'string', default: '' },

    // ── Settings - Advanced ──────────────────────────
    bioLanguage: { type: 'string', default: 'en' },
    relaunchVRChatAfterCrash: { type: 'bool', default: false },
    vrcQuitFix: { type: 'bool', default: true },
    focusVrchatOnJoin: { type: 'bool', default: false },
    autoSweepVRChatCache: { type: 'bool', default: false },
    saveInstancePrints: { type: 'bool', default: false },
    cropInstancePrints: { type: 'bool', default: false },
    autoDeleteOldPrints: { type: 'bool', default: false },
    autoDeletePrintsLimit: { type: 'int', default: 60 },
    autoDeletePrintsFavoriteIds: { type: 'string', default: '[]' },
    saveInstanceStickers: { type: 'bool', default: false },
    saveInstanceEmoji: { type: 'bool', default: false },
    // 旧版 VRCX_imageCropAutoResize：裁剪对话框跳过手动裁剪，直接上传原图。
    imageCropAutoResize: { type: 'bool', default: false },
    // 旧版 VRCX_showConfirmationOnSwitchAvatar：切换当前模型前先弹确认框。
    showConfirmationOnSwitchAvatar: { type: 'bool', default: false },
    // 玩 VRChat 时自动暂停 B 站 / 网易云（节省内存），默认开启；对应 VRCX_pauseMediaOnVrchat。
    pauseMediaOnVrchat: { type: 'bool', default: true },
    // 后台播放：开启后即使 VRChat 在运行也不自动暂停，默认关闭。
    mediaBackgroundPlayback: { type: 'bool', default: false },
    // 旧版 VRCX_showVrcEmojis / VRCX_showVrcStickers：库存表情/贴纸是否包含 VRChat 官方（非 UGC）条目。
    showVrcEmojis: { type: 'bool', default: false },
    showVrcStickers: { type: 'bool', default: false },
    avatarRemoteDatabase: { type: 'bool', default: true },
    screenshotHelper: { type: 'bool', default: true },
    screenshotHelperModifyFilename: { type: 'bool', default: false },
    screenshotHelperCopyToClipboard: { type: 'bool', default: false },
    gameLogDisabled: { type: 'bool', default: false },
    feedPersistenceDisabled: { type: 'bool', default: false },
    avatarAutoCleanup: { type: 'string', default: 'Off' },
    anonymousUsageTelemetry: { type: 'bool', default: false },
    userGeneratedContentPath: { type: 'string', default: '' },
    logResourceLoad: { type: 'bool', default: false },
    udonExceptionLogging: { type: 'bool', default: false },
    showNewDashboardButton: { type: 'bool', default: true },
    navPeekOnHover: { type: 'bool', default: true },
    backgroundModeEnabled: { type: 'bool', default: false },

    // ── Settings - Integrations ──────────────────────
    youtubeAPI: { type: 'bool', default: false },
    youtubeAPIKey: { type: 'string', default: '' },
    // 旧版 VRCX_hideYoutubeBotErrorPrompt：不再提示 YouTube「登录确认」拦截错误。
    hideYoutubeBotErrorPrompt: { type: 'bool', default: true },
    translationAPI: { type: 'bool', default: false },
    translationAPIKey: { type: 'string', default: '' },
    translationAPIType: { type: 'string', default: 'google' },
    translationEndpointId: { type: 'string', default: '' },
    chatboxTranslateTarget: { type: 'string', default: 'en' },
    chatboxTranslateEnabled: { type: 'bool', default: false },
    translationAPIModel: { type: 'string', default: '' },
    translationAPIPrompt: { type: 'string', default: '' },
    translationAPIReasoningEffort: { type: 'string', default: '' },

    // ── Settings - Notifications ─────────────────────
    desktopToast: { type: 'string', default: 'Never' },
    afkDesktopToast: { type: 'bool', default: false },
    overlayToast: { type: 'string', default: 'Never' },
    desktopNotificationSound: { type: 'bool', default: false },
    queueReadySoundFollowsNotificationSound: { type: 'bool', default: true },
    desktopNotificationAvatars: { type: 'bool', default: true },
    notificationDoNotDisturbEndOnGameStart: { type: 'bool', default: true },
    busyStatusDoNotDisturb: { type: 'bool', default: true },
    hideVideoErrorNotifications: { type: 'bool', default: true },
    notificationLayout: { type: 'string', default: 'notification-center' },
    notificationTTS: { type: 'string', default: 'Never' },
    notificationTTSVoiceNative: { type: 'string', default: '' },
    notificationTTSVolume: { type: 'int', default: 100 },
    notificationTTSNameMode: { type: 'string', default: 'username' },
    notificationTTSNickName: { type: 'bool', default: false },
    notificationIconDot: { type: 'bool', default: true },
    taskbarIconDot: { type: 'bool', default: true },
    showPostUpdateChangelogToast: { type: 'bool', default: true },
    // 旧版 VRCX_freeStoreItemNotifications：免费商店物品提示（登录后 60 秒首查、之后每 3 小时）。
    // 关闭时不调用检查命令；由 false 变 true 时立即检查。
    freeStoreItemNotifications: { type: 'bool', default: true },
    xsNotifications: { type: 'bool', default: false },
    ovrtHudNotifications: { type: 'bool', default: false },
    ovrtWristNotifications: { type: 'bool', default: false },
    imageNotifications: { type: 'bool', default: false },
    notificationTimeout: { type: 'int', default: 3000 },
    notificationOpacity: { type: 'int', default: 100 },
    hmdNotificationsEnabled: { type: 'bool', default: false },
    hmdNotificationStartMode: { type: 'string', default: 'vrchatVrMode' },
    hmdNotificationTimeout: { type: 'int', default: 5000 },
    hmdNotificationOpacity: { type: 'int', default: 90 },
    hmdNotificationPosition: { type: 'string', default: 'bottom' },
    hmdNotificationStyle: { type: 'string', default: 'standard' },
    hmdNotificationAvatars: { type: 'bool', default: false },
    hmdNotificationTrackerDisconnect: { type: 'bool', default: false },
    desktopWidgetOpacity: { type: 'int', default: 55 },
    desktopWidgetNewestOnTop: { type: 'bool', default: true },
    webhookEnabled: { type: 'bool', default: false },
    webhookAuthEventsEnabled: { type: 'bool', default: true },
    webhookPauseWithDoNotDisturb: { type: 'bool', default: false },
    webhookUrl: { type: 'string', default: '' },
    webhookFormat: { type: 'string', default: 'generic' },
    webhookFields: {
        type: 'string',
        default: DEFAULT_GENERIC_WEBHOOK_FIELDS
    },

    // ── Settings - Overlay ───────────────────────────
    wristOverlayEnabled: { type: 'bool', default: false },
    wristOverlayStartMode: { type: 'string', default: 'vrchatVrMode' },
    wristOverlayButton: { type: 'string', default: 'grip' },
    wristOverlayHand: { type: 'string', default: 'left' },
    wristOverlaySize: { type: 'string', default: 'normal' },
    wristOverlayHidePrivateWorlds: { type: 'bool', default: false },
    wristOverlayDarkBackground: { type: 'bool', default: true },
    wristOverlayShowDevices: { type: 'bool', default: true },
    wristOverlayShowBatteryPercent: { type: 'bool', default: false },
    wristOverlayShowSeconds: { type: 'bool', default: false },

    // ── Settings - VR Background ─────────────────────
    // 旧版 VRCX_vrBackgroundEnabled：手腕 overlay 是否绘制背景面板。
    // 机器级偏好，读写走后端命令（appVrOverlayBackgroundGet/Set）；默认 true = 保持新版现有外观。
    wristOverlayBackgroundEnabled: { type: 'bool', default: true },

    // ── Settings - GPU Acceleration ──────────────────
    // 旧版 VRCX_DisableGpuAcceleration / VRCX_DisableVrOverlayGpuAcceleration。
    // 机器级偏好，读写走后端命令（appGpuAccelerationGet/Set、appVrOverlayGpuAccelerationSet）；
    // 主窗口项只在创建主窗口时读取，改动后需要重启才生效。
    disableGpuAcceleration: { type: 'bool', default: false },
    disableVrOverlayGpuAcceleration: { type: 'bool', default: false },

    // ── Auto State Change ────────────────────────────
    autoAcceptInviteRequests: { type: 'string', default: 'Off' },
    autoDeclineFriendRequests: { type: 'bool', default: false },
    autoDeclineGroupInvites: { type: 'string', default: 'Off' },
    autoAcceptInviteGroups: { type: 'string', default: '[]' },
    autoAcceptInviteStatuses: { type: 'string', default: '[]' },
    autoAcceptInviteMessageSlot: { type: 'string', default: '' },
    presenceAutomationTimeRules: { type: 'string', default: '[]' },
    presenceAutomationContextRules: { type: 'string', default: '[]' },
    presenceAutomationMinStatusWriteIntervalMs: {
        type: 'int',
        default: 60000
    },
    presenceAutomationMinDescriptionWriteIntervalMs: {
        type: 'int',
        default: 60000
    },
    presenceAutomationStableLocationMs: { type: 'int', default: 30000 },

    // ── Registry Backup ──────────────────────────────
    vrcRegistryAutoBackup: { type: 'bool', default: true },
    vrcRegistryAskRestore: { type: 'bool', default: true },
    VRChatRegistryBackups: { type: 'string', default: null },
    VRChatRegistryLastBackupDate: { type: 'string', default: null },
    VRChatRegistryLastRestoreCheck: { type: 'string', default: null },

    // ── Feed ─────────────────────────────────────────
    feedTableFilters: { type: 'string', default: '[]' },
    feedViewMode: { type: 'string', default: 'table' },
    feedColumnsConfig: { type: 'string', default: '[]' },
    feedTimeDisplayMode: { type: 'string', default: 'relative' },
    hidePrivateFromFeed: { type: 'bool', default: false },
    friendLogNotificationDot: { type: 'bool', default: true },
    hideUnfriends: { type: 'bool', default: false },
    profileBioScanEnabled: { type: 'bool', default: true },
    // 共同好友变化检测的轮询间隔（分钟）：0 = 关闭检测，>0 = 每 N 分钟跑一轮。
    // 键名字面等于后端读取的 mutualSyncIntervalMinutes，落库后为 config:vrcx_mutualsyncintervalminutes。
    mutualSyncIntervalMinutes: { type: 'int', default: 5 },
    recentActionCooldownEnabled: { type: 'bool', default: false },
    recentActionCooldownMinutes: { type: 'int', default: 60 },

    // ── Player List ──────────────────────────────────
    showMutualFriendsBadge: { type: 'bool', default: true },

    // ── Favorites ───────────────────────────────────
    FavoritesFriendSort: { type: 'string', default: 'date' },
    FavoritesWorldSort: { type: 'string', default: 'date' },
    FavoritesAvatarSort: { type: 'string', default: 'date' },

    // ── Table Filters ────────────────────────────────
    notificationTableFilters: { type: 'string', default: '[]' },
    playerModerationTableFilters: { type: 'string', default: '[]' },
    friendLogTableFilters: { type: 'string', default: '[]' },
    gameLogTableFilters: { type: 'string', default: '[]' },
    gameLogTableVIPFilter: { type: 'bool', default: false },
    gameLogSessionsFilters: { type: 'string', default: '[]' },
    gameLogSessionsVIPFilter: { type: 'bool', default: false },
    gameLogSessionsDateFrom: { type: 'string', default: '' },
    gameLogSessionsDateTo: { type: 'string', default: '' },
    gameLogViewMode: { type: 'string', default: null },

    // ── View State ───────────────────────────────────
    MyAvatarsViewMode: { type: 'string', default: 'grid' },
    UserDialogAvatarSort: { type: 'string', default: 'name' },
    FriendLocationShowFavoritesInOnline: { type: 'bool', default: null },
    FriendLocationShowSameInstance: { type: 'bool', default: null },
    FriendLocationViewMode: { type: 'string', default: 'people' },
    groupCalendarShowFeaturedEvents: { type: 'bool', default: false },
    toolsRecentList: { type: 'string', default: '[]' },
    // 旧版 VRCX_toolsCategoryCollapsed：工具页各分类的折叠状态（JSON：{ [分类 key]: boolean }）。
    toolsCategoryCollapsed: { type: 'string', default: '{}' },
    boopRecentEmojis: { type: 'string', default: '[]' },
    screenshotGalleryFolder: { type: 'string', default: '' },

    // ── Activity ─────────────────────────────────────
    activityPageMode: { type: 'string', default: null },
    activityPageRange: { type: 'string', default: null },
    activityPageShowHomeWorld: { type: 'bool', default: false },
    activityPageCompanionOrder: { type: 'string', default: null },
    activityFriendPeriodDays: { type: 'string', default: null },
    overlapExcludeEnabled: { type: 'bool', default: false },
    overlapExcludeStart: { type: 'string', default: '1' },
    overlapExcludeEnd: { type: 'string', default: '6' },

    // ── Status Bar ───────────────────────────────────
    statusBarVisibility: { type: 'string', default: null },
    statusBarClocks: { type: 'string', default: null },
    statusBarClockCount: { type: 'string', default: null },

    // ── DLCX Cloud ───────────────────────────────────
    // 键名沿用旧版 configs 表 (VRCX_oversee_*)，旧版安装升级后配置无缝继承。
    // 默认值与 src/state/dlcxSettingsStore.ts 的 DLCX_FEATURE_DEFAULTS 保持一致:
    // 功能开关默认开启, 数据上报涉及隐私默认关闭。
    oversee_enableTrace: { type: 'bool', default: true },
    oversee_enableWatchPush: { type: 'bool', default: true },
    oversee_enableBlockAlerts: { type: 'bool', default: true },
    oversee_ingestEnabled: { type: 'bool', default: false },
    oversee_discoveryEnabled: { type: 'bool', default: false },

    // ── Game State ───────────────────────────────────
    lastGameOfflineAt: { type: 'string', default: null },
    lastGameSessionMs: { type: 'string', default: null },

    // ── Dashboard ────────────────────────────────────
    localFavoriteFriendsGroups: { type: 'string', default: null },
    feedHiddenUsers: { type: 'string', default: null },
    feedHiddenUsersHideNotifications: { type: 'bool', default: true },
    feedHiddenUsersHideAll: { type: 'bool', default: false },

    // ── Onboarding ───────────────────────────────────
    onboarding_welcome_seen: { type: 'bool', default: false },
    // 新手向导 (features/onboarding) 的「已看过」标记: 看过后不再自动弹,
    // 设置页「重播向导」不受影响。
    onboarding_dlcx_guide_seen: { type: 'bool', default: false },
    worldCollectionShareCoachmarkSeen: { type: 'bool', default: false },

    // ── Avatar Provider ──────────────────────────────
    avatarRemoteDatabaseProviderList: {
        type: 'string',
        default: JSON.stringify([AVTRDB_AVATAR_SEARCH_URL])
    },
    avatarRemoteDatabaseProvider: { type: 'string', default: '' }
});

export type ConfigKeyName = keyof typeof ConfigKeys;

export const APP_THEME_CONFIG_KEYS = Object.freeze({
    themeMode: 'ThemeMode',
    themeColor: 'VRCX_themeColor',
    communityThemeAccentOverride: 'VRCX_communityThemeAccentOverride',
    zoomLevel: 'VRCX_ZoomLevel',
    fontFamily: 'VRCX_fontFamily'
});

export const FAVORITES_LAYOUT_CONFIG_KEYS = Object.freeze({
    sort: Object.freeze({
        friend: 'VRCX_FavoritesFriendSort',
        world: 'VRCX_FavoritesWorldSort',
        avatar: 'VRCX_FavoritesAvatarSort'
    }),
    selectedGroup: Object.freeze({
        friend: 'VRCX_FavoritesFriendSelectedGroup',
        world: 'VRCX_FavoritesWorldSelectedGroup',
        avatar: 'VRCX_FavoritesAvatarSelectedGroup'
    })
});

export const ACTIVITY_PAGE_CONFIG_KEYS = Object.freeze({
    mode: 'activityPageMode',
    range: 'activityPageRange',
    showHomeWorld: 'activityPageShowHomeWorld',
    companionOrder: 'activityPageCompanionOrder'
});

export const USER_ACTIVITY_CONFIG_KEYS = Object.freeze({
    friendPeriodDays: 'activityFriendPeriodDays',
    overlapExcludeEnabled: 'overlapExcludeEnabled',
    overlapExcludeStart: 'overlapExcludeStart',
    overlapExcludeEnd: 'overlapExcludeEnd'
});

export const SCREENSHOT_GALLERY_CONFIG_KEYS = Object.freeze({
    folder: 'screenshotGalleryFolder',
    searchLayout: 'screenshotSearchResultLayout'
});

export const STATUS_BAR_CONFIG_KEYS = Object.freeze({
    visibility: 'VRCX_statusBarVisibility',
    clocks: 'VRCX_statusBarClocks',
    clockCount: 'VRCX_statusBarClockCount',
    // DLCX 云数据库连接指示的显隐。整体可见性仍写入 visibility (JSON)，
    // 这里额外落一把独立键, 便于单读/单写与旧版 (oversee) 配置迁移。
    dlcxVisibility: 'VRCX_statusBarDlcxVisibility'
});
