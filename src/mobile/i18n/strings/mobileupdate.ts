/**
 * 应用更新设置文案（第 6 波）。
 *
 * 只写有后端命令支撑的项；中英两份的键必须一一对应（`mobileStrings.ts` 按中文那份做类型）。
 * 占位符用**单花括号**（共用 i18next 实例的插值配置是 `{` `}` 之外的 `prefix: '{', suffix: '}'`）。
 */
export const mobileupdateZhCN = {
    mobileupdate: {
        title: '应用更新',
        // 检查
        check_title: '检查更新',
        check_desc: '读取发布清单里的最新版本，与本机版本比对。',
        check_action: '检查更新',
        checking: '正在检查更新…',
        check_failed: '检查更新失败，请重试',
        /** 清单认不出时必须显式说「判断不了」，绝不能落到「已是最新」。 */
        unrecognized: '认不出这份发布清单，判断不了有没有新版本',
        up_to_date: '已是最新版本',
        available: '发现新版本 {version}（构建号 {versionCode}）',
        current_version: '本机：{version}（构建号 {versionCode}）',
        published_at: '发布于 {time}',
        release_notes: '更新说明',
        manifest_url: '清单地址：{url}',
        min_sdk_blocked:
            '这个版本需要更高的安卓系统（需要 SDK {minSdk}，本机 SDK {deviceSdk}），不能下载',
        // 下载
        download_title: '下载与安装',
        download_desc: '下载时会重新读取清单并校验安装包，校验通过后才能安装。',
        download_action: '下载更新',
        downloading: '正在下载更新…',
        download_cancel: '取消下载',
        download_cancelling: '正在取消…',
        download_cancelled: '下载已取消',
        download_failed: '下载失败，请重试',
        download_done: '下载完成：{version}（构建号 {versionCode}），{size}',
        download_path: '文件：{path}',
        // 安装
        install_action: '安装',
        installing: '正在拉起安装器…',
        install_started: '已拉起系统安装器，请按提示完成安装',
        install_permission_required:
            '缺少「安装未知应用」权限：已打开系统设置，授权后回来再点一次「安装」',
        install_failed: '安装失败，请重试',
        // 自定义清单地址
        manifest_toggle: '自定义清单地址',
        manifest_desc: '默认读取官方发布清单；只有排查问题时才需要改。',
        manifest_label: '清单地址',
        manifest_hint: '留空使用默认地址。',
        footer: '安装包地址与校验值都来自发布清单，下载后会重新校验；校验不通过不会安装。'
    }
};

export const mobileupdateEn = {
    mobileupdate: {
        title: 'App update',
        // Check
        check_title: 'Check for updates',
        check_desc:
            'Reads the latest version from the release manifest and compares it with the installed one.',
        check_action: 'Check for updates',
        checking: 'Checking for updates…',
        check_failed: 'Could not check for updates. Please try again.',
        unrecognized:
            'This release manifest was not recognized, so it is unknown whether an update exists',
        up_to_date: 'You are on the latest version',
        available: 'New version {version} (build {versionCode}) is available',
        current_version: 'Installed: {version} (build {versionCode})',
        published_at: 'Published {time}',
        release_notes: 'Release notes',
        manifest_url: 'Manifest: {url}',
        min_sdk_blocked:
            'This version needs a newer Android system (requires SDK {minSdk}, this device is SDK {deviceSdk}) and cannot be downloaded',
        // Download
        download_title: 'Download and install',
        download_desc:
            'The download re-reads the manifest and verifies the package before it can be installed.',
        download_action: 'Download update',
        downloading: 'Downloading the update…',
        download_cancel: 'Cancel download',
        download_cancelling: 'Cancelling…',
        download_cancelled: 'Download cancelled',
        download_failed: 'Download failed. Please try again.',
        download_done: 'Downloaded {version} (build {versionCode}), {size}',
        download_path: 'File: {path}',
        // Install
        install_action: 'Install',
        installing: 'Starting the installer…',
        install_started:
            'The system installer was started. Follow the prompts to finish.',
        install_permission_required:
            'The "install unknown apps" permission is missing: system settings were opened. Grant it, then tap Install again.',
        install_failed: 'Installation failed. Please try again.',
        // Custom manifest URL
        manifest_toggle: 'Custom manifest URL',
        manifest_desc:
            'The official release manifest is used by default. Change it only when troubleshooting.',
        manifest_label: 'Manifest URL',
        manifest_hint: 'Leave empty to use the default URL.',
        footer: 'The package URL and its checksum come from the release manifest and are verified again after the download; a package that fails verification is never installed.'
    }
};
