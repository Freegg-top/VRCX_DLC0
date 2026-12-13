/**
 * 导入桌面数据设置文案（第 6 波）。
 *
 * 只写有后端命令支撑的项；中英两份的键必须一一对应（`mobileStrings.ts` 按中文那份做类型）。
 * 占位符用**单花括号**（共用 i18next 实例的插值配置是 `{` `}` 之外的 `prefix: '{', suffix: '}'`）。
 */
export const mobileimportZhCN = {
    mobileimport: {
        title: '导入桌面数据',
        // 选择与检查
        inspect_title: '选择桌面数据库',
        inspect_desc:
            '选择桌面端导出的 VRCX_DLC0 数据库文件（.sqlite3），先做只读检查。',
        inspect_action: '选择数据库文件',
        inspecting: '正在检查数据库…',
        inspect_cancelled: '已取消选择',
        inspect_failed: '检查数据库失败，请重试',
        // 检查结果
        file_name: '文件',
        file_size: '大小',
        schema_version: '数据库版本',
        app_version: '桌面版本',
        table_count: '数据表',
        integrity: '完整性检查',
        integrity_ok: '通过',
        integrity_failed: '未通过',
        unknown: '未记录',
        accounts_title: '库内账号（{count}）',
        rejected: '这个数据库不能导入',
        newer_than_app: '这个库比当前应用新，不能导入；请先更新应用。',
        encrypted_fields:
            '桌面按机器码加密的登录信息（cookie / 密码）在手机上解不开：导入后需要重新登录。',
        notes_title: '提示',
        // 登出
        logout_required:
            '导入前必须先退出登录：应用启动时已经打开数据库，替换后要重新打开应用才会生效。',
        logout_action: '退出登录',
        logging_out: '正在退出登录…',
        logout_failed: '退出登录失败，请重试',
        // 导入
        apply_title: '导入',
        apply_desc: '把检查过的数据库替换成当前数据库；现有数据会先备份。',
        apply_action: '导入',
        applying: '正在导入…',
        apply_failed: '导入失败，请重试',
        // 冲突
        conflicts_title: '有 {count} 个账号在手机上已经存在',
        conflicts_desc:
            '导入是整库替换：继续后这些账号在手机上的数据会被库里的版本覆盖，不会合并。',
        conflict_row:
            '{name}（{userId}）：手机 {local} 位好友，库内 {imported} 位好友',
        conflicts_nothing_changed: '还没有改动任何数据。',
        overwrite_action: '覆盖导入',
        conflicts_cancel: '取消',
        // 成功
        success_title: '导入完成',
        restart_required:
            '请从最近任务划掉应用后重新打开：重启后才会打开导入的数据库。',
        imported_accounts: '导入的账号（{count}）',
        backup_path: '备份目录：{path}',
        backup_none: '手机上原本没有数据库，没有需要备份的内容。',
        footer: '导入只带历史数据（好友分组、备注、浏览记录等），整库替换、不做合并。'
    }
};

export const mobileimportEn = {
    mobileimport: {
        title: 'Import desktop data',
        // Pick and inspect
        inspect_title: 'Choose a desktop database',
        inspect_desc:
            'Pick a VRCX_DLC0 database file (.sqlite3) exported from the desktop app. It is inspected read-only first.',
        inspect_action: 'Choose database file',
        inspecting: 'Inspecting the database…',
        inspect_cancelled: 'Selection cancelled',
        inspect_failed: 'Could not inspect the database. Please try again.',
        // Inspection result
        file_name: 'File',
        file_size: 'Size',
        schema_version: 'Database version',
        app_version: 'Desktop version',
        table_count: 'Tables',
        integrity: 'Integrity check',
        integrity_ok: 'Passed',
        integrity_failed: 'Failed',
        unknown: 'Not recorded',
        accounts_title: 'Accounts in the database ({count})',
        rejected: 'This database cannot be imported',
        newer_than_app:
            'This database is newer than the installed app and cannot be imported. Update the app first.',
        encrypted_fields:
            'Desktop login data encrypted with the machine key (cookies / passwords) cannot be decrypted on this phone: you have to sign in again after the import.',
        notes_title: 'Notes',
        // Sign out
        logout_required:
            'You have to sign out before importing: the app opened the database at startup, and the imported one is only opened after a restart.',
        logout_action: 'Sign out',
        logging_out: 'Signing out…',
        logout_failed: 'Sign-out failed. Please try again.',
        // Import
        apply_title: 'Import',
        apply_desc:
            'Replaces the current database with the inspected one. Existing data is backed up first.',
        apply_action: 'Import',
        applying: 'Importing…',
        apply_failed: 'Import failed. Please try again.',
        // Conflicts
        conflicts_title: '{count} accounts already exist on this phone',
        conflicts_desc:
            'The import replaces the whole database: continuing overwrites the data of these accounts on this phone instead of merging it.',
        conflict_row:
            '{name} ({userId}): {local} friends on this phone, {imported} in the database',
        conflicts_nothing_changed: 'Nothing has been changed yet.',
        overwrite_action: 'Overwrite and import',
        conflicts_cancel: 'Cancel',
        // Success
        success_title: 'Import complete',
        restart_required:
            'Swipe the app away from the recent tasks and reopen it: the imported database is only opened after a restart.',
        imported_accounts: 'Imported accounts ({count})',
        backup_path: 'Backup directory: {path}',
        backup_none:
            'There was no database on this phone, so nothing had to be backed up.',
        footer: 'Only history data is imported (friend groups, notes, browsing history, …). The whole database is replaced; nothing is merged.'
    }
};
