/**
 * 新手向导（移动版）文案（第 5 波）。
 *
 * 命名空间 `mobile`，键都在 `onboarding.*` 下；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 *
 * 内容只写手机端真实存在的功能：底部五个标签、只在打开时同步、登录与多账号、
 * 聚合与聚焦、设置里的同步方式 / 应用更新 / 导入桌面数据。桌面步骤里的托盘、
 * 窗口、旧版 VRCX 导入、VR 叠加层在安卓上都不成立，一个字都不带。
 */
export const onboardingZhCN = {
    onboarding: {
        dialog_label: '新手向导',
        progress: '第 {current} 步，共 {total} 步',
        actions: {
            skip: '跳过',
            back: '上一步',
            next: '下一步',
            finish: '开始使用'
        },
        welcome: {
            title: '欢迎使用 VRCX_DLC0 手机版',
            description: '好友、动态、通知、搜索都在这一个应用里。',
            badge: '手机版',
            detail: '这个向导用两三分钟带你过一遍：底部五个标签、同步的时机、多账号，以及设置里值得知道的几件事。随时可以跳过；它只自动弹出这一次。'
        },
        tabs: {
            title: '底部五个标签',
            description:
                '好友、动态、通知、搜索常驻在底部标签栏；「更多」里是内容页、社交页和设置。',
            friends_title: '好友',
            friends_description:
                '按在线、活跃、离线分组；点开任意好友就是资料页。',
            feed_title: '动态',
            feed_description:
                '好友上线、换模型、换状态都会进这里；停在顶部时新动态直接插到最上面。',
            notifications_title: '通知',
            notifications_description:
                '未读数、「全部已读」和历史记录都在这页；邀请这类操作按这一行所属的账号执行。',
            search_title: '搜索',
            search_description:
                '玩家、世界、群组三段切换，输入停下来就自动搜。',
            note: '「更多」页里还有探索实例、收藏、我的模型、商城、物品栏，以及关注玩家、好友日志、好友分组、好友的世界、共同好友、拉黑与举报、我的群组。',
            jump: '去看好友'
        },
        sync: {
            title: '只在打开时同步',
            description:
                '手机端不会一直挂在后台收数据：应用退到后台，同步就暂停。',
            step_pause_title: '退到后台就暂停',
            step_pause_description:
                '好友、动态、通知都不再更新，实时连接也会断开；已经记下的数据不受影响。',
            step_resume_title: '回到前台自动补拉',
            step_resume_description:
                '重新打开应用时会重连，并把后台这段时间的变化补一遍。',
            step_status_title: '标题栏写着上次同步',
            step_status_description:
                '页面标题下面会显示「上次同步 几点几分」，后台暂停时显示「后台已暂停同步」。',
            note: '应用没开的那段时间里发生的变化不会被记录，回来时也补不回来。',
            jump: '去看动态'
        },
        accounts: {
            title: '登录与多账号',
            description: '手机端可以同时存着多个 VRChat 账号，不用反复登录。',
            password_title: '密码登录',
            password_description:
                '账号密码加两步验证；勾选「保存凭据」后，下次打开应用会自动登录。',
            device_title: '设备登录',
            device_description:
                '在浏览器里打开验证链接批准这次登录，不用在这台手机上输密码。',
            add_title: '添加账号',
            add_description:
                '在「设置 → 账号」里添加；当前账号保持登录，不受影响。',
            mode_title: '多账号模式',
            mode_description:
                '总开关也在「设置 → 账号」里；关掉后整个界面回到单账号的样子。',
            note: '登录页下方会列出已保存的账号，点一下就能登录。',
            jump: '去设置看看'
        },
        scope: {
            title: '聚合看全部，聚焦看一个',
            description: '存了两个以上账号后，标题栏右上角会出现账号入口。',
            step_aggregate_title: '聚合 = 全部账号合流',
            step_aggregate_description:
                '好友、动态、通知合并显示；聚合只读，需要确定账号的页面会整页锁住。',
            step_focus_title: '点一个账号 = 聚焦',
            step_focus_description:
                '之后各页面只显示这个账号的数据，被锁住的页面也能用了。',
            step_back_title: '再点一次 = 回到聚合',
            step_back_description:
                '在同一个账号上再点一下就回到合流；聚焦只在这次使用里有效，重开应用回到默认。',
            note: '只有打开「多账号模式」并且存了两个以上账号时，账号入口才会出现。',
            jump: '去「更多」看看'
        },
        settings: {
            title: '设置里值得知道的三件事',
            description: '除了通知勿扰和界面语言，这三项最常用。',
            sync_title: '同步方式',
            sync_description:
                '给其他账号各选一档：实时、省电（只定时轮询）或停用；当前账号始终走主会话。',
            update_title: '应用更新',
            update_description:
                '检查新版本、下载，再拉起系统安装器；清单认不出时会直说原因，不会假装「已是最新」。',
            import_title: '导入桌面数据',
            import_description:
                '选一个桌面端导出的数据库文件（.sqlite3），先做只读检查，再退出登录整库替换。',
            import_callout_title: '导入是整库替换',
            import_callout_description:
                '手机上现有的数据会被库里的版本覆盖，不会合并；动手前先看清楚检查结果。',
            import_point_logout: '导入前必须先退出登录。',
            import_point_restart: '导入完成后要从最近任务划掉应用再重新打开。',
            import_point_relogin:
                '桌面按机器码加密的登录信息在手机上解不开，导入后要重新登录。',
            jump: '打开设置'
        },
        ready: {
            title: '一切就绪',
            description: '向导到这里就结束了。',
            done_title: '开始使用吧',
            done_detail:
                '底部五个标签随时可以逛；同步方式、应用更新和导入桌面数据都在「设置」里。'
        }
    }
};

export type MobileOnboardingStrings = typeof onboardingZhCN;

export const onboardingEn: MobileOnboardingStrings = {
    onboarding: {
        dialog_label: 'Getting started',
        progress: 'Step {current} of {total}',
        actions: {
            skip: 'Skip',
            back: 'Back',
            next: 'Next',
            finish: 'Get started'
        },
        welcome: {
            title: 'Welcome to VRCX_DLC0 for mobile',
            description:
                'Friends, feed, notifications and search all live in this one app.',
            badge: 'Mobile',
            detail: 'This guide takes two or three minutes: the five bottom tabs, when syncing happens, multiple accounts, and the few settings worth knowing. Skip it any time; it only pops up automatically once.'
        },
        tabs: {
            title: 'Five tabs at the bottom',
            description:
                'Friends, feed, notifications and search stay on the bottom tab bar; "More" holds the content pages, the social pages and settings.',
            friends_title: 'Friends',
            friends_description:
                'Grouped into online, active and offline; tap a friend to open their profile.',
            feed_title: 'Feed',
            feed_description:
                'Friends going online, changing avatar or changing status land here; while you are at the top, new rows are inserted right away.',
            notifications_title: 'Notifications',
            notifications_description:
                'Unread count, "Mark all read" and the history all live here; actions such as accepting an invite run as the account that row belongs to.',
            search_title: 'Search',
            search_description:
                'Switch between players, worlds and groups; the search runs once you stop typing.',
            note: '"More" also has explore instances, favorites, my avatars, the store and the inventory, plus watched players, friend log, friend groups, friend worlds, mutual friends, moderation and my groups.',
            jump: 'Show me friends'
        },
        sync: {
            title: 'Syncs only while open',
            description:
                'The phone app does not sit in the background collecting data: syncing pauses when the app goes to the background.',
            step_pause_title: 'Background means paused',
            step_pause_description:
                'Friends, feed and notifications stop updating and the live connection is dropped; what was already recorded stays untouched.',
            step_resume_title: 'Back in front, it catches up',
            step_resume_description:
                'Reopening the app reconnects and pulls in whatever changed while it was in the background.',
            step_status_title: 'The header shows the last sync',
            step_status_description:
                'Under the page title you will see "Last sync HH:mm", or "Background sync paused" while it is suspended.',
            note: 'Anything that happened while the app was closed is not recorded, and it cannot be recovered later.',
            jump: 'Show me the feed'
        },
        accounts: {
            title: 'Sign in and multiple accounts',
            description:
                'The phone app can keep several VRChat accounts at once, so you do not have to sign in and out.',
            password_title: 'Password sign-in',
            password_description:
                'Username, password and two-factor; tick "Save credentials" and the app signs in automatically next time.',
            device_title: 'Device sign-in',
            device_description:
                'Open the verification link in a browser and approve the sign-in; no password typed on this phone.',
            add_title: 'Add an account',
            add_description:
                'Add it under "Settings → Accounts"; the current account stays signed in and is not affected.',
            mode_title: 'Multi-account mode',
            mode_description:
                'The master switch is under "Settings → Accounts" too; turn it off and the whole app goes back to a single account.',
            note: 'The sign-in page lists the saved accounts below the form; tap one to sign in.',
            jump: 'Show me settings'
        },
        scope: {
            title: 'Merged for everything, focused for one',
            description:
                'Once two or more accounts are saved, an account button appears at the top right of the header.',
            step_aggregate_title: 'Merged = every account together',
            step_aggregate_description:
                'Friends, feed and notifications are combined; merged is read-only, and pages that need one specific account are locked entirely.',
            step_focus_title: 'Tap an account = focus it',
            step_focus_description:
                'From then on every page shows only that account, and the locked pages work again.',
            step_back_title: 'Tap it again = back to merged',
            step_back_description:
                'Tapping the same account once more returns to the merged view; focusing only lasts for this session, and a restart goes back to the default.',
            note: 'The account button only shows up when multi-account mode is on and at least two accounts are saved.',
            jump: 'Show me "More"'
        },
        settings: {
            title: 'Three settings worth knowing',
            description:
                'Next to do-not-disturb and the interface language, these three matter most.',
            sync_title: 'Sync mode',
            sync_description:
                'Pick one per other account: live, battery saver (timed polling only) or off; the current account always runs on the main session.',
            update_title: 'App updates',
            update_description:
                'Check for a new version, download it and hand it to the system installer; an unrecognized manifest says why instead of pretending you are up to date.',
            import_title: 'Import desktop data',
            import_description:
                'Pick a database file exported from the desktop app (.sqlite3), run a read-only check, then sign out and replace the whole database.',
            import_callout_title: 'Importing replaces everything',
            import_callout_description:
                'The data already on the phone is overwritten by the version in the file; nothing is merged. Read the check result before you start.',
            import_point_logout: 'You have to sign out before importing.',
            import_point_restart:
                'After the import, swipe the app away from recent tasks and reopen it.',
            import_point_relogin:
                'Desktop sign-in data is encrypted per machine and cannot be read on the phone, so you sign in again after importing.',
            jump: 'Open settings'
        },
        ready: {
            title: 'All set',
            description: 'That is the end of the guide.',
            done_title: 'Go ahead',
            done_detail:
                'The five bottom tabs are always there; sync mode, app updates and importing desktop data live under "Settings".'
        }
    }
};
