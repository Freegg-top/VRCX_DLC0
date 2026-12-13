/**
 * 账号范围（聚合 / 聚焦）与本波次新增入口的文案（命名空间 `mobile`）。
 *
 * 单独成文件：按 `mobileStrings.ts` 的约定，各域文案各放各的
 * `./strings/<域>.ts`，并行波次不抢同一个文件。
 *
 * `profile_load` / `auto_login` 两组也放在这里：`strings/friends.ts` 属于
 * 另一个代理（好友那一路），本波次不往里加键。
 */
export const accountsZhCN = {
    accounts: {
        scope: {
            button_aggregate: '切换账号（当前：聚合）',
            button_focused: '切换账号（当前：{name}）',
            sheet_title: '账号',
            aggregate_title: '聚合（全部账号）',
            aggregate_subtitle: '{count} 个账号合流',
            accounts_title: '账号（{count}）',
            current: '当前',
            presence_online: '在线',
            presence_idle: '闲置',
            presence_offline: '离线',
            mode_polling: '仅定时轮询',
            mode_off: '已停用'
        },
        bound: {
            aggregate_title: '聚合模式下该页面不可用',
            aggregate_hint:
                '聚合视图只读，这个页面需要确定以哪个账号的身份查询。聚焦某个账号后即可使用。',
            'focused-secondary_title': '聚焦该账号时该页面尚未接入',
            'focused-secondary_hint':
                '这个页面目前按当前会话账号查询，聚焦其他账号时会显示错账号的数据。请先聚焦「当前」账号，或等待后续波次接入按账号查询。'
        },
        add: {
            entry: '添加账号',
            entry_hint: '登录另一个账号，当前账号保持登录',
            title: '添加账号',
            subtitle: '登录另一个 VRChat 账号；当前账号保持登录，不受影响。',
            submit: '添加账号',
            submitting: '正在添加…',
            device_login: '设备登录',
            device_login_title: '添加账号 · 设备登录',
            device_login_hint:
                '在浏览器中打开验证链接并批准本次登录；当前账号不受影响。',
            open_verification_link: '打开验证链接',
            device_waiting: '等待批准…',
            device_expires_at: '有效期至 {time}',
            device_cancel: '取消设备登录',
            two_factor_title: '添加账号 · 两步验证',
            two_factor_hint: '输入 6 位验证码',
            two_factor_submit: '验证并添加',
            two_factor_verifying: '正在验证…',
            cancel: '取消添加',
            error_generic: '添加账号失败：{message}'
        }
    },
    profile_load: {
        manual: '补全好友资料'
    },
    row_action: {
        owner_missing: '无法确认这一行属于哪个账号，操作已拒绝',
        failed: '操作失败'
    },
    auto_login: {
        failed: '自动登录失败，请手动登录。',
        failed_reason: '自动登录失败：{reason}'
    }
};

export type MobileAccountsStrings = typeof accountsZhCN;

export const accountsEn: MobileAccountsStrings = {
    accounts: {
        scope: {
            button_aggregate: 'Switch account (now: merged)',
            button_focused: 'Switch account (now: {name})',
            sheet_title: 'Accounts',
            aggregate_title: 'Merged (all accounts)',
            aggregate_subtitle: '{count} accounts merged',
            accounts_title: 'Accounts ({count})',
            current: 'Current',
            presence_online: 'Online',
            presence_idle: 'Idle',
            presence_offline: 'Offline',
            mode_polling: 'Polling only',
            mode_off: 'Sync off'
        },
        bound: {
            aggregate_title: 'Not available in merged view',
            aggregate_hint:
                'The merged view is read-only and this page needs a single account to query. Focus an account to use it.',
            'focused-secondary_title': 'Not wired up for this account yet',
            'focused-secondary_hint':
                'This page still queries the current session account, so focusing another account would show the wrong data. Focus the "Current" account, or wait for per-account queries in a later wave.'
        },
        add: {
            entry: 'Add account',
            entry_hint:
                'Sign in another account; the current one stays signed in',
            title: 'Add account',
            subtitle:
                'Sign in another VRChat account. The current account stays signed in and is not affected.',
            submit: 'Add account',
            submitting: 'Adding…',
            device_login: 'Device login',
            device_login_title: 'Add account · Device login',
            device_login_hint:
                'Open the verification link in a browser and approve this login. The current account is not affected.',
            open_verification_link: 'Open verification link',
            device_waiting: 'Waiting for approval…',
            device_expires_at: 'Valid until {time}',
            device_cancel: 'Cancel device login',
            two_factor_title: 'Add account · Two-factor verification',
            two_factor_hint: 'Enter the 6-digit code',
            two_factor_submit: 'Verify and add',
            two_factor_verifying: 'Verifying…',
            cancel: 'Cancel adding',
            error_generic: 'Could not add the account: {message}'
        }
    },
    profile_load: {
        manual: 'Fill in friend profiles'
    },
    row_action: {
        owner_missing:
            'Cannot tell which account this row belongs to; action refused',
        failed: 'Action failed'
    },
    auto_login: {
        failed: 'Automatic sign-in failed. Please sign in manually.',
        failed_reason: 'Automatic sign-in failed: {reason}'
    }
};
