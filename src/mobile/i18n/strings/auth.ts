/**
 * 登录 / 两步验证 / 设备登录文案（第 0 波已完成，后续波次一般不用改）。
 */
export const authZhCN = {
    login: {
        title: '登录',
        subtitle: '使用 VRChat 账号登录',
        username: '用户名或邮箱',
        username_placeholder: '输入用户名或邮箱',
        password: '密码',
        password_placeholder: '输入密码',
        save_credentials: '保存凭据',
        submit: '登录',
        submitting: '正在登录…',
        device_login: '设备登录',
        device_login_title: '设备登录',
        device_login_hint: '在浏览器中打开验证链接并批准本次登录。',
        open_verification_link: '打开验证链接',
        device_waiting: '等待批准…',
        device_expires_at: '有效期至 {time}',
        device_cancel: '取消设备登录',
        two_factor_title: '两步验证',
        two_factor_hint: '输入 6 位验证码',
        two_factor_code: '验证码',
        two_factor_code_placeholder: '6 位验证码',
        two_factor_submit: '验证',
        two_factor_verifying: '正在验证…',
        two_factor_method: '验证方式',
        two_factor_method_totp: '验证器应用',
        two_factor_method_otp: '恢复码',
        two_factor_method_emailOtp: '邮箱验证码',
        two_factor_resend: '重新发送邮箱验证码',
        saved_accounts: '已保存的账号',
        saved_account_login: '登录',
        forgot_password: '忘记密码？',
        register: '注册账号',
        error_username_required: '请输入用户名或邮箱',
        error_password_required: '请输入密码',
        error_code_required: '请输入验证码',
        error_generic: '登录失败：{message}',
        error_unknown: '未知错误',
        error_cancelled: '登录已取消',
        error_network:
            '连不上 VRChat 服务器。请检查网络：手机系统里设置的 HTTP 代理应用会自动使用；其它代理请在「设置 → 网络」里填上地址后重启应用。展开可看具体原因。',
        error_host_unavailable:
            '当前不在安卓宿主内，命令不可用（仅本地预览）。',
        server_status: 'VRChat 服务状态：{status}',
        server_status_ok: '正常',
        server_status_degraded: '异常',
        server_status_unknown: '未知',
        server_status_failed: 'VRChat 服务状态：获取失败，点此重试',
        server_status_retrying: 'VRChat 服务状态：正在获取…',
        webview_old:
            '系统浏览器内核较旧（Chromium {version}），可能缺少新接口；建议在应用商店更新「Android System WebView」或 Chrome。'
    }
};

export const authEn = {
    login: {
        title: 'Sign in',
        subtitle: 'Sign in with your VRChat account',
        username: 'Username or email',
        username_placeholder: 'Enter your username or email',
        password: 'Password',
        password_placeholder: 'Enter your password',
        save_credentials: 'Save credentials',
        submit: 'Sign in',
        submitting: 'Signing in…',
        device_login: 'Device login',
        device_login_title: 'Device login',
        device_login_hint:
            'Open the verification link in a browser and approve this login.',
        open_verification_link: 'Open verification link',
        device_waiting: 'Waiting for approval…',
        device_expires_at: 'Valid until {time}',
        device_cancel: 'Cancel device login',
        two_factor_title: 'Two-factor verification',
        two_factor_hint: 'Enter the 6-digit code',
        two_factor_code: 'Code',
        two_factor_code_placeholder: '6-digit code',
        two_factor_submit: 'Verify',
        two_factor_verifying: 'Verifying…',
        two_factor_method: 'Method',
        two_factor_method_totp: 'Authenticator app',
        two_factor_method_otp: 'Recovery code',
        two_factor_method_emailOtp: 'Email code',
        two_factor_resend: 'Resend email code',
        saved_accounts: 'Saved accounts',
        saved_account_login: 'Sign in',
        forgot_password: 'Forgot password?',
        register: 'Create account',
        error_username_required: 'Enter your username or email',
        error_password_required: 'Enter your password',
        error_code_required: 'Enter the verification code',
        error_generic: 'Sign-in failed: {message}',
        error_unknown: 'Unknown error',
        error_cancelled: 'Sign-in cancelled',
        error_network:
            'Cannot reach the VRChat servers. Check your connection: the app automatically uses the HTTP proxy set in the phone system settings; for any other proxy, enter it under Settings → Network and restart the app. Expand for the exact cause.',
        error_host_unavailable:
            'Not running inside the Android host, commands are unavailable (local preview only).',
        server_status: 'VRChat status: {status}',
        server_status_ok: 'Operational',
        server_status_degraded: 'Degraded',
        server_status_unknown: 'Unknown',
        server_status_failed:
            'VRChat status: could not be fetched, tap to retry',
        server_status_retrying: 'VRChat status: fetching…',
        webview_old:
            'The system browser engine is old (Chromium {version}) and may lack newer APIs; update "Android System WebView" or Chrome from the app store.'
    }
};
