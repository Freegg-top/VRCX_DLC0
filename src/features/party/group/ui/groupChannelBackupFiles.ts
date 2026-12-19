// 群组频道聊天记录备份的落盘：弹「另存为」→ 写 JSON 数据文件 + 同名的 HTML 阅读页。
//
//   - JSON：`app__save_vrc_reg_json_file`（系统「另存为」对话框 + 写入，返回实际路径；
//     软件里「下载群组 JSON」也是走它）；
//   - HTML：`app__write_text_file_next_to`（程序侧的窄范围命令：只能写到刚才另存为的
//     文件旁边，文件名不能带路径）。网页一侧的文件权限没有放开，所以不走插件直接写。
// 两个文件写在同一个文件夹里、同一个基础名：`<基础名>.json` 与 `<基础名>.html`。

import { commands } from '@/platform/tauri/bindings';

export type GroupChannelBackupSaveRequest = {
    /** 不带扩展名的基础名（`<群组名>-<yyyyMMdd-HHmm>`）。 */
    baseName: string;
    json: string;
    html: string;
};

export type GroupChannelBackupSaveResult =
    | { status: 'cancelled' }
    | { status: 'saved'; jsonPath: string; htmlPath: string | null };

/** JSON 路径换成同名 HTML 的路径。 */
export function groupChannelBackupHtmlPath(jsonPath: string): string {
    return /\.json$/i.test(jsonPath)
        ? `${jsonPath.slice(0, -5)}.html`
        : `${jsonPath}.html`;
}

/** 「另存为」默认停在软件平时的导出目录（媒体下载目录）；拿不到就交给系统对话框自己挑。 */
async function defaultExportDirectory(): Promise<string | null> {
    try {
        const state = await commands.mediaDownloadDirGet();
        const dir = typeof state?.dir === 'string' ? state.dir.trim() : '';
        return dir || null;
    } catch (error: unknown) {
        console.warn('[group channel] export directory unavailable:', error);
        return null;
    }
}

/**
 * 备份落盘。用户在对话框里取消 → `cancelled`；JSON 写失败（对话框报错、磁盘满…）
 * 直接抛异常，由调用方提示；HTML 写失败不抛，JSON 已经保住了。
 */
export async function saveGroupChannelBackupFiles(
    request: GroupChannelBackupSaveRequest
): Promise<GroupChannelBackupSaveResult> {
    const directory = await defaultExportDirectory();
    const selected = await commands.appSaveVrcRegJsonFile(
        directory,
        `${request.baseName}.json`,
        request.json
    );
    const jsonPath = typeof selected === 'string' ? selected.trim() : '';
    if (!jsonPath) {
        return { status: 'cancelled' };
    }
    const htmlPath = groupChannelBackupHtmlPath(jsonPath);
    try {
        // 网页写在数据文件旁边：走程序侧的窄范围命令（只允许写到刚另存为的文件所在文件夹）。
        const written = await commands.appWriteTextFileNextTo(
            jsonPath,
            fileNameOf(htmlPath),
            request.html
        );
        return {
            status: 'saved',
            jsonPath,
            htmlPath:
                typeof written === 'string' && written ? written : htmlPath
        };
    } catch (error: unknown) {
        console.error('[group channel] backup html write failed:', error);
        return { status: 'saved', jsonPath, htmlPath: null };
    }
}

/** 路径里的文件名部分（兼容 `\` 和 `/`）。 */
function fileNameOf(path: string): string {
    const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
    return cut >= 0 ? path.slice(cut + 1) : path;
}
